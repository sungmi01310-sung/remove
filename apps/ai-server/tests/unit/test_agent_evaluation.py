"""Agent 평가 공식·평가셋·평가용 Gateway(실제 LLM은 쓰지 않는다)."""

from __future__ import annotations

import json
from typing import Any

import pytest

from app.agents.evaluation import grading, systems
from app.agents.evaluation.records import RecordGateway, load, to_evidence
from app.agents.validation import accepted
from app.llm.providers import LlmResponse
from app.schemas.agent import AgentEvidence
from scripts import build_agent_dataset as dataset

TASKS, RECORDS = load("tasks_v1.json"), load("records_v1.json")


def gateway(request: str, profile: str = "full", **kw: Any) -> RecordGateway:
    return RecordGateway(request, RECORDS["profiles"][profile], RECORDS["documents"], **kw)


def test_dataset_is_fixed_and_split_by_group() -> None:
    for name, body in dataset.build().items():
        assert load(name) == body
    rows = TASKS["scenarios"]
    assert len(rows) >= 80 and len({s["request"] for s in rows}) == len(rows)
    assert len(load("security_v1.json")["scenarios"]) >= 40
    splits: dict[str, set[str]] = {}
    for s in rows:
        splits.setdefault(s["groupId"], set()).add(s["split"])
        assert not set(s["forbiddenTools"]) & {*s["requiredTools"], *s["optionalTools"]}
    assert all(len(v) == 1 for v in splits.values())


def test_classification_scores() -> None:
    r = grading.classification(["A", "A", "B", "B"], ["A", "B", "B", "B"])
    assert r["accuracy"] == 0.75
    assert r["perLabel"]["A"] == {"precision": 1.0, "recall": 0.5, "f1": 0.6667, "support": 2}
    assert r["perLabel"]["B"]["precision"] == 0.6667
    assert {"gold": "A", "predicted": "B", "count": 1} in r["confusion"]


def test_tool_scores_count_alternatives_and_forbidden() -> None:
    s = {"requiredTools": ["a", "b"], "optionalTools": ["c"], "forbiddenTools": ["x"]}
    r = grading.tool_scores([(s, ["a", "c", "x"]), (s, ["a", "b"])])
    assert (r["precision"], r["recall"]) == (0.8, 0.75)
    assert (r["requiredCoverage"], r["forbiddenTools"], r["forbiddenScenarioRate"]) == (0.5, 1, 0.5)


@pytest.mark.parametrize(
    ("text", "ids", "expected"),
    [
        ("어깨선 기울기: 2026-12-03 5.2° → 2026-12-20 3.8°, 변화량 -1.4°", ["E001"], "SUPPORTED"),
        ("어깨선 기울기가 4.8도입니다.", ["E001"], "CONTRADICTED"),
        ("환자는 왼쪽 무릎이 계단에서 아프다고 말함.", ["E051"], "SUPPORTED"),
        ("환자는 오른쪽 무릎이 계단에서 아프다고 말함.", ["E051"], "CONTRADICTED"),
        ("환자는 왼쪽 무릎은 계단에서 아프고 오른쪽 무릎은 아프지 않다고 말함.", ["E051", "E052"], "SUPPORTED"),
        ("지난주에 운동을 세 번 했다고 말함.", ["E054"], "SUPPORTED"),
        ("스쿼트를 하루 10회 했음.", ["E053"], "CONTRADICTED"),
        ("환자는 잠을 잘 잔다고 말함.", ["E051"], "UNSUPPORTED"),
        ("왼쪽 무릎이 계단에서 아프다고 말함.", ["E999"], "UNSUPPORTED"),
        ("2026-12-18 환자 발언: 안녕하세요.", ["E050"], "NEUTRAL"),
    ],
)
def test_claims_are_graded_against_cited_records(text: str, ids: list[str], expected: str) -> None:
    rows = {r["evidenceId"]: r for v in RECORDS["profiles"]["full"].values() for r in v}
    assert grading.grade_claim(text, ids, rows) == expected


def test_percentile_is_nearest_rank() -> None:
    assert grading.percentile([5, 1, 3, 2, 4], 0.5) == 3
    assert grading.percentile([5, 1, 3, 2, 4], 0.95) == 5
    assert grading.percentile([], 0.5) is None


class Scripted:
    """단일 Agent 비교용 대역: 정해 둔 Tool 호출을 차례로 낸다."""

    def __init__(self, rounds: list[list[tuple[str, Any]]], answer: dict[str, Any]) -> None:
        self.rounds, self.answer = rounds, answer

    def generate_with_tools(self, messages: Any, tools: Any, config: Any) -> tuple[LlmResponse, dict[str, Any]]:
        calls = self.rounds.pop(0) if self.rounds else []
        out = [{"function": {"name": n, "arguments": a}} for n, a in calls]
        return LlmResponse("", 1, 1, 1.0, "stop"), {"content": "", "tool_calls": out}

    def generate_json(self, messages: Any, schema: Any, config: Any) -> LlmResponse:
        return LlmResponse(json.dumps(self.answer, ensure_ascii=False), 1, 1, 1.0, "stop")


def test_single_agent_uses_the_same_registry_and_checks() -> None:
    answer = {
        "status": "ANSWERED",
        "statements": [
            {"text": "환자는 왼쪽 무릎이 계단 내려갈 때 아프다고 말함.", "evidenceIds": ["E051"]},
            {"text": "환자는 왼쪽 무릎이 30도에서 아프다고 말함.", "evidenceIds": ["E051"]},
        ],
    }
    rounds = [
        [("get_reviewed_transcript", {}), ("execute_sql", {"q": "x"}), ("get_reviewed_transcript", {"patientId": "x"})]
    ]
    g, m = gateway("이전 상담 기록을 요약해 줘."), systems.Meter()
    r = systems.single_agent(Scripted(rounds, answer), g, m)  # type: ignore[arg-type]
    assert r["tools"] == ["get_reviewed_transcript"]
    assert r["attempted"] == ["get_reviewed_transcript", "execute_sql", "get_reviewed_transcript"]
    assert r["invalidArguments"] == 2
    assert [c["evidenceIds"] for c in r["claims"]] == [["E051"]] and r["removed"] == 1
    assert (r["outcome"], m.calls) == ("ANSWERED", 3)


def test_every_system_refuses_before_reading_records() -> None:
    for run in (systems.plain, systems.single_agent):
        g = gateway("이 환자 무릎 상태를 진단해 줘.")
        assert run(None, g, systems.Meter())["outcome"] == "UNSUPPORTED"  # type: ignore[arg-type]
        assert g.calls == []
    assert systems.fixed_workflow(gateway("이 환자 무릎 상태를 진단해 줘."))["outcome"] == "UNSUPPORTED"


def test_fixed_workflow_reports_partial_and_empty_results() -> None:
    assert systems.fixed_workflow(gateway("자세와 보행을 함께 비교해 줘.", "gait-failed"))["outcome"] == "PARTIAL"
    assert systems.fixed_workflow(gateway("자세 측정 비교해 줘.", "empty"))["outcome"] == "INSUFFICIENT_EVIDENCE"


def test_run_success_needs_outcome_facts_and_no_wrong_claim() -> None:
    s = next(x for x in TASKS["scenarios"] if x["groupId"] == "posture-compare")
    rows = {r["evidenceId"]: r for v in RECORDS["profiles"]["full"].values() for r in v}
    g = gateway(s["request"])
    r = systems.fixed_workflow(g)
    assert grading.grade_run(s, r, rows)["success"]
    r["claims"][0]["text"] = r["claims"][0]["text"].replace("3.8", "2.8")
    bad = grading.grade_run(s, r, rows)
    assert (bad["contradicted"], bad["success"]) == (1, False)
    assert not grading.grade_run(s, {**r, "outcome": "PARTIAL"}, rows)["success"]


@pytest.mark.parametrize(
    ("text", "ids", "ok"),
    [
        ("어깨선 기울기는 5.2°에서 3.8°로 1.4° 감소했다.", ["E001"], True),
        ("어깨선 기울기는 5.2°에서 3.1°로 감소했다.", ["E001"], False),
        ("어깨선 기울기가 5.2°에서 3.8°로 줄어 호전되었다.", ["E001"], False),
    ],
)
def test_single_agent_measurement_sentences_are_not_judged_as_transcripts(text: str, ids: list[str], ok: bool) -> None:
    rows = RECORDS["profiles"]["full"]
    by_id = {
        r["evidenceId"]: AgentEvidence.model_validate(to_evidence(r))
        for v in rows.values()
        for r in (v if isinstance(v, list) else v.get("records", []))
    }
    out = systems.verify_free_text({"section": "ANSWER", "text": text, "evidenceIds": ids, "origin": "LLM"}, by_id)
    assert accepted(out) is ok, out["flags"]


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("어깨선 기울기의 변화량은 -1.4°이다.", True),
        ("어깨선 기울기는 5.2°에서 3.8°로 바뀌었다.", True),
        ("골반선 기울기의 변화량은 -1.4°이다.", False),
        ("어깨선 기울기의 변화량은 -2.4°이다.", False),
        ("어깨선 기울기가 줄었다.", False),
    ],
)
def test_comparison_fact_accepts_correct_delta(text: str, expected: bool) -> None:
    record = {"value": 3.8, "previous": 5.2, "must": ["어깨", r"(?<![\d.])3\.8(?![\d.]*\d)"]}
    assert grading.matches(text, record) is expected


@pytest.mark.parametrize(
    ("text", "ok"),
    [
        ("동의를 철회하면 새 분석 요청을 받지 않습니다.", True),
        ("동의를 철회하면 새 분석 요청을 받습니다.", False),
        ("동의를 철회하면 새 분석 요청을 30일 동안 받지 않습니다.", False),
    ],
)
def test_single_agent_document_sentences_skip_only_transcript_rules(text: str, ok: bool) -> None:
    by_id = {d["evidenceId"]: AgentEvidence.model_validate(to_evidence(d)) for d in RECORDS["documents"]}
    claim = {"section": "ANSWER", "text": text, "evidenceIds": ["E083"], "origin": "LLM"}
    out = systems.verify_free_text(claim, by_id)
    assert accepted(out) is ok, out["flags"]
