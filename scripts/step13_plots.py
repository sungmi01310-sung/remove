"""STEP 13 포트폴리오 그래프 — 실제 측정·재생 결과 JSON만 입력으로 쓴다(값을 만들어 넣지 않음).

입력: docs/assets/step13/replay/frames-*.json(서버 런타임 재생, 합성 동작), docs/assets/step13/load/*.json(부하·메모리 측정)
출력: docs/assets/step13/charts/*.png
실행: python scripts/step13_plots.py
"""

from __future__ import annotations

import json
import logging
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
logging.getLogger("matplotlib.font_manager").setLevel(logging.ERROR)
import matplotlib.pyplot as plt  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "docs" / "assets" / "step13"
OUT = ASSETS / "charts"
SERIES = ["#1664E8", "#C0397E", "#8A6D00"]
CONTEXT = "#9FB0C6"
INK = "#1f2a37"
INK2 = "#5B6B80"
plt.rcParams.update(
    {
        "font.family": ["Malgun Gothic", "NanumGothic", "Noto Sans CJK KR", "DejaVu Sans"],
        "axes.unicode_minus": False,
        "axes.edgecolor": "#cccccc",
        "axes.labelcolor": INK2,
        "xtick.color": INK2,
        "ytick.color": INK2,
        "axes.grid": True,
        "grid.color": "#eeeeee",
        "axes.spines.top": False,
        "axes.spines.right": False,
        "font.size": 10,
    }
)
STATE_LEVEL = {"UNINITIALIZED": 0, "INTERRUPTED": 0, "READY": 1, "MOVING_UP": 2, "TOP_REACHED": 3, "MOVING_DOWN": 2, "COMPLETED": 1}


def title(ax, text: str, tag: str) -> None:
    ax.set_title(f"{text}\n{tag}", loc="left", color=INK, fontsize=10.5)


def frames_plot(name: str, out: str, heading: str, lower: float = 30, upper: float = 90) -> None:
    raw_frames = json.loads((ASSETS / "replay" / name).read_text(encoding="utf-8"))["frames"]
    # 공백(> 300 ms)·구간 변경 지점에서 선을 끊는다(화면에서 누락 구간을 이어 그리지 않음)
    data: list[dict] = []
    gaps: list[tuple[float, float]] = []
    for f in raw_frames:
        if data and (f["t"] - data[-1]["t"] > 300 or f["segmentId"] != data[-1]["segmentId"]):
            gaps.append((data[-1]["t"] / 1000, f["t"] / 1000))
            data.append({**f, "t": data[-1]["t"] + 1, "raw": None, "smoothed": None, "brk": True})
        data.append(f)
    t = [f["t"] / 1000 for f in data]
    nan = float("nan")
    fig, axes = plt.subplots(3, 1, figsize=(9, 7.2), sharex=True, gridspec_kw={"height_ratios": [3, 1.2, 1.2]})
    ax = axes[0]
    ax.plot(t, [nan if f["raw"] is None else f["raw"] for f in data], color=CONTEXT, lw=1.2, label="원본 각도")
    ax.plot(t, [nan if f["smoothed"] is None else f["smoothed"] for f in data], color=SERIES[0], lw=2, label="평활 각도(Causal EMA)")
    for a, b in gaps:
        for axx in axes:
            axx.axvspan(a, b, color="#f3d9e4", alpha=0.6, lw=0)
    if gaps:
        ax.text(gaps[0][0], ax.get_ylim()[1] * 0.95, " 누락 구간(추정 안 함)", color=INK2, fontsize=9, va="top")
    for y in (lower, upper):
        ax.axhline(y, color=INK2, ls="--", lw=0.8)
    ax.set_ylabel("굴곡 Proxy 각도 (°)")
    fig.legend(*ax.get_legend_handles_labels(), loc="lower center", ncol=2, frameon=False, fontsize=9)
    title(ax, heading, "서버 스트리밍 런타임 재생 · 합성 팔꿈치 동작(실제 사람 아님) · 점선 = 데모 설정 범위")
    axes[1].step(t, [nan if f.get("brk") else STATE_LEVEL[f["state"]] for f in data], where="post", color=SERIES[1], lw=1.8)
    axes[1].set_yticks([0, 1, 2, 3], ["확인 중", "준비", "이동", "설정 범위"])
    axes[1].set_ylabel("상태")
    axes[2].step(t, [f["count"] for f in data], where="post", color=SERIES[2], lw=1.8)
    axes[2].set_ylabel("잠정 반복")
    axes[2].set_xlabel("촬영 시각 (초)")
    fig.tight_layout(rect=(0, 0.04, 1, 1))
    fig.savefig(OUT / out, dpi=150)
    plt.close(fig)


def load_plots() -> None:
    files = sorted((ASSETS / "load").glob("load-*.json"))
    if not files:
        return
    fig, (a1, a2) = plt.subplots(1, 2, figsize=(11, 4.2))
    for i, f in enumerate(files):
        r = json.loads(f.read_text(encoding="utf-8"))
        res = r["results"]
        n = [x["clients"] for x in res]
        label = f"{r['store']} · {'CI' if r['environment']['ci'] else '로컬'}"
        c = SERIES[i % 3]
        a1.plot(n, [x["ackRttMs"]["p95"] for x in res], marker="o", color=c, lw=2, label=f"ACK p95 ({label})")
        a1.plot(n, [x["ackRttMs"]["p50"] for x in res], marker="o", color=c, lw=1.2, ls="--", label=f"ACK p50 ({label})")
        a1.plot(n, [x["serverProcessingMs"]["p95"] for x in res], marker="s", color=c, lw=1, ls=":", label=f"서버 처리 p95 ({label})")
        a2.plot(n, [x["framesPerSecondAccepted"] for x in res], marker="o", color=c, lw=2, label=label)
    a1.set_xscale("log")
    a1.set_xticks([1, 5, 10, 25, 50, 100], ["1", "5", "10", "25", "50", "100"])
    a1.set_xlabel("동시 Writer 클라이언트 수(자동화)")
    a1.set_ylabel("ms")
    a1.legend(frameon=False, fontsize=8)
    title(a1, "지연: ACK 왕복·서버 처리", "실측 · 서버·클라이언트 동일 프로세스")
    a2.set_xscale("log")
    a2.set_xticks([1, 5, 10, 25, 50, 100], ["1", "5", "10", "25", "50", "100"])
    a2.set_xlabel("동시 Writer 클라이언트 수(자동화)")
    a2.set_ylabel("수락 프레임 / 초")
    a2.legend(frameon=False, fontsize=8)
    title(a2, "처리량", "클라이언트당 10 fps 가정 · 오류율 1% 초과 또는 p95 > 500 ms면 중단")
    fig.tight_layout()
    fig.savefig(OUT / "load-latency-throughput.png", dpi=150)
    plt.close(fig)


def memory_plot() -> None:
    files = sorted((ASSETS / "load").glob("memory-*.json"))
    if not files:
        return
    fig, ax = plt.subplots(figsize=(7, 3.6))
    for i, f in enumerate(files):
        r = json.loads(f.read_text(encoding="utf-8"))
        ys = [r["heapUsedStartMb"], *r["heapUsedAfterEachRoundMb"]]
        ax.plot(range(len(ys)), ys, marker="o", color=SERIES[i % 3], lw=2, label=f.stem.replace("memory-", ""))
    ax.set_xticks(range(6), ["시작", "1", "2", "3", "4", "5"])
    ax.set_xlabel("라운드(10개 연결 · 스트리밍 · 종료)")
    ax.set_ylabel("Heap Used (MB, GC 후)")
    ax.legend(frameon=False)
    title(ax, "메모리: 반복 연결 후 Heap", "실측 · 각 라운드 후 Writer 런타임·세션 캐시 0개 확인")
    fig.tight_layout()
    fig.savefig(OUT / "memory-rounds.png", dpi=150)
    plt.close(fig)


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    frames_plot("frames-synthetic-5reps.json", "realtime-angle-state-reps.png", "실시간 관절 각도 · 동작 상태 · 잠정 반복(5회 → 5)")
    frames_plot("frames-drop-duplicate.json", "sequence-gap-duplicate.png", "Batch 누락 3개 + 중복 2개: 누락 구간은 끊고 추정하지 않음(5회 → 4)")
    load_plots()
    memory_plot()
    print(sorted(p.name for p in OUT.glob("*.png")))


if __name__ == "__main__":
    main()
