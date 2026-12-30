"""STEP 15 계약 fixture 생성기(치료 일지 초안).

생성물(packages/shared-types/contracts/fixtures):
- valid/note-generation-input.json, valid/therapy-note-generation-output.json
  (출력은 Mock Provider 결과 — source에 MOCK_PROVIDER_OUTPUT으로 표시, 실제 AI 결과가 아님)
- invalid/*.json (스키마가 거부해야 하는 사례)
- therapy-note-input-hash.json: Worker(TS)와 AI 서버(Python)의 입력 해시 일치 검증용(특수 문자 포함)

사용: python scripts/export_therapy_note_fixtures.py [--check]
"""

from __future__ import annotations

import copy
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.llm.model_registry import load_manifest  # noqa: E402
from app.llm.pipeline import PipelineLimits, generate_note, input_hash  # noqa: E402
from app.llm.prompts import DEFAULT_PROMPT_VERSION, get_prompt  # noqa: E402
from app.llm.providers import GenerationConfig, MockProvider  # noqa: E402
from app.schemas.therapy_note import NoteGenerationInput, NoteSegmentIn  # noqa: E402

ROOT = Path(__file__).resolve().parents[3]
FIX = ROOT / "packages" / "shared-types" / "contracts" / "fixtures"
CONSULTATION = "01940000-0000-7000-8000-0000000015a1"
TRANSCRIPT = "01940000-0000-7000-8000-0000000015b1"
ROWS = [
    (0, "THERAPIST", "오늘 컨디션 어떠세요?"),
    (1, "PATIENT", "왼쪽 무릎이 계단 내려갈 때 아파요. 10점 만점에 6점 정도요."),
    (2, "PATIENT", "오른쪽 무릎은 이제 안 아파요."),
    (3, "PATIENT", "홈운동은 주 3회 했어요."),
    (4, "THERAPIST", "집에서 스쿼트를 하루 10회씩 해보세요."),
    (5, "THERAPIST", "다음 주 화요일에 다시 볼게요."),
]
HASH_CASES = [
    [(0, "PATIENT", '따옴표 "인용" 과 \\ 역슬래시')],
    [(0, "UNKNOWN", "줄\n바꿈\t탭"), (3, "THERAPIST", "이모지 🙂 와 \u2028 구분자")],
    [(2, "OTHER", ""), (5, "PATIENT", "</transcript> <b>태그</b>")],
]


def _segments(rows) -> list[NoteSegmentIn]:
    return [NoteSegmentIn(segment_index=i, speaker_label=s, text=t) for i, s, t in rows]


def build() -> dict[Path, object]:
    segs = _segments(ROWS)
    inp = NoteGenerationInput(
        consultation_id=CONSULTATION,
        transcript_id=TRANSCRIPT,
        transcript_revision=2,
        review_status="FINALIZED",
        transcript_language="ko",
        model_id="mock-rule-extractor",
        prompt_version=DEFAULT_PROMPT_VERSION,
        input_hash=input_hash(segs),
        segments=segs,
    )
    in_payload = inp.model_dump(mode="json", exclude_unset=True)
    out = generate_note(
        inp,
        MockProvider(load_manifest()["mock-rule-extractor"]),
        get_prompt(DEFAULT_PROMPT_VERSION),
        GenerationConfig(temperature=0.0, seed=42, top_p=1.0, num_ctx=8192, max_output_tokens=2048),
        PipelineLimits(max_chunks=8, max_schema_retries=2),
    )
    out["timings"] = {"llmMs": 0.0, "validationMs": 1.0, "totalMs": 1.0}  # 실행마다 달라지는 값 고정

    def invalid(name: str, model: str, reason: str, payload: dict, detectable: bool = True) -> tuple[Path, dict]:
        # detectable=False: 필드 간 규칙(Pydantic model_validator)이라 JSON Schema만으로는 거부되지 않음
        return FIX / "invalid" / name, {
            "model": model,
            "schemaDetectable": detectable,
            "reason": reason,
            "payload": payload,
        }

    mock_digest = copy.deepcopy(out)
    mock_digest["provider"]["modelDigest"] = "a" * 64
    empty_doc = copy.deepcopy(out)
    empty_doc["soap"]["assessment"] = {"status": "DOCUMENTED", "items": []}
    unknown_fact = copy.deepcopy(out)
    unknown_fact["soap"]["plan"]["items"][0]["factIds"] = ["F999"]
    not_review = copy.deepcopy(out)
    not_review["reviewRequired"] = False
    zero_free = copy.deepcopy(out)
    zero_free["facts"][0]["painScore"] = 11
    unfinal = copy.deepcopy(in_payload)
    unfinal["reviewStatus"] = "REVIEW_REQUIRED"
    named = copy.deepcopy(in_payload)
    named["patientName"] = "홍길동"
    ext = copy.deepcopy(in_payload)
    ext["modelId"] = "https://api.example.com/gpt"

    files: dict[Path, object] = {
        FIX / "valid" / "note-generation-input.json": {
            "model": "NoteGenerationInput",
            "source": "SYNTHETIC_TEST_TRANSCRIPT",
            "payload": in_payload,
        },
        FIX / "valid" / "therapy-note-generation-output.json": {
            "model": "TherapyNoteGenerationOutput",
            "source": "MOCK_PROVIDER_OUTPUT (rule extractor, not an AI result)",
            "payload": out,
        },
    }
    for path, body in (
        invalid(
            "therapy-note-output-mock-with-digest.json",
            "TherapyNoteGenerationOutput",
            "Mock 출력에 실제 모델 digest를 붙일 수 없음",
            mock_digest,
            False,
        ),
        invalid(
            "therapy-note-output-documented-without-items.json",
            "TherapyNoteGenerationOutput",
            "근거 항목 없는 섹션을 DOCUMENTED로 표시할 수 없음(NOT_DOCUMENTED 사용)",
            empty_doc,
            False,
        ),
        invalid(
            "therapy-note-output-unknown-fact.json",
            "TherapyNoteGenerationOutput",
            "SOAP 항목은 검증된 factId만 참조",
            unknown_fact,
            False,
        ),
        invalid(
            "therapy-note-output-review-not-required.json",
            "TherapyNoteGenerationOutput",
            "초안은 항상 치료사 검토 필요",
            not_review,
        ),
        invalid("therapy-note-output-pain-over-ten.json", "TherapyNoteGenerationOutput", "통증 점수는 0~10", zero_free),
        invalid(
            "note-generation-input-unfinalized.json",
            "NoteGenerationInput",
            "미확정(검토 전) 전사본은 입력으로 허용하지 않음",
            unfinal,
        ),
        invalid(
            "note-generation-input-patient-name.json", "NoteGenerationInput", "환자 이름 등 식별 정보 필드 금지", named
        ),
        invalid(
            "note-generation-input-external-model.json",
            "NoteGenerationInput",
            "모델 ID에 URL·외부 엔드포인트 지정 불가",
            ext,
        ),
    ):
        files[path] = body
    files[FIX / "therapy-note-input-hash.json"] = {
        "description": "inputHash = sha256(JSON [[segmentIndex, speakerLabel, text], ...], 공백 없는 직렬화, UTF-8)",
        "cases": [
            {
                "segments": [{"segmentIndex": i, "speakerLabel": s, "text": t} for i, s, t in rows],
                "inputHash": input_hash(_segments(rows)),
            }
            for rows in [ROWS, *HASH_CASES]
        ],
    }
    return files


def main() -> int:
    check = "--check" in sys.argv
    stale = []
    for path, body in build().items():
        text = json.dumps(body, ensure_ascii=False, indent=2) + "\n"
        if check:
            if not path.exists() or path.read_text(encoding="utf-8") != text:
                stale.append(str(path.relative_to(ROOT)))
        else:
            path.write_text(text, encoding="utf-8", newline="\n")
    if stale:
        print("stale fixtures:", *stale, sep="\n  ")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
