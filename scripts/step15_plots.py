"""STEP 15 그래프(SVG) — 실제 평가 결과 JSON만 입력으로 쓴다(값을 만들어 넣지 않음).

입력: apps/ai-server/evaluation/therapy_note/results/test-*.json (evaluate_therapy_note.py 실행 결과, 합성 상담 test 8건)
      docs/assets/step15/evaluation/performance.json (Ollama 런타임 로그·docker stats 실측 요약)
출력: docs/assets/step15/evaluation-*.svg
실행: python scripts/step15_plots.py
"""

from __future__ import annotations

import json
import logging
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
logging.getLogger("matplotlib.font_manager").setLevel(logging.ERROR)
import matplotlib.pyplot as plt  # noqa: E402
import matplotlib.ticker  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
RESULTS = ROOT / "apps" / "ai-server" / "evaluation" / "therapy_note" / "results"
OUT = ROOT / "docs" / "assets" / "step15"
# (결과 파일, 표시 이름, 색) — 색은 시스템에 고정한다
SYSTEMS = [
    ("test-qwen3-4b-instruct", "Qwen3 4B", "#257de0"),
    ("test-qwen3-1.7b", "Qwen3 1.7B", "#f47230"),
    ("test-rule-baseline", "규칙 Baseline(LLM 아님)", "#00b894"),
]
INK, INK2 = "#191919", "#666666"
TAG = "합성 상담 test 8건 · 정답 사실 28개 · 실제 환자 데이터·임상 검증 아님"
plt.rcParams.update(
    {
        "font.family": ["Malgun Gothic", "NanumGothic", "Noto Sans CJK KR", "DejaVu Sans"],
        "svg.fonttype": "path",
        "svg.hashsalt": "remove-step15",
        "axes.unicode_minus": False,
        "axes.edgecolor": "#cccccc",
        "xtick.color": INK2,
        "ytick.color": INK2,
        "axes.labelcolor": INK2,
        "axes.grid": True,
        "axes.grid.axis": "y",
        "axes.axisbelow": True,
        "grid.color": "#eeeeee",
        "axes.spines.top": False,
        "axes.spines.right": False,
        "font.size": 10,
    }
)


def load() -> dict[str, dict]:
    return {f: json.loads((RESULTS / f"{f}.json").read_text(encoding="utf-8")) for f, _, _ in SYSTEMS}


def grouped(ax, labels: list[str], rows: list[tuple[str, str, list[float]]], fmt: str) -> None:
    w = 0.8 / len(rows)
    for i, (name, color, vals) in enumerate(rows):
        xs = [p + (i - (len(rows) - 1) / 2) * w for p in range(len(labels))]
        ax.bar(xs, vals, w, color=color, label=name, edgecolor="white", linewidth=1.5)
        for x, v in zip(xs, vals, strict=True):
            ax.annotate(fmt.format(v), (x, v), ha="center", va="bottom", fontsize=8, color=INK)
    ax.set_xticks(range(len(labels)), labels)


def finish(fig, axes, title: str, name: str) -> None:
    fig.suptitle(f"{title}\n{TAG}", x=0.01, ha="left", fontsize=11, color=INK)
    handles, labels = axes[0].get_legend_handles_labels()
    fig.legend(handles, labels, loc="lower center", ncol=3, frameon=False)
    fig.tight_layout(rect=(0, 0.07, 1, 0.98))
    fig.savefig(OUT / name, metadata={"Date": None})
    plt.close(fig)


def main() -> None:
    data = load()

    fig, axes = plt.subplots(1, 2, figsize=(11, 4.4), sharey=True)
    for ax, mode, name in (
        (axes[0], "loose", "Loose(섹션 + 근거)"),
        (axes[1], "strict", "Strict(+ 좌우·부정·통증 점수)"),
    ):
        rows = [
            (n, c, [data[f]["summary"]["validated"][mode][k] or 0 for k in ("precision", "recall", "f1")])
            for f, n, c in SYSTEMS
        ]
        grouped(ax, ["Precision", "Recall", "F1"], rows, "{:.2f}")
        ax.set_title(name, loc="left", fontsize=10, color=INK2)
        ax.set_ylim(0, 1.1)
    finish(fig, axes, "사실 추출 품질 — 서버 검증 후(제품 경로)", "evaluation-fact-quality.svg")

    fig, axes = plt.subplots(1, 2, figsize=(11, 4.4), sharey=True)
    for ax, key, name in ((axes[0], "raw", "모델 출력 그대로"), (axes[1], "validated", "서버 검증 후")):
        rows = [(n, c, [data[f]["summary"][key][k] for k in ("latErr", "negErr", "painErr")]) for f, n, c in SYSTEMS]
        grouped(ax, ["좌우", "부정", "통증 점수"], rows, "{:.0f}")
        ax.set_title(name, loc="left", fontsize=10, color=INK2)
        ax.yaxis.set_major_locator(matplotlib.ticker.MaxNLocator(integer=True))
    axes[0].set_ylabel("오류 수(정답과 짝지어진 사실 중)")
    finish(fig, axes, "중요 사실 오류", "evaluation-critical-errors.svg")

    llm = SYSTEMS[:2]
    fig, ax = plt.subplots(figsize=(11, 4.4))
    cases = [r["caseId"] for r in data[llm[0][0]]["results"]]
    grouped(ax, cases, [(n, c, [r["seconds"] for r in data[f]["results"]]) for f, n, c in llm], "{:.0f}")
    ax.set_ylabel("처리 시간(초, 재시도 포함)")
    finish(fig, [ax], "케이스별 처리 시간 — CPU 추론(Intel i3-14100F)", "evaluation-latency.svg")

    perf = json.loads((OUT / "evaluation" / "performance.json").read_text(encoding="utf-8"))["models"]
    fig, axes = plt.subplots(1, 3, figsize=(11, 4))
    specs = (
        ("peakMemoryGiB", "컨테이너 최대 메모리(GiB)", "{:.2f}"),
        ("promptTokPerSec", "입력 처리(토큰/초)", "{:.1f}"),
        ("evalTokPerSec", "출력 생성(토큰/초)", "{:.1f}"),
    )
    for ax, (key, name, fmt) in zip(axes, specs, strict=True):
        for i, (f, n, c) in enumerate(llm):
            v = perf[data[f]["system"]][key]
            ax.bar(i, v, 0.55, color=c, label=n)
            ax.annotate(fmt.format(v), (i, v), ha="center", va="bottom", fontsize=9, color=INK)
        ax.set_xticks(range(2), [n for _, n, _ in llm])
        ax.set_title(name, loc="left", fontsize=10, color=INK2)
    finish(fig, axes, "메모리와 처리 속도 실측", "evaluation-runtime.svg")


if __name__ == "__main__":
    main()
