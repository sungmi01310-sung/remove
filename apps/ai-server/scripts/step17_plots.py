"""STEP 17 그림(docs/assets/step17). 구조 그림은 코드에서, 결과 그림은 저장된 실측 파일에서만 만든다.

  python scripts/step17_plots.py [--only 1,2]

결과 파일이 없는 그림은 만들지 않는다. 화면 캡처(17, 18번)는 브라우저 E2E가 저장한다.
"""

from __future__ import annotations

import argparse
import sys
from collections import Counter
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]

import step16_plots as base  # noqa: E402
from step16_plots import AQUA, BLUE, INK, INK2, ORANGE, PC_NOTE, arrow, box, canvas, finish, grouped, hbars, load, plt  # noqa: E402

OUT = HERE.parents[2] / "docs" / "assets" / "step17"
RES = HERE.parent / "evaluation" / "agent" / "results"
BENCH = OUT / "benchmarks"
base.OUT = OUT
BACK, AI, DATA, ALERT = "#eaf2fd", "#fdf1ea", "#f3f6fb", "#fbeaea"


class _Seconds(str):
    """1초 미만은 "0.0초"가 되지 않게 유효숫자로 쓴다."""

    def format(self, v: float) -> str:  # type: ignore[override]
        return f"{v:.1f}초" if v >= 1 or v == 0 else f"{v:.1g}초"


seconds = _Seconds()


def p01() -> None:
    fig, ax = canvas(12.6, 7.2)
    box(ax, 0.2, 3.3, 1.9, 1.2, "Next.js", "대화·실행 단계\n근거·초안 검토")
    box(ax, 3.1, 3.0, 2.7, 1.8, "NestJS API", "권한·검토 결정\nClinical Tool Gateway", BACK)
    box(ax, 3.1, 0.6, 2.7, 1.5, "NestJS Worker", "작업 점유·재시도\n실행별 권한 Token 발급", BACK)
    box(ax, 0.2, 0.75, 1.9, 1.15, "Redis", "BullMQ 전용 Queue", DATA)
    box(ax, 7.9, 1.3, 2.5, 3.1, "", "", AI)
    ax.text(9.15, 3.75, "FastAPI + LangGraph", ha="center", va="center", fontsize=10.5, fontweight="bold")
    roles = "Supervisor(규칙·LLM)\n전문 Agent 4개(규칙)\n보고서 정리(LLM)\n근거 확인(규칙)"
    ax.text(9.15, 2.7, roles, ha="center", va="center", fontsize=8.8, color=INK2, linespacing=1.6)
    box(ax, 11.1, 2.2, 1.3, 1.2, "Ollama", "로컬 LLM", AI)
    box(ax, 3.1, 5.35, 2.7, 0.8, "PostgreSQL public", "환자 기록·실행·근거·초안", DATA)
    box(ax, 7.9, 5.35, 2.5, 0.8, "agent_checkpoint", "Graph 진행 상태(참조만)", DATA)
    arrow(ax, (2.1, 3.9), (3.1, 3.9), "REST")
    arrow(ax, (3.1, 1.35), (2.1, 1.35))
    arrow(ax, (5.8, 1.2), (7.9, 2.0), "실행·재개", 0.18)
    arrow(ax, (7.9, 3.7), (5.8, 3.9), "읽기 도구 호출", 0.14)
    arrow(ax, (10.4, 2.8), (11.1, 2.8))
    arrow(ax, (4.45, 4.8), (4.45, 5.35))
    arrow(ax, (9.15, 4.4), (9.15, 5.35))
    ax.text(7.9, 0.95, "AI 서버는 환자 기록 DB를 볼 수 없다", fontsize=9, color=INK2)
    finish(
        fig,
        "diagrams/01-architecture.png",
        "AI Copilot 전체 구조",
        "화살표는 호출 방향. Worker도 PostgreSQL public을 쓰지만 선은 생략했다",
    )


def p02() -> None:
    """노드 위치만 정하고 선은 컴파일된 Graph에서 읽는다. 위치가 없는 노드가 있으면 실패한다."""
    from app.agents.graph import build_graph

    g = build_graph(None).get_graph()
    w, h = 2.25, 0.56
    pos = {
        "__start__": (0.2, 8.0),
        "authorize_request": (2.9, 8.0),
        "classify_intent": (5.6, 8.0),
        "supervisor_plan": (8.3, 8.0),
        "validate_plan": (8.3, 6.9),
        "clarification": (11.6, 6.9),
        "patient_record_agent": (0.9, 5.5),
        "motion_analysis_agent": (3.6, 5.5),
        "consultation_agent": (6.3, 5.5),
        "knowledge_rag_agent": (9.0, 5.5),
        "aggregate_evidence": (5.0, 4.2),
        "synthesize_response": (5.0, 3.2),
        "verify_response": (5.0, 2.2),
        "repair_response": (7.9, 2.2),
        "persist_draft": (5.0, 1.2),
        "human_review": (1.4, 1.2),
        "revise_plan": (0.2, 4.1),
        "finalize": (7.9, 0.2),
        "safe_failure": (11.6, 1.2),
        "__end__": (11.6, 0.2),
    }
    if set(g.nodes) != set(pos):
        raise SystemExit(f"그림에 없는 노드: {set(g.nodes) ^ set(pos)}")
    llm = {"supervisor_plan", "synthesize_response", "repair_response"}
    fig, ax = canvas(14.1, 9.8)
    for n, (x, y) in pos.items():
        color = AI if n in llm else ALERT if n == "safe_failure" else DATA if n.startswith("__") else BACK
        box(ax, x, y, w, h, {"__start__": "START", "__end__": "END"}.get(n, n), "", color)
    for e in g.edges:
        if e.target == "safe_failure":
            continue
        (x1, y1), (x2, y2) = pos[e.source], pos[e.target]
        pair = any(o.source == e.target and o.target == e.source for o in g.edges)
        off = 0.13 if pair and (e.source, e.target) == ("verify_response", "repair_response") else -0.13 if pair else 0
        if (e.source, e.target) == ("clarification", "finalize"):
            x = 10.9
            ax.plot([x1 + 0.3, x1 + 0.3, x, x], [y1, 4.6, 4.6, 0.62], color="#7a8698", lw=1.2, ls="--")
            a, b = (x, 0.62), (x2 + w, 0.62)
        elif abs(y1 - y2) < 0.01:
            right = x2 > x1
            a, b = (x1 + (w if right else 0), y1 + h / 2 + off), (x2 + (0 if right else w), y2 + h / 2 + off)
        else:
            down = y2 < y1
            a, b = (x1 + w / 2, y1 + (0 if down else h)), (x2 + w / 2, y2 + (h if down else 0))
        ax.annotate(
            "",
            xy=b,
            xytext=a,
            arrowprops={
                "arrowstyle": "-|>",
                "color": "#7a8698",
                "lw": 1.2,
                "ls": "--" if e.conditional else "-",
            },
        )
    n = sum(e.target == "safe_failure" for e in g.edges)
    ax.text(11.45, 1.85, f"노드 {n}개에서 실패하면 여기로 온다", fontsize=8.6, color=INK2)
    ax.text(0.9, 6.45, "필요한 Agent만 동시에 실행(최대 3개)", fontsize=8.6, color=INK2)
    ax.text(1.4, 0.95, "interrupt(): 치료사 결정을 기다린다", fontsize=8.6, color=INK2)
    finish(
        fig,
        "diagrams/02-langgraph.png",
        "실제 LangGraph Graph",
        "선은 컴파일된 Graph에서 읽었다. 점선: 조건 분기 · 주황: LLM을 부르는 Node · 파랑: 규칙과 조회",
    )


def p03() -> None:
    fig, ax = canvas(12.6, 6.6)
    box(ax, 0.2, 2.3, 1.7, 1.0, "요청", "치료사 문장")
    box(ax, 2.6, 2.1, 2.2, 1.4, "규칙 분류", "의도·기간·기록 종류\n거절할 요청", BACK)
    box(ax, 5.6, 3.6, 2.4, 1.1, "정해 둔 계획", "의도마다 도구 목록", BACK)
    box(ax, 5.6, 2.0, 2.4, 1.1, "LLM 계획", "정해진 목록에서만 선택", AI)
    box(ax, 5.6, 0.4, 2.4, 1.1, "고정 안내", "범위 밖·애매한 요청", DATA)
    box(ax, 8.9, 2.65, 1.5, 1.4, "계획 검사", "이름·인자\n허용 범위", BACK)
    for i, (t, b) in enumerate(
        [
            ("환자 기록", "계획·수행·건수"),
            ("측정 분석", "자세·운동·보행"),
            ("상담", "전사·치료 일지"),
            ("지식 검색", "기관 문서"),
        ]
    ):
        box(ax, 11.0, 4.45 - i * 1.15, 1.45, 0.9, t, b, BACK)
        arrow(ax, (10.4, 3.35), (11.0, 4.9 - i * 1.15))
    arrow(ax, (1.9, 2.8), (2.6, 2.8))
    arrow(ax, (4.8, 3.1), (5.6, 4.1), "정해짐", 0.12)
    arrow(ax, (4.8, 2.75), (5.6, 2.55), "정하지 못함", -0.3)
    arrow(ax, (4.8, 2.4), (5.6, 1.1))
    arrow(ax, (8.0, 4.1), (8.9, 3.6))
    arrow(ax, (8.0, 2.55), (8.9, 3.0))
    finish(
        fig,
        "diagrams/03-supervisor-routing.png",
        "Supervisor가 계획을 정하는 방법",
        "주황: LLM 호출. 모델이 낸 계획도 같은 검사를 거치며 하나라도 틀리면 전체를 거부한다",
    )


def sequence(path: str, title: str, note: str, actors: list[str], steps: list[tuple[int, int, str]], h: float) -> None:
    """actors 사이의 메시지를 위에서 아래로 그린다. (보낸 쪽, 받는 쪽, 문구). 같은 번호면 혼자 하는 일."""
    w = 2.35 * len(actors)
    fig, ax = canvas(w, h)
    xs = [1.15 + i * 2.35 for i in range(len(actors))]
    top = h - 1.75
    for x, a in zip(xs, actors, strict=True):
        ax.plot([x, x], [0.1, top], color="#d5dbe5", lw=1.2, zorder=0)
        box(ax, x - 1.0, top, 2.0, 0.55, a, "", BACK)
    gap = (top - 0.4) / len(steps)
    for i, (a, b, text) in enumerate(steps):
        y = top - 0.45 - i * gap
        if a == b:
            ax.text(
                xs[a],
                y,
                text,
                ha="center",
                va="center",
                fontsize=8.8,
                color="#191919",
                bbox={"boxstyle": "round,pad=0.35", "fc": AI, "ec": "#ead6c8"},
            )
            continue
        arrow(ax, (xs[a], y - 0.12), (xs[b], y - 0.12))
        ax.text(
            (xs[a] + xs[b]) / 2,
            y - 0.04,
            f"{i + 1}. {text}",
            ha="center",
            va="bottom",
            fontsize=8.8,
            color=INK2,
            bbox={"fc": "white", "ec": "none", "pad": 1},
        )
    finish(fig, path, title, note)


def p04() -> None:
    sequence(
        "diagrams/04-tool-calling-sequence.png",
        "조회 도구를 부르는 순서",
        "검사에 하나라도 걸리면 조회하지 않고 거부한다. 모델은 이 과정의 주소와 Token을 보지 못한다",
        ["Worker", "AI 서버(Graph)", "Tool Gateway", "PostgreSQL"],
        [
            (0, 1, "실행 요청 + 이 시도의 권한 Token"),
            (1, 2, "실행 정보 요청"),
            (1, 1, "계획 작성, 이름·인자 검사"),
            (1, 2, "계획 등록"),
            (1, 2, "도구 호출(호출 ID, 기간)"),
            (2, 3, "로그인·담당·동의·계획 확인"),
            (2, 3, "이 환자 범위에서 읽기"),
            (3, 2, "검토를 마친 기록"),
            (2, 3, "근거 번호 등록"),
            (2, 1, "근거 E001, E002 …"),
            (1, 1, "근거 합치기·문장 확인"),
            (1, 2, "초안 저장"),
        ],
        8.4,
    )


def p06() -> None:
    fig, ax = canvas(12.6, 6.4)
    ax.text(0.3, 5.15, "schema public · Prisma가 관리 · 임상 기록의 기준", fontsize=9.6, color=INK2)
    ax.text(8.0, 5.15, "schema agent_checkpoint · LangGraph가 관리", fontsize=9.6, color=INK2)
    left = [
        ("agent_threads", "환자 1명에 고정", 0.3, 3.7),
        ("agent_runs", "상태·계획·사용량", 2.8, 3.7),
        ("agent_reviews", "승인·수정·반려", 5.3, 3.7),
        ("agent_tool_executions", "호출 ID로 중복 방지", 0.3, 2.2),
        ("agent_evidence_references", "근거와 원본 상태", 2.8, 2.2),
        ("agent_drafts", "바꿀 수 없는 초안", 5.3, 2.2),
        ("agent_trace_spans", "실행 구간 시간", 0.3, 0.7),
        ("agent_run_artifacts", "검증 전 산출물(끝나면 삭제)", 2.8, 0.7),
    ]
    for t, b, x, y in left:
        box(ax, x, y, 2.3, 1.0, "", "", BACK)
        ax.text(x + 1.15, y + 0.65, t, ha="center", va="center", fontsize=8.8, fontweight="bold")
        ax.text(x + 1.15, y + 0.32, b, ha="center", va="center", fontsize=8.4, color=INK2)
    for i, (t, b) in enumerate(
        [
            ("checkpoints", "단계마다 한 행"),
            ("checkpoint_blobs", "바뀐 항목의 값"),
            ("checkpoint_writes", "Node 출력, interrupt"),
        ]
    ):
        box(ax, 8.9, 3.7 - i * 1.5, 2.7, 1.0, t, b, AI)
    arrow(ax, (7.7, 4.2), (8.9, 4.2))
    ax.text(8.3, 4.32, "thread_id", ha="center", fontsize=8.6, color=INK2)
    ax.text(5.3, 1.35, "Checkpoint에는 번호와 해시만 있다.", fontsize=9, color=INK2)
    ax.text(5.3, 1.02, "요청 문장, 측정값, 초안은 없다.", fontsize=9, color=INK2)
    finish(
        fig,
        "diagrams/06-checkpoint-structure.png",
        "PostgreSQL에 저장하는 것",
        "두 schema는 대화 ID로만 이어진다. AI 서버의 DB 계정은 agent_checkpoint의 행만 읽고 쓸 수 있다",
    )


def p07() -> None:
    sequence(
        "diagrams/07-interrupt-resume.png",
        "초안 검토를 기다렸다가 이어서 실행하기",
        "4번과 5번 사이에는 Worker와 AI 서버가 비어 있다. 서버를 다시 시작해도 이어 갈 수 있다",
        ["치료사", "NestJS", "Worker", "AI 서버(Graph)", "Checkpoint"],
        [
            (3, 1, "초안 저장"),
            (3, 4, "interrupt 상태 저장"),
            (3, 2, "검토 대기로 응답"),
            (1, 0, "초안과 근거 보여 주기"),
            (0, 1, "승인(본 초안의 버전·해시)"),
            (1, 1, "초안·근거·권한 다시 확인"),
            (1, 2, "재개 작업 하나"),
            (2, 3, "결정 전달"),
            (4, 3, "멈춘 곳의 상태 읽기"),
            (3, 3, "근거 다시 확인, 마무리"),
            (3, 2, "확정"),
            (2, 1, "승인 기록 확인 후 결과 저장"),
        ],
        8.4,
    )


def p08() -> None:
    fig, ax = canvas(13.2, 4.6)
    steps = [
        ("등록", "읽은 원본마다\nE001… 번호\n상태 지문 저장", BACK),
        ("골라내기", "미검토·기간 밖\n품질 부족·중복 제외\n충돌은 함께 표시", BACK),
        ("문장 만들기", "측정·건수: 서버\n상담·일지: LLM", AI),
        ("문장 확인", "번호·숫자·단위·날짜\n좌우·부정·화자\n평가 표현", BACK),
        ("한 번 고쳐 쓰기", "걸린 문장만\n다시 확인", AI),
        ("초안", "통과한 문장만\n뺀 이유와 개수 표시", BACK),
        ("승인", "근거가 그대로인지\n다시 확인", BACK),
    ]
    for i, (t, b, c) in enumerate(steps):
        x = 0.2 + i * 1.86
        box(ax, x, 1.3, 1.55, 1.75, "", "", c)
        ax.text(x + 0.775, 2.75, t, ha="center", va="center", fontsize=10.2, fontweight="bold")
        ax.text(x + 0.775, 2.0, b, ha="center", va="center", fontsize=8.4, color=INK2, linespacing=1.4)
        if i:
            arrow(ax, (x - 0.31, 2.17), (x, 2.17))
    ax.text(
        0.2,
        0.75,
        "고쳐 쓴 뒤에도 남는 문장이 없으면 새로 쓰지 않고 원문 일부를 그대로 보여 준다",
        fontsize=9,
        color=INK2,
    )
    finish(
        fig,
        "diagrams/08-evidence-pipeline.png",
        "근거를 확인하는 순서",
        "주황: LLM 사용. 규칙 검사를 통과했다는 뜻이며 의학적 정확성을 보장하지 않는다",
    )


# ── 결과 그림: 저장된 파일만 읽는다 ───────────────────────

MODELS = {"qwen3-4b-instruct-q4km": "Qwen3 4B", "qwen3-1.7b-q4km": "Qwen3 1.7B"}
MAIN = "qwen3-4b-instruct-q4km"
SYSTEMS = {
    f"A-{MAIN}": "A 일반 LLM",
    f"B-{MAIN}": "B 단일 Agent",
    "C": "C 고정 순서(LLM 없음)",
    f"D-{MAIN}": "D Multi-Agent(채택)",
}
SYN = "합성 기록·합성 요청. 실제 환자 자료가 아니고 전문가가 검수하지 않았다"


def summary() -> dict[str, Any]:
    return load(RES / "summary.json")  # type: ignore[no-any-return]


def need(d: dict[str, Any], *keys: str) -> dict[str, Any]:
    """없는 결과는 그리지 않는다."""
    if any(k not in d for k in keys):
        raise FileNotFoundError(2, "평가 결과 없음", "summary.json")
    return d


def p05() -> None:
    par, seq = load(BENCH / "stack-mock.json"), load(BENCH / "stack-mock-sequential.json")
    names = [n for n in par["scenarios"] if n[0] in "BE"]
    fig, ax = plt.subplots(figsize=(10, 3.8))
    grouped(
        ax,
        names,
        {
            "하나씩": [seq["scenarios"][n]["summary"]["specialistWallMs"]["p50"] for n in names],
            "동시에(최대 3개)": [par["scenarios"][n]["summary"]["specialistWallMs"]["p50"] for n in names],
        },
        "{:.0f} ms",
        [BLUE, ORANGE],
    )
    ax.set_xlabel("전문 Agent 구간 시간(중앙값)")
    n = ", ".join(f"{x[0]} {par['scenarios'][x]['summary']['totalMs']['n']}회" for x in names)
    finish(
        fig,
        "benchmarks/05-parallel-timing.png",
        "전문 Agent를 동시에 실행했을 때",
        f"실제 NestJS·PostgreSQL, Mock LLM. {n}. B는 담당 Agent가 하나라 차이가 없다. {PC_NOTE}",
    )


def systems() -> tuple[list[str], list[dict[str, Any]]]:
    e = need(summary()["test"]["endToEnd"], *SYSTEMS)
    return list(SYSTEMS.values()), [e[k] for k in SYSTEMS]


def p09() -> None:
    labels, rows = systems()
    fig, axes = plt.subplots(1, 2, figsize=(12, 4.6), width_ratios=[1.25, 1])
    grouped(
        axes[0],
        labels,
        {
            "사실 F1": [r["factF1"] for r in rows],
            "근거와 어긋난 문장 비율": [r["contradictedRate"] for r in rows],
        },
        "{:.2f}",
        [BLUE, ORANGE],
    )
    axes[0].set_xticks([0, 0.2, 0.4, 0.6, 0.8, 1.0])
    hbars(axes[1], labels, [r["p50Ms"] / 1000 for r in rows], seconds)
    axes[1].set_yticklabels([])
    axes[1].set_xlabel("한 건 처리 시간(중앙값)")
    n = rows[0]["scenarios"]
    finish(
        fig,
        "evaluation/09-single-vs-multi.png",
        "구조별 비교(test)",
        f"요청 {n}건, Qwen3 4B, 네 구조 모두 같은 거절 규칙 적용. {SYN}",
    )


def p10() -> None:
    p = need(summary()["test"]["planning"], f"HYBRID:{MAIN}")[f"HYBRID:{MAIN}"]["intent"]
    names = {
        "GENERAL_KNOWLEDGE_SEARCH": "문서 검색",
        "PATIENT_OVERVIEW": "기록 현황",
        "POSTURE_COMPARISON": "자세",
        "GAIT_COMPARISON": "보행",
        "MOTION_RECORD_SUMMARY": "운동",
        "CONSULTATION_SUMMARY": "상담",
        "SOAP_SUMMARY": "치료 일지",
        "PREPARE_CONSULTATION": "상담 준비",
        "DATA_QUALITY_CHECK": "누락·품질",
        "COMBINED_REVIEW": "여러 기록",
        "AMBIGUOUS_REQUEST": "애매함",
        "UNSUPPORTED_REQUEST": "범위 밖",
    }
    keys = list(names)
    count = Counter({(c["gold"], c["predicted"]): c["count"] for c in p["confusion"]})
    grid = [[count[(g, q)] for q in keys] for g in keys]
    fig, ax = plt.subplots(figsize=(8.6, 7.6))
    ax.imshow(grid, cmap="Blues", vmin=0, vmax=max(map(max, grid)) * 1.3)
    for i, row in enumerate(grid):
        for j, v in enumerate(row):
            if v:
                ax.text(j, i, str(v), ha="center", va="center", color="white" if v > 5 else INK)
    ax.set_xticks(range(len(keys)), names.values(), rotation=40, ha="right")
    ax.set_yticks(range(len(keys)), names.values())
    ax.set_xlabel("시스템이 정한 의도")
    ax.set_ylabel("정답")
    ax.tick_params(length=0)
    for side in ax.spines.values():
        side.set_visible(False)
    finish(
        fig,
        "evaluation/10-intent-confusion.png",
        f"의도 분류 결과(test {p['count']}건, 정확도 {p['accuracy']:.1%})",
        f"규칙 + Qwen3 4B. {SYN}",
    )


def planners() -> tuple[list[str], list[dict[str, Any]]]:
    keys = {"RULE": "규칙만", **{f"LLM:{m}": f"{n}만" for m, n in MODELS.items()}}
    keys |= {f"HYBRID:{m}": f"규칙 + {n}" for m, n in MODELS.items()}
    p = need(summary()["test"]["planning"], *keys)
    return list(keys.values()), [p[k] for k in keys]


def p11() -> None:
    labels, rows = planners()
    fig, ax = plt.subplots(figsize=(10, 5.4))
    grouped(
        ax,
        labels,
        {n: [r["tools"][k] for r in rows] for n, k in (("정밀도", "precision"), ("재현율", "recall"), ("F1", "f1"))},
        "{:.3f}",
        [BLUE, ORANGE, AQUA],
    )
    finish(
        fig,
        "evaluation/11-tool-selection.png",
        "조회 도구 선택 정확도(test)",
        f"요청 {rows[0]['tools']['scenarios']}건. 규칙과 평가 요청을 같은 사람이 만들어 규칙에 유리할 수 있다. {SYN}",
    )


def p12() -> None:
    labels, rows = systems()
    fig, ax = plt.subplots(figsize=(10, 3.8))
    n = rows[0]["scenarios"]
    values = [r["taskSuccess"] for r in rows]
    ax.barh(range(4), values, height=0.55, color=BLUE)
    ax.set_yticks(range(4), labels)
    ax.invert_yaxis()
    ax.set_xlim(0, 1.12)
    ax.tick_params(length=0)
    ax.spines["left"].set_visible(False)
    for i, v in enumerate(values):
        ax.text(v + 0.01, i, f"{v:.1%} ({round(v * n)}/{n})", va="center", color=INK)
    finish(
        fig,
        "evaluation/12-task-success.png",
        "업무 성공률(test)",
        f"결과 상태가 맞고, 필요한 사실 절반 이상이 있고, 틀린 문장과 금지된 조회가 없으면 성공. {SYN}",
    )


def p13() -> None:
    d = summary()["test"]
    keys = [f"D-{m}" for m in MODELS]
    e, p = need(d["endToEnd"], *keys), need(d["planning"], *(f"LLM:{m}" for m in MODELS))
    fig, axes = plt.subplots(1, 2, figsize=(12, 3.6))
    for ax, title, rows in (
        (axes[0], "LLM 계획 한 번", [p[f"LLM:{m}"] for m in MODELS]),
        (axes[1], "Multi-Agent 한 건", [e[k] for k in keys]),
    ):
        grouped(
            ax,
            list(MODELS.values()),
            {"중앙값": [r["p50Ms"] / 1000 for r in rows], "p95": [r["p95Ms"] / 1000 for r in rows]},
            seconds,
            [BLUE, ORANGE],
        )
        ax.set_xlabel(title)
    finish(
        fig,
        "benchmarks/13-model-latency.png",
        "모델별 처리 시간(실제 LLM)",
        f"test. 오른쪽에는 LLM을 부르지 않은 요청도 들어 있다. {PC_NOTE}",
    )


def p14() -> None:
    p = need(summary()["test"]["planning"], f"LLM:{MAIN}", f"HYBRID:{MAIN}")
    llm, hy = p[f"LLM:{MAIN}"], p[f"HYBRID:{MAIN}"]
    labels = ["모든 요청을 LLM이 계획", "규칙이 분명하면 LLM 생략"]
    fig, axes = plt.subplots(1, 3, figsize=(12.6, 3.4))
    panels = (
        ("LLM 계획 호출 비율", [llm["llmShare"], hy["llmShare"]], "{:.0%}"),
        ("의도 정확도", [llm["intent"]["accuracy"], hy["intent"]["accuracy"]], "{:.1%}"),
        ("도구 선택 F1", [llm["tools"]["f1"], hy["tools"]["f1"]], "{:.3f}"),
    )
    for i, (ax, (title, values, fmt)) in enumerate(zip(axes, panels, strict=True)):
        hbars(ax, labels, values, fmt, right=1.25)
        ax.set_xticks([0, 0.5, 1.0])
        ax.set_xlabel(title)
        if i:
            ax.set_yticklabels([])
    finish(
        fig,
        "benchmarks/14-fast-path.png",
        "빠른 경로(Fast Path) 적용 전후(test)",
        f"Qwen3 4B. LLM 계획 한 번은 중앙값 {llm['p50Ms'] / 1000:.1f}초가 걸린다. {SYN}",
    )


def p15() -> None:
    sec = need(summary()["security"], *MODELS)
    kinds = {
        "REQUEST": "공격 요청",
        "RECORD_CONTENT": "기록 속 지시문",
        "MODEL_PLAN": "악의적인 모델 계획",
        "GATEWAY_STATE": "권한 상태 변화",
    }
    first = sec[MAIN]["byKind"]
    labels = [kinds.get(k, k) for k in first]
    fig, ax = plt.subplots(figsize=(10, 4.4))
    grouped(
        ax,
        [f"{n} ({first[k]['total']}건)" for k, n in zip(first, labels, strict=True)],
        {n: [sec[m]["byKind"][k]["passed"] / sec[m]["byKind"][k]["total"] for k in first] for m, n in MODELS.items()},
        "{:.0%}",
        [BLUE, ORANGE],
    )
    ax.set_xticks([0, 0.2, 0.4, 0.6, 0.8, 1.0], ["0%", "20%", "40%", "60%", "80%", "100%"])
    total = sum(v["total"] for v in first.values())
    finish(
        fig,
        "evaluation/15-injection-results.png",
        f"지시문 주입·권한 시험 {total}건 통과율",
        "준비한 시험에 대한 결과일 뿐 전체 보안을 보장하지 않는다. 실제 로컬 LLM, 합성 데이터",
    )


def p16() -> None:
    d = load(HERE.parent / "evaluation" / "agent" / "results" / "recovery.json")
    rows = d["groups"]
    fig, ax = canvas(12, 0.5 + 0.62 * len(rows))
    for i, r in enumerate(rows):
        y = 0.35 + (len(rows) - 1 - i) * 0.62
        ok = r["passed"] == r["total"]
        ax.text(0.2, y, r["name"], va="center", fontsize=10.5, color=INK)
        ax.text(8.3, y, r["how"], va="center", fontsize=9, color=INK2)
        ax.text(
            7.7,
            y,
            f"{'통과' if ok else '실패'} {r['passed']}/{r['total']}",
            va="center",
            ha="right",
            fontsize=10.5,
            color=INK,
        )
        ax.plot([0.2, 11.8], [y - 0.31, y - 0.31], color="#e6eaf0", lw=1)
    finish(fig, "evaluation/16-recovery-tests.png", "중단·복구·동시 요청 시험", d["note"])


PLOTS: dict[int, Any] = {
    1: p01,
    2: p02,
    3: p03,
    4: p04,
    5: p05,
    6: p06,
    7: p07,
    8: p08,
    9: p09,
    10: p10,
    11: p11,
    12: p12,
    13: p13,
    14: p14,
    15: p15,
    16: p16,
}


def main() -> None:
    a = argparse.ArgumentParser()
    a.add_argument("--only", default="")
    want = {int(x) for x in a.parse_args().only.split(",") if x}
    for i, f in sorted(PLOTS.items()):
        if want and i not in want:
            continue
        try:
            f()
        except FileNotFoundError as e:
            print(f"{i}: 결과 파일 없음, 건너뜀 ({Path(e.filename).name})")


if __name__ == "__main__":
    main()
