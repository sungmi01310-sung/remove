"""STEP 16 그림 15개(docs/assets/step16). 저장된 실측 결과 파일만 읽으며, 결과가 없는 그림은 만들지 않는다.

  python scripts/step16_plots.py [--only 5,6]

색은 검증된 categorical 1~3번(파랑, 주황, 청록)만 쓰고 값은 막대 옆에 직접 적는다.
"""

from __future__ import annotations

import argparse
import json
import logging
from pathlib import Path
from typing import Any

import matplotlib

matplotlib.use("Agg")
logging.getLogger("matplotlib.font_manager").setLevel(logging.ERROR)
import matplotlib.pyplot as plt  # noqa: E402
from matplotlib.patches import FancyBboxPatch  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
RES = ROOT / "evaluation" / "knowledge" / "results"
OUT = ROOT.parents[1] / "docs" / "assets" / "step16"
BENCH = OUT / "benchmarks"
BLUE, ORANGE, AQUA, GREY, INK, INK2 = "#257de0", "#f47230", "#00b894", "#b8b8b8", "#191919", "#666666"
TEST_NOTE = "합성 문서(검색되는 조각 143개), 근거가 있는 test 질문 54개. 실제 기관 자료가 아님"
DEV_NOTE = "합성 문서, 근거가 있는 dev 질문 24개(문항 하나가 약 0.04). 실제 기관 자료가 아님"
PC_NOTE = "i3-14100F, RAM 15.8 GB, CPU 추론, 개발 PC 1대에서 측정"
plt.rcParams.update(
    {
        "font.family": ["Malgun Gothic", "NanumGothic", "Noto Sans CJK KR", "DejaVu Sans"],
        "axes.unicode_minus": False,
        "axes.edgecolor": "#cccccc",
        "axes.labelcolor": INK2,
        "xtick.color": INK2,
        "ytick.color": INK2,
        "axes.spines.top": False,
        "axes.spines.right": False,
        "font.size": 10.5,
        "savefig.facecolor": "white",
    }
)


def load(p: Path) -> Any:
    return json.loads(p.read_text(encoding="utf-8"))


def finish(fig: Any, path: str, title: str, note: str) -> None:
    fig.tight_layout(rect=(0, 0.05, 1, 0.9))
    h = fig.get_size_inches()[1]
    fig.text(0.02, 1 - 0.18 / h, title, fontsize=13, fontweight="bold", color=INK, va="top")
    fig.text(0.02, 0.1 / h, note, fontsize=8.5, color=INK2, va="bottom")
    p = OUT / path
    p.parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(p, dpi=140)
    plt.close(fig)
    print(path)


def hbars(ax: Any, labels: list[str], values: list[float], fmt: str, colors: Any = BLUE, right: float = 0.0) -> None:
    y = range(len(labels))
    ax.barh(y, values, height=0.55, color=colors)
    ax.set_yticks(y, labels)
    ax.invert_yaxis()
    hi = right or max(values) * 1.18
    ax.set_xlim(0, hi)
    for i, v in enumerate(values):
        ax.text(v + hi * 0.01, i, fmt.format(v), va="center", color=INK)
    ax.tick_params(length=0)
    ax.spines["left"].set_visible(False)


def grouped(ax: Any, labels: list[str], series: dict[str, list[float | None]], fmt: str, colors: list[str]) -> None:
    n = len(series)
    h = 0.76 / n
    hi = max(v for s in series.values() for v in s if v is not None) * 1.2
    for k, (name, vals) in enumerate(series.items()):
        ys = [i + (k - (n - 1) / 2) * h for i in range(len(labels))]
        ax.barh(ys, [v or 0 for v in vals], height=h * 0.88, color=colors[k], label=name)
        for y, v in zip(ys, vals, strict=True):
            ax.text((v or 0) + hi * 0.01, y, "측정 안 함" if v is None else fmt.format(v), va="center", fontsize=9.5)
    ax.set_yticks(range(len(labels)), labels)
    ax.invert_yaxis()
    ax.set_xlim(0, hi)
    ax.tick_params(length=0)
    ax.spines["left"].set_visible(False)
    if n > 1:
        ax.legend(frameon=False, loc="lower right", bbox_to_anchor=(1, 1.0), ncols=n, borderaxespad=0.1)


def box(ax: Any, x: float, y: float, w: float, h: float, title: str, body: str = "", color: str = "#f3f6fb") -> None:
    ax.add_patch(
        FancyBboxPatch((x, y), w, h, boxstyle="round,pad=0,rounding_size=0.08", fc=color, ec="#c9d3e2", lw=1.1)
    )
    ax.text(
        x + w / 2,
        y + h / 2 + (0.17 if body else 0),
        title,
        ha="center",
        va="center",
        fontsize=10.5,
        fontweight="bold",
        color=INK,
    )
    if body:
        ax.text(x + w / 2, y + h / 2 - 0.2, body, ha="center", va="center", fontsize=8.6, color=INK2, linespacing=1.35)


def arrow(ax: Any, a: tuple[float, float], b: tuple[float, float], text: str = "", dy: float = 0.12) -> None:
    ax.annotate("", xy=b, xytext=a, arrowprops={"arrowstyle": "-|>", "color": "#7a8698", "lw": 1.3})
    if text:
        ax.text((a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + dy, text, ha="center", fontsize=8.6, color=INK2)


def canvas(w: float, h: float) -> tuple[Any, Any]:
    fig, ax = plt.subplots(figsize=(w, h))
    ax.set_xlim(0, w)
    ax.set_ylim(0, h - 1)
    ax.axis("off")
    return fig, ax


def p01() -> None:
    fig, ax = canvas(12, 6.6)
    box(ax, 0.2, 2.2, 1.9, 1.3, "Next.js", "검색·답변·인용\n문서 관리")
    box(ax, 3.2, 2.9, 2.5, 1.5, "NestJS API", "인증·권한·모든 SQL\n인용 조회", "#eaf2fd")
    box(ax, 3.2, 0.7, 2.5, 1.5, "NestJS Worker", "문서 처리·재색인\n답변 작업", "#eaf2fd")
    box(ax, 7.3, 1.8, 2.3, 1.7, "FastAPI", "추출·임베딩·순위 결합\n재정렬·생성·근거 검증", "#fdf1ea")
    box(ax, 10.4, 2.0, 1.45, 1.3, "Ollama", "Qwen3 4B\n로컬 CPU", "#fdf1ea")
    box(ax, 3.2, 4.65, 2.5, 0.85, "PostgreSQL", "pgvector · pg_trgm")
    box(ax, 0.2, 0.75, 1.9, 0.95, "Redis", "작업 대기열")
    box(ax, 7.3, 4.65, 2.3, 0.85, "RustFS", "원본 파일")
    arrow(ax, (2.1, 3.0), (3.2, 3.5), "REST")
    arrow(ax, (5.7, 3.6), (7.3, 3.0), "허용된 조각만", 0.17)
    arrow(ax, (5.7, 1.5), (7.3, 2.2))
    arrow(ax, (9.6, 2.65), (10.4, 2.65))
    arrow(ax, (4.45, 4.4), (4.45, 4.65))
    arrow(ax, (3.2, 1.35), (2.1, 1.25))
    arrow(ax, (8.45, 3.5), (8.45, 4.65))
    ax.text(7.3, 1.35, "FastAPI는 DB에 접속하지 않는다", fontsize=9, color=INK2)
    finish(
        fig,
        "diagrams/01-architecture.png",
        "RAG 구조",
        "화살표는 호출 방향. Worker도 PostgreSQL과 RustFS를 쓰지만 선은 생략했다",
    )


def p02() -> None:
    fig, ax = canvas(12, 3.7)
    steps = [
        ("업로드", "형식·크기\nSHA-256"),
        ("본문 추출", "별도 프로세스\n시간·메모리 제한"),
        ("조각 나누기", "절 단위\n최대 256토큰"),
        ("임베딩", "E5-small\n16개씩, 이어하기"),
        ("검토 대기", "추출 본문을\n사람이 확인"),
        ("공개", "이때부터 검색\n철회하면 제외"),
    ]
    for i, (t, b) in enumerate(steps):
        x = 0.2 + i * 1.97
        box(ax, x, 0.7, 1.6, 1.35, t, b, "#fdf1ea" if i in (1, 2, 3) else "#eaf2fd")
        if i:
            arrow(ax, (x - 0.37, 1.37), (x, 1.37))
    finish(fig, "diagrams/02-ingestion.png", "문서 처리 과정", "주황: AI 서버가 계산 · 파랑: 백엔드와 사람이 처리")


def run(rows: list[dict], rid: str, strategy: str) -> dict:
    return next(r["metrics"] for r in rows if r["runId"].startswith(rid) and r["strategy"] == strategy)


def p03() -> None:
    rows = load(RES / "dev" / "chunk-strategy.json")
    ks = {"FIXED_TOKEN": "고정 길이", "PARAGRAPH": "문단", "SECTION": "절(채택)"}
    ms = [run(rows, f"multilingual-e5-small__{k}-256-32", "DENSE_ONLY") for k in ks]
    fig, ax = plt.subplots(figsize=(8, 3.9))
    series = {"MRR": [m["mrr"] for m in ms], "Recall@1": [m["recall@1"] for m in ms]}
    grouped(ax, list(ks.values()), series, "{:.3f}", [BLUE, ORANGE])
    finish(fig, "evaluation/03-chunking.png", "조각 나누는 방식별 벡터 검색 품질(dev)", DEV_NOTE)


def p04() -> None:
    rows = load(RES / "test" / "no-rerank.json")
    ms = [
        run(rows, f"{m}__SECTION-256-32", "DENSE_ONLY")
        for m in ("multilingual-e5-small", "multilingual-e5-base", "bge-m3")
    ]
    fig, ax = plt.subplots(figsize=(8, 3.9))
    series = {"Recall@1": [m["recall@1"] for m in ms], "Recall@5": [m["recall@5"] for m in ms]}
    grouped(ax, ["E5-small(채택)", "E5-base", "BGE-M3"], series, "{:.3f}", [ORANGE, BLUE])
    finish(fig, "evaluation/04-embedding-recall.png", "세 임베딩 모델 모두 Recall@5가 1.0(test, 벡터 검색)", TEST_NOTE)


def strategies() -> tuple[list[str], list[dict]]:
    rows = load(RES / "test" / "no-rerank.json")
    ms = [run(rows, "multilingual-e5-small__SECTION-256-32", s) for s in ("LEXICAL_ONLY", "DENSE_ONLY", "HYBRID_RRF")]
    return ["단어", "벡터", "벡터+단어(RRF)", "RRF+재정렬(채택)"], [
        *ms,
        load(RES / "test" / "final-rerank.json")[0]["metrics"],
    ]


def metric_plot(key: str, name: str, path: str) -> None:
    labels, ms = strategies()
    fig, ax = plt.subplots(figsize=(8, 3.8))
    hbars(ax, labels, [m[key] for m in ms], "{:.3f}", [GREY, GREY, GREY, BLUE], 1.15)
    finish(fig, path, f"검색 방식별 {name}(test, E5-small)", TEST_NOTE)


def p05() -> None:
    metric_plot("mrr", "MRR", "evaluation/05-mrr-by-strategy.png")


def p06() -> None:
    metric_plot("ndcg@5", "nDCG@5", "evaluation/06-ndcg-by-strategy.png")


def p07() -> None:
    d = load(BENCH / "vector-search.json")["results"]
    fig, axes = plt.subplots(1, 2, figsize=(11, 4.2))
    scopes = (("broadScope", "문서의 98%를 볼 수 있을 때"), ("narrowScope", "2%만 볼 수 있을 때(기관 하나)"))
    for ax, (k, t) in zip(axes, scopes, strict=True):
        series = {
            "정확 검색": [r[k]["exact"]["p95Ms"] for r in d],
            "HNSW": [r[k]["hnsw"]["p95Ms"] if r[k]["hnsw"]["indexScans"] else None for r in d],
        }
        grouped(ax, [f"{r['vectors']:,}개" for r in d], series, "{:.1f}", [BLUE, ORANGE])
        for txt in ax.texts:
            if txt.get_text() == "측정 안 함":
                txt.set_text("색인 안 씀")
        ax.set_xlabel("p95 (ms)")
        ax.set_title(t, loc="left", fontsize=10.5, color=INK, pad=24)
    note = "합성 384차원 벡터, 상위 20개, 질의 100회. 1,000개에서는 PostgreSQL이 HNSW를 고르지 않음"
    finish(fig, "benchmarks/07-exact-vs-hnsw.png", "HNSW는 볼 수 있는 문서가 많을 때만 빠르다", note)


def p08() -> None:
    res = load(BENCH / "vector-search.json")["results"]
    fig, axes = plt.subplots(1, 2, figsize=(11.5, 4.4))
    ax = axes[0]
    b = res[-1]["broadScope"]["efSweep"]
    ax.plot([e["p50Ms"] for e in b], [e["recallAt20"] for e in b], "o", ms=8, color=BLUE)
    off = {20: (9, -4), 40: (9, -4), 100: (-9, -4), 200: (4, 9), 400: (0, 9)}
    for e in b:
        ax.annotate(
            f"ef={e['ef']}",
            (e["p50Ms"], e["recallAt20"]),
            xytext=off[e["ef"]],
            textcoords="offset points",
            fontsize=9.5,
            ha="right" if e["ef"] == 100 else "left",
        )
    ax.set_xlabel("p50 지연 (ms)")
    ax.set_ylabel("recall@20")
    ax.set_xlim(4, 7)
    ax.set_ylim(0.965, 1.004)
    ax.grid(color="#eeeeee")
    ax.set_axisbelow(True)
    ax.set_title("98%를 볼 수 있을 때, 50,000개", loc="left", fontsize=10.5, color=INK, pad=24)
    big = [r for r in res if r["broadScope"]["hnsw"]["indexScans"]]
    series = {
        "98%를 볼 수 있을 때": [r["broadScope"]["hnsw"]["recallAt20"] for r in big],
        "2%만 볼 수 있을 때": [r["narrowScope"]["hnsw"]["recallAt20"] for r in big],
    }
    grouped(axes[1], [f"{r['vectors']:,}개" for r in big], series, "{:.3f}", [BLUE, ORANGE])
    axes[1].set_xlabel("recall@20 (ef=100)")
    note = "합성 384차원 벡터, 질의 100회. recall은 정확 검색 결과와 비교. 왼쪽 세로축은 0.965부터 시작"
    finish(
        fig, "benchmarks/08-hnsw-recall-latency.png", "HNSW 정확도와 지연: 볼 수 있는 범위가 좁으면 결과를 놓친다", note
    )


def p09() -> None:
    rows = load(RES / "test" / "no-rerank.json")
    pick = [
        r
        for r in rows
        if r["runId"].startswith("multilingual-e5-small__SECTION-256-32") and r["strategy"] == "HYBRID_RRF"
    ]
    names = ["1위", "2위", "3위", "4위 이하"]

    def ranks(r: dict) -> list[int]:
        c = [0, 0, 0, 0]
        for q in r["perQuestion"]:
            k = round(1 / q["mrr"]) if q["mrr"] else 99
            c[min(k, 4) - 1] += 1
        return c

    series: dict[str, list[float | None]] = {
        "재정렬 전(RRF)": list(ranks(pick[0])),
        "재정렬 후": list(ranks(load(RES / "test" / "final-rerank.json")[0])),
    }
    fig, ax = plt.subplots(figsize=(8, 4.2))
    grouped(ax, names, series, "{:.0f}", [GREY, BLUE])
    ax.set_xlabel("질문 수")
    finish(fig, "evaluation/09-rerank-rank.png", "첫 번째 정답 조각의 순위: 재정렬 전과 후(test)", TEST_NOTE)


def answers(name: str) -> dict:
    return load(RES / "answers" / name)


CONDS = {
    "PLAIN/raw": "일반 LLM",
    "DENSE/final": "벡터 검색",
    "HYBRID/final": "벡터+단어",
    "RERANK/final": "재정렬(채택)",
    "ORACLE/final": "정답 문서만 제공",
}


def p10() -> None:
    d = answers("test-comparison.json")
    ks = [k for k in CONDS if k in d]
    fig, ax = plt.subplots(figsize=(8, 4.4))
    hbars(
        ax,
        [CONDS[k] for k in ks],
        [d[k]["factF1"] for k in ks],
        "{:.3f}",
        [ORANGE if k == "PLAIN/raw" else BLUE if k == "RERANK/final" else GREY for k in ks],
        1.15,
    )
    n = d[ks[0]]
    note = f"같은 test 질문 {n['questions']}개(답이 있는 질문 {n['answerable']}개), Qwen3 4B. 합성 문서, 규칙 기반 채점, 검증 규칙은 수정 전"
    finish(fig, "evaluation/10-fact-f1.png", "조건별 Fact F1", note)


def p11() -> None:
    d = answers("test-summary.json")
    a, b = d["RERANK/raw"], d["RERANK/final"]
    keys = {
        "forbiddenFacts": "틀린 사실",
        "claimsWithoutVerifiedCitation": "원문 확인이 안 된 문장",
        "claimsFailingValidation": "검증 규칙에 걸린 문장",
        "missedFacts": "빠뜨린 정답 사실",
    }
    fig, ax = plt.subplots(figsize=(8.4, 4.4))
    series: dict[str, list[float | None]] = {"검증 전": [a[k] for k in keys], "검증 후": [b[k] for k in keys]}
    grouped(ax, list(keys.values()), series, "{:.0f}", [ORANGE, BLUE])
    ax.set_xlabel("개수")
    ax.xaxis.get_major_locator().set_params(integer=True)
    note = f"test 질문 {a['questions']}개, 모델이 만든 문장 {a['claims']}개, 정답 사실 {a['facts']}개. 합성 문서, 검증 규칙은 수정 전"
    finish(fig, "evaluation/11-validation-effect.png", "근거 검증 전후의 오류 수", note)


def p12() -> None:
    d = answers("test-comparison-abstention.json")
    ks = [k for k in CONDS if k in d]
    n = d[ks[0]]["unanswerable"]
    fig, ax = plt.subplots(figsize=(8, 4))
    grouped(
        ax,
        [CONDS[k] for k in ks],
        {"답하지 않음(맞음)": [n - d[k]["answeredUnanswerable"] for k in ks]},
        "{:.0f}",
        [BLUE],
    )
    ax.set_xlim(0, n * 1.2)
    ax.xaxis.get_major_locator().set_params(integer=True)
    ax.set_xlabel(f"답이 없는 질문 {n}개 중 답하지 않은 수")
    note = f"합성 문서, 답이 없는 test 질문 {n}개뿐이라 조건 간 차이는 참고용"
    finish(fig, "evaluation/12-abstention.png", "문서에 답이 없을 때 답하지 않은 질문 수", note)


def p13() -> None:
    d = load(BENCH / "processing.json")
    llm = load(BENCH / "llm.json")
    names = {
        "embedding:multilingual-e5-small": "E5-small(채택)",
        "embedding:multilingual-e5-base": "E5-base",
        "embedding:bge-m3": "BGE-M3",
        "reranker:mmarco-mminilmv2-l12": "mMiniLM 재정렬(채택)",
        "reranker:bge-reranker-v2-m3": "BGE 재정렬",
    }
    vals = [d[k]["peakMiB"] / 1024 for k in names] + [llm["containerPeakGiB"]]
    used = [BLUE if "채택" in v else GREY for v in names.values()] + [BLUE]
    fig, ax = plt.subplots(figsize=(8.4, 4.4))
    hbars(ax, [*names.values(), "Qwen3 4B(채택)"], vals, "{:.2f}", used)
    ax.set_xlabel("최대 메모리 (GiB)")
    note = f"{PC_NOTE}. 임베딩·재정렬: 모델별 새 프로세스 최대 RSS, LLM: 컨테이너 최대 사용량"
    finish(fig, "benchmarks/13-memory.png", "모델별 최대 메모리", note)


def p14() -> None:
    d = load(BENCH / "api.json")
    s = d["search"]["HYBRID_RRF_RERANK"]
    st = s["stageP50Ms"]
    fig, axes = plt.subplots(1, 2, figsize=(11, 4.2))
    parts = {"질문 임베딩": st["queryEmbeddingMs"], "DB 검색": st["databaseMs"], "재정렬": st["rerankMs"]}
    hbars(axes[0], [*parts, "API 전체"], [*parts.values(), s["apiMs"]["p50"]], "{:.0f}", [GREY, GREY, GREY, BLUE])
    axes[0].set_xlabel("p50 (ms)")
    axes[0].set_title(f"검색({s['apiMs']['n']}회)", loc="left", fontsize=10.5)
    rows = [r for r in d["answersSequential"] if r["stages"].get("generationMs")]
    labels = [f"질문 {i + 1}" for i in range(len(rows))]
    gen = [r["stages"]["generationMs"] / 1000 for r in rows]
    rest = [r["apiMs"] / 1000 - g for r, g in zip(rows, gen, strict=True)]
    ax = axes[1]
    ax.barh(labels, gen, height=0.55, color=ORANGE, label="LLM 생성", edgecolor="white", linewidth=1.5)
    ax.barh(labels, rest, left=gen, height=0.55, color=BLUE, label="나머지 전부", edgecolor="white", linewidth=1.5)
    hi = max(r["apiMs"] for r in rows) / 1000 * 1.2
    for i, r in enumerate(rows):
        ax.text(r["apiMs"] / 1000 + hi * 0.01, i, f"{r['apiMs'] / 1000:.1f}", va="center")
    ax.invert_yaxis()
    ax.set_xlim(0, hi)
    ax.set_xlabel("요청부터 답변 저장까지 (초)")
    ax.legend(frameon=False, loc="lower right", bbox_to_anchor=(1, 1.0), ncols=2)
    ax.spines["left"].set_visible(False)
    ax.tick_params(length=0)
    finish(
        fig,
        "benchmarks/14-end-to-end.png",
        "검색은 1초 안쪽, 답변은 대부분 LLM 생성 시간",
        f"{PC_NOTE}, 사용자 1명, 합성 문서",
    )


def p15() -> None:
    s = load(BENCH / "concurrency.json")["scenarios"]
    fast = [
        ("문서 임베딩 + STT", "embed", "stt+embed", "embed"),
        ("검색 + 자세 분석", "search", "posture+search", "search"),
        ("자세 분석 + 검색", "posture", "posture+search", "posture"),
        ("검색 + 운동 분류", "search", "classifier+search", "search"),
        ("운동 분류 + 검색", "classifier", "classifier+search", "classifier"),
        ("검색 + 답변 생성", "search", "answer+search", "search"),
    ]
    slow = [
        ("STT + 문서 임베딩", "stt", "stt+embed", "stt"),
        ("답변 + 검색", "answer", "answer+search", "answer"),
        ("일지 + 답변", "soap", "soap+answer", "soap"),
        ("답변 + 일지", "answer", "soap+answer", "answer"),
    ]
    fig, axes = plt.subplots(1, 2, figsize=(12.5, 5.2), width_ratios=[1.15, 1])
    for ax, rows, key, unit, fmt in (
        (axes[0], fast, "p95Ms", "p95 (ms)", "{:.0f}"),
        (axes[1], slow, "seconds", "완료 시간 (초)", "{:.1f}"),
    ):
        series: dict[str, list[float | None]] = {
            "혼자": [s[a][r][key] for _, a, _, r in rows],
            "동시": [s[b][r][key] for _, _, b, r in rows],
        }
        grouped(ax, [r[0] for r in rows], series, fmt, [GREY, BLUE])
        ax.set_xlabel(unit)
    note = f"{PC_NOTE}. 앞에 적은 작업의 시간, 시나리오마다 1회. STT는 whisper-tiny, 자세는 합성 좌표"
    finish(fig, "benchmarks/15-concurrency.png", "다른 AI와 함께 돌릴 때 걸리는 시간", note)


PLOTS = [p01, p02, p03, p04, p05, p06, p07, p08, p09, p10, p11, p12, p13, p14, p15]


def main() -> None:
    a = argparse.ArgumentParser()
    a.add_argument("--only", default="")
    want = {int(x) for x in a.parse_args().only.split(",") if x}
    for i, f in enumerate(PLOTS, 1):
        if want and i not in want:
            continue
        try:
            f()
        except FileNotFoundError as e:
            print(f"{i}: 결과 파일 없음, 건너뜀 ({Path(e.filename).name})")


if __name__ == "__main__":
    main()
