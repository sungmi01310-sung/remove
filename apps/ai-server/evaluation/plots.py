"""docs/assets/step20 그래프. 모든 점은 결과 파일에서 읽는다.

  python -m evaluation.plots

그래프 아래에 데이터셋, 표본 수, 모델, 환경, 합성/실제 구분을 적고, 같은 이름의 CSV에 그린 값을 남긴다.
결과가 아직 없는 그래프는 건너뛰고 이름을 출력한다.
"""

from __future__ import annotations

import csv
from collections.abc import Callable

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np

from evaluation.common.env import AI_ROOT
from evaluation.common.result import RESULTS, load_results

OUT = AI_ROOT.parents[1] / "docs" / "assets" / "step20"
BLUE, ORANGE, AQUA = "#257de0", "#f47230", "#00b894"
INK, INK2, GRID, MUTED = "#191919", "#666666", "#e6e6e6", "#b9bec5"
DATA = {
    "SYNTHETIC": "합성 데이터",
    "PUBLIC_LICENSED": "공개 데이터(실제 사람 음성)",
    "MANUAL_FIXTURE": "공식 예제 사진",
    None: "입력 내용과 무관",
}
plt.rcParams.update(
    {
        "font.family": ["Malgun Gothic", "sans-serif"],
        "axes.unicode_minus": False,
        "font.size": 10,
        "text.color": INK,
        "axes.labelcolor": INK2,
        "xtick.color": INK2,
        "ytick.color": INK2,
        "axes.edgecolor": MUTED,
        "axes.spines.top": False,
        "axes.spines.right": False,
        "axes.axisbelow": True,
    }
)
LATEST: dict[str, dict] = {}
CLS = "classification/test-"
SEL = "dscnn-COORDS_ANGLES_VELOCITY-s42"


def get(name: str) -> dict:
    return LATEST[name]


def finish(fig, folder: str, name: str, title: str, runs: list[dict], header: list[str], rows: list[list]) -> None:
    r = runs[0]
    ds = r["dataset"] or {}
    n = sorted({x["sampleCount"] for x in runs})
    hw = r["hardware"]
    note = (
        f"데이터: {ds.get('datasetId') or '무작위 입력'} {ds.get('split') or ''} · {DATA.get(ds.get('dataType'), ds.get('dataType'))}"
        f" · n={n[0] if len(n) == 1 else f'{n[0]}~{n[-1]}'} · 모델: {r['modelVersion'] or '해당 없음'}\n"
        f"환경: {hw['cpu']}, RAM {hw['ramGiB']}GiB, GPU 없음 · 측정 {r['startedAt'][:10]}\n결과: {r['runId']}"
    )
    fig.suptitle(title, x=0.02, ha="left", fontsize=13, fontweight="bold")
    fig.text(0.02, 0.015, note, fontsize=7.5, color=INK2, ha="left", va="bottom")
    fig.tight_layout(rect=(0, 0.11, 1, 0.965))
    d = OUT / folder
    d.mkdir(parents=True, exist_ok=True)
    fig.savefig(d / f"{name}.png", dpi=150)
    plt.close(fig)
    with (d / f"{name}.csv").open("w", newline="", encoding="utf-8") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow([*header, "runIds=" + " ".join(x["runId"] for x in runs)])
        w.writerows(rows)


def hbars(ax, labels, values, colors, fmt="{:.3f}", ci=None, xmax=None) -> None:
    y = range(len(labels))[::-1]
    ax.barh(list(y), values, height=0.55, color=colors)
    for i, (yy, v) in enumerate(zip(y, values, strict=True)):
        end = v
        if ci and ci[i]:
            lo, hi = ci[i]
            ax.plot([lo, hi], [yy, yy], color=INK, lw=1.2)
            end = max(v, hi)
        ax.annotate(fmt.format(v), (end, yy), xytext=(5, 0), textcoords="offset points", va="center", color=INK)
    ax.set_yticks(list(y), labels, color=INK)
    ax.tick_params(length=0)
    ax.grid(axis="x", color=GRID)
    ax.spines["left"].set_visible(False)
    ax.set_xlim(0, xmax or max(values) * 1.18)


def lines(ax, x, series, labels_at_end=True) -> None:
    for (name, ys), c in zip(series, (BLUE, ORANGE, AQUA), strict=False):
        ax.plot(x, ys, color=c, lw=2, marker="o", ms=6, mec="white", mew=1.2, label=name)
        if labels_at_end:
            ax.annotate(name, (x[-1], ys[-1]), xytext=(8, 0), textcoords="offset points", va="center", color=INK)
    ax.grid(axis="y", color=GRID)
    ax.tick_params(length=0)
    ax.legend(frameon=False, loc="best", fontsize=9)


def gait() -> None:
    r, s = get("gait/events-fresh"), get("gait/events-fresh_stress")
    tol = [25, 50, 75, 100, 150]
    fig, axes = plt.subplots(1, 2, figsize=(10, 4.6), sharey=True)
    rows = []
    for ax, run, t in ((axes[0], r, "새 합성 보행"), (axes[1], s, "잡음·누락을 더한 합성 보행")):
        ser = []
        for name, k in (("지금 서비스", "D_FULL"), ("고정 보정(서비스 미적용)", "D_FULL_OFFSET_FROM_DEV")):
            ys = [run["metrics"][k][f"tol{x}"]["events"]["f1"] for x in tol]
            ser.append((name, ys))
            rows += [[t, name, x, y] for x, y in zip(tol, ys, strict=True)]
        lines(ax, tol, ser, labels_at_end=False)
        ax.set_title(t, loc="left", fontsize=10.5)
        ax.set_xticks(tol)
        ax.set_ylim(0, 1.03)
        ax.set_xlabel("허용 오차(ms)")
    axes[0].set_ylabel("발 접지·이지 검출 F1")
    finish(fig, "evaluation", "gait-event-f1", "보행 사건 검출: 허용 오차가 75ms보다 작으면 시각이 어긋난다", [r, s],
           ["data", "method", "toleranceMs", "f1"], rows)  # fmt: skip


def classifiers() -> None:
    names = [
        ("기준: 항상 한 가지", "dummy"),
        ("이전 모델 v0.1.0", "baseline-v0.1.0"),
        ("LSTM", "lstm-FULL-s42"),
        ("1D CNN", "cnn1d-COORDS_ANGLES_VELOCITY-s42"),
        ("선택: DS-CNN v0.2.0", SEL),
        ("Random Forest", "random-forest"),
    ]
    runs = [get(CLS + k) for _, k in names]
    v = [r["metrics"]["macroF1"] for r in runs]
    ci = [r["metrics"]["macroF1Ci"]["ci95"] for r in runs]
    fig, ax = plt.subplots(figsize=(9, 4.4))
    hbars(ax, [n for n, _ in names], v, [BLUE if k == SEL else MUTED for _, k in names], ci=ci, xmax=1.1)
    ax.set_xlabel("Test Macro F1 (선은 참여자 단위 95% 신뢰구간, seed 42)")
    finish(fig, "evaluation", "classifier-test-f1", "운동 분류: 선택한 모델은 이전보다 낫지만 Random Forest보다 낮다",
           [runs[4], *runs[:4], runs[5]], ["model", "macroF1", "ciLow", "ciHigh"],
           [[n, x, *c] for (n, _), x, c in zip(names, v, ci, strict=True)])  # fmt: skip


def soap() -> None:
    names = [("A 이전 방식", "A"), ("A + 부위만 비우기", "AC"), ("A + 지시 규칙", "AF"), ("B 다시 쓴 지시문 + 규칙", "BF"),
             ("D 화자별 두 번 호출 + 규칙", "DF"), ("E 짧은 형식", "E"), ("E + 지시 규칙(선택)", "EF")]  # fmt: skip
    runs = [get(f"soap/dev-{k}-qwen3-4b-instruct-q4km") for _, k in names]
    v = [r["metrics"]["strict"]["f1"] for r in runs]
    ci = [r["metrics"]["strictF1Ci"]["ci95"] for r in runs]
    fig, ax = plt.subplots(figsize=(9, 4.6))
    hbars(ax, [n for n, _ in names], v, [BLUE if k == "EF" else MUTED for _, k in names], ci=ci, xmax=1.1)
    ax.set_xlabel("DEV strict F1 (선은 상담 단위 95% 신뢰구간)")
    finish(fig, "evaluation", "soap-variants", "치료 일지: LLM이 적을 칸을 줄이고 나머지를 규칙이 채우면 가장 높다", runs[::-1],
           ["variant", "strictF1", "ciLow", "ciHigh"], [[n, x, *c] for (n, _), x, c in zip(names, v, ci, strict=True)])  # fmt: skip


def confusion() -> None:
    r = get(CLS + SEL)
    cm = r["metrics"]["confusionMatrix"]
    ko = {
        "ELBOW_FLEXION_EXTENSION": "팔꿈치 굽힘·폄",
        "KNEE_FLEXION_EXTENSION": "무릎 굽힘·폄",
        "LATERAL_ARM_RAISE": "팔 옆으로 들기",
        "IDLE": "정지",
        "OTHER_MOTION": "그 밖의 동작",
    }
    lab = [ko[x] for x in cm["labels"]]
    cmap = matplotlib.colors.LinearSegmentedColormap.from_list("b", ["#ffffff", "#cfe2fa", BLUE])
    fig, ax = plt.subplots(figsize=(7, 5.6))
    ax.imshow(cm["rowNormalized"], cmap=cmap, vmin=0, vmax=1)
    for i, row in enumerate(cm["rowNormalized"]):
        for j, x in enumerate(row):
            ax.text(j, i, f"{cm['counts'][i][j]}", ha="center", va="center", color="white" if x > 0.6 else INK)
    ax.set_xticks(range(5), lab, rotation=20, ha="right", color=INK)
    ax.set_yticks(range(5), lab, color=INK)
    ax.set_xlabel("모델 예측")
    ax.set_ylabel("정답")
    ax.tick_params(length=0)
    for s in ax.spines.values():
        s.set_visible(False)
    finish(fig, "evaluation", "classifier-confusion", "선택한 모델의 혼동: 가장 많은 오류는 무릎 운동과 정지 사이", [r],
           ["actual", *cm["labels"]], [[a, *row] for a, row in zip(cm["labels"], cm["counts"], strict=True)])  # fmt: skip


def runtimes() -> None:
    r = get("performance/classifier-runtime")
    ks = [("PyTorch", "PYTORCH_FP32"), ("ONNX FP32", "ORT_FP32"), ("ONNX INT8 정적", "ORT_INT8_STATIC"),
          ("ONNX INT8 동적", "ORT_INT8_DYNAMIC")]  # fmt: skip
    m = r["metrics"]
    cols = [
        ("1건 추론 p95(ms)", lambda x: x["batch1"]["p95Ms"], "{:.3f}"),
        ("적재(ms, 중앙값)", lambda x: x["importAndLoadMs"]["medianMs"], "{:,.0f}"),
        ("추가 메모리(MiB)", lambda x: x["rssIncreaseMiB"], "{:.0f}"),
    ]
    fig, axes = plt.subplots(1, 3, figsize=(11, 3.9))
    for i, (ax, (t, f, fmt)) in enumerate(zip(axes, cols, strict=True)):
        v = [f(m[k]) for _, k in ks]
        hbars(ax, [n for n, _ in ks], v, [MUTED, BLUE, MUTED, MUTED], fmt, xmax=max(v) * 1.35)
        ax.set_title(t, loc="left", fontsize=10.5)
        if i:
            ax.set_yticklabels([])
    finish(fig, "benchmarks", "classifier-runtime", "분류 모델 실행기: ONNX FP32가 가장 빠르고 INT8은 이득이 없다", [r],
           ["runtime", "batch1P95Ms", "loadMedianMs", "rssIncreaseMiB"],
           [[n, *(f(m[k]) for _, f, _ in cols)] for n, k in ks])  # fmt: skip


def whisper() -> None:
    ms = ["tiny", "base", "small"]
    runs = [get(f"speech/fleurs-test-whisper-{m}-default") for m in ms]
    v = [r["metrics"]["cerNoSpace"]["microRate"] for r in runs]
    ci = [r["metrics"]["cerNoSpaceCi"]["ci95"] for r in runs]
    fig, ax = plt.subplots(figsize=(8, 3.6))
    hbars(ax, [f"Whisper {m}" for m in ms], v, [MUTED, MUTED, BLUE], ci=ci)
    ax.set_xlabel("글자 오류율 CER(띄어쓰기 제외, 낮을수록 좋음, 선은 95% 신뢰구간)")
    finish(fig, "evaluation", "whisper-cer", f"한국어 낭독 음성: 서비스가 쓰는 small의 글자 오류율 {v[2]:.1%}", runs[::-1],
           ["model", "cer", "ciLow", "ciHigh"], [[m, x, *c] for m, x, c in zip(ms, v, ci, strict=True)])  # fmt: skip


def repetition() -> None:
    r = get("motion/repetition-smoothing-test")
    ks = [("평활 없음", "NONE"), ("Median", "MEDIAN"), ("EMA", "EMA"), ("Savitzky-Golay(서비스)", "SAVITZKY_GOLAY"),
          ("One Euro", "ONE_EURO")]  # fmt: skip
    v = [r["metrics"][k]["f1"] for _, k in ks]
    ci = [r["metrics"][k]["f1Ci"]["ci95"] for _, k in ks]
    fig, ax = plt.subplots(figsize=(8, 4))
    hbars(ax, [n for n, _ in ks], v, [BLUE if k == "SAVITZKY_GOLAY" else MUTED for _, k in ks], ci=ci, xmax=1.12)
    ax.set_xlabel("반복 검출 F1(선은 녹화 단위 95% 신뢰구간)")
    finish(fig, "evaluation", "repetition-f1", "반복 횟수: 평활을 쓰면 오르고, 방법 사이 차이는 작다", [r],
           ["method", "f1", "ciLow", "ciHigh"], [[n, x, *c] for (n, _), x, c in zip(ks, v, ci, strict=True)])  # fmt: skip


def rag() -> None:
    ks = [("낱말 검색", "lexical-only"), ("벡터 검색", "dense-only"), ("둘을 합침", "hybrid-rrf"),
          ("합친 뒤 재순위(서비스)", "hybrid-rrf-rerank")]  # fmt: skip
    runs = [get(f"rag/retrieval-test-{k}") for _, k in ks]
    v = [r["metrics"]["recall@1"] for r in runs]
    fig, ax = plt.subplots(figsize=(8, 3.8))
    hbars(ax, [n for n, _ in ks], v, [MUTED, MUTED, MUTED, BLUE], xmax=1.1)
    ax.set_xlabel("Recall@1")
    finish(fig, "evaluation", "rag-recall", "문서 검색: 첫 결과에 정답 근거가 있는 비율", runs[::-1],
           ["method", "recall@1", "recall@3", "mrr"],
           [[n, r["metrics"]["recall@1"], r["metrics"]["recall@3"], r["metrics"]["mrr"]]
            for (n, _), r in zip(ks, runs, strict=True)])  # fmt: skip


def agent() -> None:
    ks = [("A 단일 LLM", "a-step17_recorded"), ("B 도구 쓰는 LLM", "b-step17_recorded"),
          ("C 고정 절차", "c-current_code"), ("D 다중 에이전트", "d-step17_recorded")]  # fmt: skip
    runs = [get(f"agent/structure-{k}-test") for _, k in ks]
    v = [r["metrics"]["taskSuccess"] for r in runs]
    fig, ax = plt.subplots(figsize=(8, 3.8))
    hbars(ax, [n for n, _ in ks], v, [MUTED, MUTED, BLUE, MUTED], xmax=1.1)
    ax.set_xlabel("작업 성공률(A·B·D는 STEP 17에 저장한 출력을 다시 채점, C는 지금 코드로 실행)")
    finish(fig, "evaluation", "agent-success", "코파일럿 구조별 작업 성공률", [runs[2], runs[0], runs[1], runs[3]],
           ["structure", "taskSuccess"], [[n, x] for (n, _), x in zip(ks, v, strict=True)])  # fmt: skip


def websocket() -> None:
    lv = [1, 10, 25, 50, 100]
    runs = [get(f"websocket/levels-{n}") for n in lv]
    ser = [(t, [r["latency"]["ackRtt"][k] for r in runs]) for t, k in (("p50", "p50Ms"), ("p95", "p95Ms"))]
    fig, ax = plt.subplots(figsize=(8, 4.4))
    lines(ax, lv, ser)
    ax.set_xticks(lv)
    ax.set_xlim(-3, 109)
    ax.set_ylim(0)
    ax.set_xlabel("동시 연결 수(연결마다 초당 2회 전송)")
    ax.set_ylabel("응답 시간(ms)")
    finish(fig, "benchmarks", "websocket-levels", f"실시간 분석: 연결 {lv[-1]}개에서 p95 {ser[1][1][-1]:.0f}ms, 오류율 {runs[-1]['metrics']['errorRate']:.0%}", runs[::-1],
           ["connections", "p50Ms", "p95Ms", "errorRate"],
           [[n, *(s[1][i] for s in ser), runs[i]["metrics"]["errorRate"]] for i, n in enumerate(lv)])  # fmt: skip


def rest() -> None:
    eps = [("상태 확인", "health"), ("내 정보", "me"), ("환자 목록", "patients"), ("치료사 통계", "therapist-overview"),
           ("환자 통계", "patient-overview"), ("환자 기록 흐름", "timeline"), ("리포트 목록", "reports")]  # fmt: skip
    every = load_results(RESULTS)
    pairs = []
    for _, k in eps:  # 첫 실행 = 고치기 전, 마지막 실행 = 세션 조회를 한 번으로 줄인 뒤
        rs = [r for r in every if r["engine"] == "rest" and r["name"] == f"{k}-c50" and r["status"] == "COMPLETED"]
        pairs.append((rs[0], rs[-1]))
    y = np.arange(len(eps))[::-1]
    fig, ax = plt.subplots(figsize=(9, 5))
    for i, (t, c) in enumerate((("고치기 전(SQL 6번)", MUTED), ("고친 뒤(SQL 1번)", BLUE))):
        v = [p[i]["metrics"]["requestsPerSecond"] for p in pairs]
        bars = ax.barh(y + (0.19 if i == 0 else -0.19), v, height=0.34, color=c, label=t)
        ax.bar_label(bars, [f"{x:.0f}" for x in v], padding=3, fontsize=9)
    ax.set_yticks(y, [n for n, _ in eps])
    ax.tick_params(length=0)
    ax.set_xlabel("초당 처리 수(동시 요청 50개)")
    ax.legend(frameon=False, loc="lower right")
    finish(fig, "benchmarks", "rest-c50", "REST: 로그인 확인을 SQL 한 번으로 줄인 효과", [p[1] for p in pairs],
           ["endpoint", "beforeRps", "afterRps", "beforeP95Ms", "afterP95Ms"],
           [[k, *(r["metrics"]["requestsPerSecond"] for r in p), *(r["latency"]["response"]["p95Ms"] for r in p)]
            for (_, k), p in zip(eps, pairs, strict=True)])  # fmt: skip


def pgvector() -> None:
    r = get("performance/pgvector")
    m = r["metrics"]
    rows = [(n, sc, m[f"vectors{n}"][sc]) for n in (10000, 50000) for sc in ("broadScope", "narrowScope")]
    names = [f"{n:,}개 · {'전체 범위' if sc == 'broadScope' else '한 기관(2%)'}" for n, sc, _ in rows]
    y = np.arange(len(rows))[::-1]
    fig, ax = plt.subplots(figsize=(9, 3.8))
    for i, (t, k, c) in enumerate((("정확한 검색(사용 중)", "exact", BLUE), ("HNSW", "hnsw", ORANGE))):
        v = [q[k]["p95Ms"] for *_, q in rows]
        label = [
            f"{x:.1f}" + (f" · 재현율 {q['hnsw']['recallAt20']:.2f}" if i else "")
            for x, (*_, q) in zip(v, rows, strict=True)
        ]
        ax.bar_label(
            ax.barh(y + (0.19 if i == 0 else -0.19), v, height=0.34, color=c, label=t), label, padding=3, fontsize=9
        )
    ax.set_yticks(y, names)
    ax.tick_params(length=0)
    ax.set_xlim(0, 88)
    ax.set_xlabel("검색 시간 p95(ms)")
    ax.legend(frameon=False, loc="upper right")
    finish(fig, "benchmarks", "pgvector", "벡터 검색: HNSW는 한 기관만 볼 때 더 느리고 결과를 놓친다", [r],
           ["vectors", "scope", "exactP95Ms", "hnswP95Ms", "hnswRecallAt20"],
           [[n, sc, q["exact"]["p95Ms"], q["hnsw"]["p95Ms"], q["hnsw"]["recallAt20"]] for n, sc, q in rows])  # fmt: skip


def llm() -> None:
    r = get("llm/cost-qwen3-4b-instruct-q4km")
    ks = [("8192와 4096을 번갈아", "switch8192and4096"), ("8192로 통일(적용)", "same8192")]
    v = [r["metrics"][k]["wallMsAfterFirst"]["meanMs"] / 1000 for _, k in ks]
    fig, ax = plt.subplots(figsize=(8, 3))
    hbars(ax, [n for n, _ in ks], v, [MUTED, BLUE], "{:.1f}초")
    ax.set_xlabel("짧은 요청 1건의 전체 시간 평균(초, 첫 요청 제외 n=5)")
    finish(fig, "benchmarks", "llm-context-switch", "로컬 LLM: 문맥 길이를 통일하면 다시 올리는 시간이 사라진다", [r],
           ["setting", "meanSeconds"], [[n, x] for (n, _), x in zip(ks, v, strict=True)])  # fmt: skip


def soak() -> None:
    r = get("websocket/soak-25-30min")
    rows = r["metrics"]["perMinute"]
    x = [q["minute"] for q in rows]
    fig, axes = plt.subplots(2, 1, figsize=(9, 5.6), sharex=True)
    axes[0].plot(x, [q["ackP95Ms"] for q in rows], color=BLUE, lw=2)
    axes[0].set_ylabel("응답 p95(ms)")
    for i, c in ((0, BLUE), (1, ORANGE)):
        axes[1].plot(x, [q["rssMb"][i] for q in rows], color=c, lw=2, label=f"서버 {i + 1}")
    axes[1].set_ylabel("메모리 RSS(MB)")
    axes[1].set_xlabel("지난 시간(분)")
    axes[1].legend(frameon=False)
    for ax in axes:
        ax.grid(axis="y", color=GRID)
        ax.set_ylim(0)
        ax.tick_params(length=0)
    finish(fig, "benchmarks", "soak-30min", "30분 연속: 실시간 25개 연결, 서버 2대", [r],
           ["minute", "ackP95Ms", "rss1Mb", "rss2Mb", "errors"],
           [[q["minute"], q["ackP95Ms"], *q["rssMb"], q["errors"]] for q in rows])  # fmt: skip


CHARTS: list[Callable[[], None]] = [gait, classifiers, confusion, repetition, whisper, soap, rag, agent, runtimes, websocket,
                                    rest, pgvector, llm, soak]  # fmt: skip


def main() -> None:
    LATEST.update({f"{r['engine']}/{r['name']}": r for r in load_results(RESULTS) if r["status"] == "COMPLETED"})
    for c in CHARTS:
        try:
            c()
            print("ok", c.__name__)
        except KeyError as e:
            print("skip", c.__name__, "missing", e)


if __name__ == "__main__":
    main()
