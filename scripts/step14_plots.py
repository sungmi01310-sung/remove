"""STEP 14 포트폴리오 그래프 — 실제 평가 결과 JSON만 입력으로 쓴다(값을 만들어 넣지 않음).

입력: docs/assets/step14/evaluation/summary.json(apps/ai-server/scripts/stt_evaluate.py 실행 결과, 생성 음성 TTS)
      docs/assets/step14/evaluation/resource/*.json(있으면 — 동시 처리 시나리오 측정)
출력: docs/assets/step14/charts/*.png
실행: python scripts/step14_plots.py
"""

from __future__ import annotations

import json
import logging
from pathlib import Path

import matplotlib
import matplotlib.ticker

matplotlib.use("Agg")
logging.getLogger("matplotlib.font_manager").setLevel(logging.ERROR)
import matplotlib.pyplot as plt  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "docs" / "assets" / "step14"
OUT = ASSETS / "charts"
MODELS = ["whisper-tiny", "whisper-base", "whisper-small"]
CONFIGS = ["default", "prompt"]
CONFIG_LABEL = {"default": "기본(용어 Prompt 없음)", "prompt": "재활 용어 Prompt"}
SERIES = ["#1664E8", "#C0397E", "#8A6D00"]
INK = "#1f2a37"
INK2 = "#5B6B80"
TAG = "생성 음성(TTS 1명) · 실제 사람·환자 음성 아님 · CPU int8"
plt.rcParams.update(
    {
        "font.family": ["Malgun Gothic", "NanumGothic", "Noto Sans CJK KR", "DejaVu Sans"],
        "axes.unicode_minus": False,
        "axes.edgecolor": "#cccccc",
        "axes.labelcolor": INK2,
        "xtick.color": INK2,
        "ytick.color": INK2,
        "axes.grid": True,
        "axes.axisbelow": True,
        "grid.color": "#eeeeee",
        "axes.spines.top": False,
        "axes.spines.right": False,
        "font.size": 10,
    }
)


def title(ax, text: str, tag: str = TAG) -> None:
    ax.set_title(f"{text}\n{tag}", loc="left", color=INK, fontsize=10.5)


def label_bars(ax, bars, fmt: str) -> None:
    for b in bars:
        h = b.get_height()
        ax.annotate(
            fmt.format(h), (b.get_x() + b.get_width() / 2, h), ha="center", va="bottom", fontsize=8.5, color=INK
        )


def runs() -> dict[tuple[str, str], dict]:
    data = json.loads((ASSETS / "evaluation" / "summary.json").read_text(encoding="utf-8"))
    return {(r["modelId"], r["config"]): r for r in data["runs"]}


def short(m: str) -> str:
    return m.replace("whisper-", "")


def accuracy_chart(rs: dict) -> None:
    fig, axes = plt.subplots(1, 2, figsize=(10.5, 4.2))
    x = range(len(MODELS))
    w = 0.36
    for ax, metric, name in ((axes[0], "cerNormalized", "CER(정규화)"), (axes[1], "wer", "WER")):
        for i, c in enumerate(CONFIGS):
            vals = [rs[(m, c)]["accuracy"]["bySplit"]["test"][metric]["microRate"] for m in MODELS]
            bars = ax.bar([p + (i - 0.5) * w for p in x], vals, w - 0.03, color=SERIES[i], label=CONFIG_LABEL[c])
            label_bars(ax, bars, "{:.3f}")
        ax.set_xticks(list(x), [short(m) for m in MODELS])
        ax.set_ylabel(f"test {name} (낮을수록 좋음)")
        title(ax, f"모델별 test {name} — test 28문장(원본 생성 음성, 합성 변형 제외)")
    axes[0].legend(frameon=False, fontsize=9, loc="upper right")
    fig.tight_layout()
    fig.savefig(OUT / "step14-cer-wer-by-model.png", dpi=150)
    plt.close(fig)


def critical_chart(rs: dict) -> None:
    keys = [
        ("lateralityErrors", "lateralityExpected", "좌우"),
        ("negationErrors", "negationExpected", "부정"),
        ("numberErrors", "numbersExpected", "숫자"),
    ]
    fig, ax = plt.subplots(figsize=(9.5, 4.2))
    w = 0.26
    for i, m in enumerate(MODELS):
        ct = rs[(m, "default")]["criticalTest"]
        vals = [ct[e] for e, _, _ in keys]
        bars = ax.bar([p + (i - 1) * w for p in range(len(keys))], vals, w - 0.03, color=SERIES[i], label=short(m))
        label_bars(ax, bars, "{:.0f}")
    ct0 = rs[(MODELS[0], "default")]["criticalTest"]
    ax.set_xticks(range(len(keys)), [f"{n}(기대 {ct0[t]}개)" for _, t, n in keys])
    ax.set_ylabel("오류 수 (낮을수록 좋음)")
    ax.yaxis.set_major_locator(matplotlib.ticker.MaxNLocator(integer=True))
    ax.legend(frameon=False, fontsize=9)
    title(ax, "중요 표현 오류 — test, 기본 설정")
    fig.tight_layout()
    fig.savefig(OUT / "step14-critical-errors.png", dpi=150)
    plt.close(fig)


def performance_chart(rs: dict) -> None:
    fig, axes = plt.subplots(1, 3, figsize=(12, 4))
    x = range(len(MODELS))
    specs = (
        (lambda r: r["performance"]["overallRtf"], "전체 RTF(처리 시간/음성 길이)", "{:.3f}"),
        (lambda r: r["performance"]["modelLoadMs"] / 1000, "모델 적재 시간(초)", "{:.2f}"),
        (lambda r: r["peakRssMb"], "최대 RSS(MB, Worker 프로세스)", "{:.0f}"),
    )
    for ax, (fn, name, fmt) in zip(axes, specs, strict=True):
        vals = [fn(rs[(m, "default")]) for m in MODELS]
        bars = ax.bar(list(x), vals, 0.55, color=SERIES[0])
        label_bars(ax, bars, fmt)
        ax.set_xticks(list(x), [short(m) for m in MODELS])
        title(ax, name, "CPU int8 · cpu_threads 2 · 기본 설정")
    fig.tight_layout()
    fig.savefig(OUT / "step14-performance.png", dpi=150)
    plt.close(fig)


def category_chart(rs: dict) -> None:
    cats = list(rs[(MODELS[0], "default")]["accuracy"]["testByCategory"].keys())
    fig, ax = plt.subplots(figsize=(11, 4.4))
    w = 0.26
    for i, m in enumerate(MODELS):
        tb = rs[(m, "default")]["accuracy"]["testByCategory"]
        vals = [tb[c]["cerNormalized"]["microRate"] for c in cats]
        ax.bar([p + (i - 1) * w for p in range(len(cats))], vals, w - 0.03, color=SERIES[i], label=short(m))
    ax.set_xticks(range(len(cats)), cats, rotation=0, fontsize=8.5)
    ax.set_ylabel("test CER(정규화)")
    ax.legend(frameon=False, fontsize=9)
    title(ax, "범주별 test CER — 기본 설정 (B_NOISE: 10 dB SNR 합성 잡음, 1.0 초과 = 삽입 과다)")
    fig.tight_layout()
    fig.savefig(OUT / "step14-cer-by-category.png", dpi=150)
    plt.close(fig)


def resource_chart() -> None:
    path = ASSETS / "evaluation" / "resource" / "scenarios.json"
    if not path.exists():
        return
    sc = {s["id"]: s for s in json.loads(path.read_text(encoding="utf-8"))["scenarios"]}
    fig, axes = plt.subplots(1, 2, figsize=(11, 4.2))
    # 측정한 시나리오만 그린다(미실행 시나리오를 0으로 그리지 않음)
    a, c = sc["A"]["geometry"], sc["C"]["geometryDuringStt"]
    w = 0.36
    for i, (key, name) in enumerate((("p50Ms", "p50"), ("p95Ms", "p95"))):
        bars = axes[0].bar(
            [p + (i - 0.5) * w for p in range(2)], [a[key], c[key]], w - 0.03, color=SERIES[i], label=name
        )
        label_bars(axes[0], bars, "{:.1f}")
    axes[0].set_xticks(range(2), [f"A 단독\n({a['calls']}회)", f"C STT 동시 구간\n({c['calls']}회)"])
    axes[0].set_ylabel("보행 분석 1회 처리 시간(ms)")
    axes[0].legend(frameon=False, fontsize=9)
    title(axes[0], "기존 보행 분석 지연 — STT 단독/동시", "엔진 직접 호출(HTTP 없음) · 합성 좌표 300프레임 · CPU")
    ids = ["B", "C", "D"]
    vals = [sc[k]["sttRtf"] for k in ids]
    bars = axes[1].bar(ids, vals, 0.55, color=SERIES[1])
    label_bars(axes[1], bars, "{:.3f}")
    axes[1].set_xticks(range(3), ["B STT 단독", "C 보행 분석과 동시", "D STT 2개 동시(느린 쪽)"])
    axes[1].set_ylabel("STT RTF (낮을수록 빠름)")
    title(axes[1], "STT RTF — whisper-small, 32.2초 생성 음성", "E(실시간 WebSocket + STT)는 미실행")
    fig.tight_layout()
    fig.savefig(OUT / "step14-resource-isolation.png", dpi=150)
    plt.close(fig)


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    rs = runs()
    accuracy_chart(rs)
    critical_chart(rs)
    performance_chart(rs)
    category_chart(rs)
    resource_chart()
    print("charts:", sorted(p.name for p in OUT.glob("*.png")))


if __name__ == "__main__":
    main()
