"""STEP 17 그림(docs/assets/step17). 구조 그림은 코드에서, 결과 그림은 저장된 실측 파일에서만 만든다.

  python scripts/step17_plots.py [--only 1,2]

결과 파일이 없는 그림은 만들지 않는다. 화면 캡처(17, 18번)는 브라우저 E2E가 저장한다.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]

import step16_plots as base  # noqa: E402
from step16_plots import INK2, arrow, box, canvas, finish  # noqa: E402

OUT = HERE.parents[2] / "docs" / "assets" / "step17"
RES = HERE.parent / "evaluation" / "agent" / "results"
BENCH = OUT / "benchmarks"
base.OUT = OUT
BACK, AI, DATA, ALERT = "#eaf2fd", "#fdf1ea", "#f3f6fb", "#fbeaea"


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


PLOTS: dict[int, Any] = {1: p01, 2: p02, 3: p03, 4: p04, 6: p06, 7: p07, 8: p08}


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
