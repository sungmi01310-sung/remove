"""STEP 12 보행 분석 그림(docs/assets/step12) — 실제 엔진 출력으로 그린다. 데이터는 Synthetic(실제 사람 아님).

  python scripts/gait_plots.py --out ../../docs/assets/step12 --evaluation ../../docs/assets/step12/evaluation/synthetic-evaluation.json

모든 그림 제목에 "SYNTHETIC FIXTURE"를 표시한다. 색: LEFT #257de0, RIGHT #f47230(검증된 categorical 1·2번), 원본·거부는 회색.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.analysis.gait.engine import GaitRequest, analyze_gait  # noqa: E402
from app.analysis.gait.synthetic import SyntheticGaitConfig, generate  # noqa: E402

LEFT, RIGHT, GREY, INK, INK2 = "#257de0", "#f47230", "#9c9c9c", "#191919", "#666666"
COL = {"LEFT": LEFT, "RIGHT": RIGHT}
TAG = "SYNTHETIC FIXTURE — 실제 사람 보행 아님"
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


def _save(fig: Any, path: Path) -> None:
    fig.tight_layout()
    fig.savefig(path, dpi=130)
    plt.close(fig)


def _title(ax: Any, text: str) -> None:
    ax.set_title(f"{text}\n{TAG}", loc="left", color=INK, fontsize=10.5)


def representative() -> dict[str, Any]:
    cfg = SyntheticGaitConfig(seed=20270112, duration_s=8.0, noise_px=2.5, spike_rate=0.004, left_step_fraction=0.53,
                              missing_spans_ms=((4200.0, 4500.0),))  # fmt: skip
    g = generate(cfg)
    req = GaitRequest("0de30000-0000-7000-8000-000000000012", "LEFT_SIDE", "IMAGE_LEFT_TO_RIGHT", "OVERGROUND", False,
                      "SYNTHETIC_TEST", "1.0", "1.0", {"name": "synthetic", "variant": "FULL", "version": "-",
                                                       "checksum": "0" * 64, "sdk_version": "-"})  # fmt: skip
    r = analyze_gait(g.frames, req, input_artifact_hash="0" * 64)
    return {"r": r, "truth": g.truth}


def make_plots(out: Path, evaluation: dict[str, Any] | None) -> list[str]:
    out.mkdir(parents=True, exist_ok=True)
    rep = representative()
    r = rep["r"]
    ts = r["timeSeries"]
    files: list[str] = []
    # 1·2. Foot relative signal: raw vs smoothed + accepted/rejected peaks(IC)
    fig, axes = plt.subplots(2, 1, figsize=(12, 6), sharex=True)
    for ax, side in zip(axes, ("LEFT", "RIGHT"), strict=True):
        p = side.lower()
        for gseg in ts["grids"]:
            t = gseg["startMs"] + np.arange(gseg["length"]) * gseg["intervalMs"]
            raw = np.array([np.nan if v is None else v for v in gseg[f"{p}HeelRaw"]])
            sm = np.array([np.nan if v is None else v for v in gseg[f"{p}HeelSmoothed"]])
            ax.plot(t / 1000, raw, color=GREY, lw=1, label="Raw(재표본화)" if gseg["segmentId"] == 0 else None)
            ax.plot(
                t / 1000,
                sm,
                color=COL[side],
                lw=2,
                label="Smoothed(Savitzky-Golay)" if gseg["segmentId"] == 0 else None,
            )
        acc = [e for e in r["events"] if e["bodySide"] == side and e["eventType"] == "INITIAL_CONTACT_PROXY"]
        a = [e for e in acc if e["accepted"]]
        rj = [e for e in acc if not e["accepted"]]
        ax.scatter([e["timestampMs"] / 1000 for e in a], [e["candidatePeakValue"] for e in a], s=40, color=COL[side],
                   edgecolor="white", linewidth=1.5, zorder=3, label="확정 IC Proxy")  # fmt: skip
        if rj:
            ax.scatter([e["timestampMs"] / 1000 for e in rj], [e["candidatePeakValue"] for e in rj], s=40, marker="x",
                       color=INK2, zorder=3, label="거부 후보")  # fmt: skip
        gt = [e["tMs"] / 1000 for e in rep["truth"] if e["side"] == side and e["eventType"] == "INITIAL_CONTACT"]
        for x in gt:
            ax.axvline(x, color=COL[side], lw=0.8, ls=":", alpha=0.6)
        ax.set_ylabel(f"{side} 뒤꿈치 상대 위치\n(BODY_SCALE_RATIO)")
        ax.legend(loc="upper left", bbox_to_anchor=(1.01, 1.0), fontsize=8, frameon=False)
    axes[-1].set_xlabel("실제 측정 시간 (s) — 점선: 생성기 실제 접지 시각")
    _title(axes[0], "Foot Relative Position · Raw vs Smoothed · Peak Detection (IC Proxy = 뒤꿈치 상대 위치 극대)")
    _save(fig, out / "foot-signal-peaks.png")
    files.append("foot-signal-peaks.png")
    # 3. Event timeline(LEFT/RIGHT 행, Stance/Swing Proxy 구간)
    fig, ax = plt.subplots(figsize=(10, 2.8))
    for row, side in enumerate(("LEFT", "RIGHT")):
        for c in r["strideSummary"]["cycles"]:
            if c["bodySide"] != side:
                continue
            if c["cycleStatus"] == "COMPLETE":
                ax.broken_barh(
                    [(c["startTimeMs"] / 1000, c["stanceProxyMs"] / 1000)],
                    (row - 0.3, 0.6),
                    color=COL[side],
                    alpha=0.85,
                )
                ax.broken_barh([(c["startTimeMs"] / 1000 + c["stanceProxyMs"] / 1000, c["swingProxyMs"] / 1000)], (row - 0.3, 0.6),
                               color=COL[side], alpha=0.3)  # fmt: skip
            elif c["durationMs"] is None:
                ax.broken_barh([(c["startTimeMs"] / 1000, (c["endTimeMs"] - c["startTimeMs"]) / 1000)], (row - 0.3, 0.6),
                               facecolor="none", edgecolor=GREY, hatch="//", lw=0.8)  # fmt: skip
        for e in r["events"]:
            if e["bodySide"] == side and e["accepted"]:
                ax.plot(e["timestampMs"] / 1000, row, marker="v" if e["eventType"] == "INITIAL_CONTACT_PROXY" else "^",
                        color=INK, ms=7, ls="none")  # fmt: skip
    for s in r["walkingSegments"]:
        if s["label"] != "VALID_WALKING_SEGMENT":
            ax.axvspan(s["startMs"] / 1000, s["endMs"] / 1000, color="#f2f2f2", zorder=0)
    ax.set_yticks([0, 1], ["LEFT", "RIGHT"])
    ax.set_xlabel(
        "실제 측정 시간 (s) — ▼ IC Proxy · ▲ FO Proxy · 진한 색 Stance Proxy · 옅은 색 Swing Proxy · 빗금 부분 주기"
    )
    ax.grid(axis="y", visible=False)
    _title(ax, "보행 이벤트 Timeline (추정 이벤트 — 센서 측정 아님)")
    _save(fig, out / "event-timeline.png")
    files.append("event-timeline.png")
    # 4. Step time L/R + Stride durations
    fig, (a1, a2) = plt.subplots(1, 2, figsize=(10, 3.4))
    for side in ("LEFT", "RIGHT"):
        st = [s["durationMs"] for s in r["stepIntervals"] if s["valid"] and s["side"] == side]
        a1.plot(range(1, len(st) + 1), st, marker="o", ms=6, lw=2, color=COL[side], label=f"{side}_STEP_TIME")
        cy = [c["durationMs"] for c in r["strideSummary"]["cycles"] if c["bodySide"] == side and c["strideTimeValid"]]
        a2.plot(range(1, len(cy) + 1), cy, marker="o", ms=6, lw=2, color=COL[side], label=f"{side} Stride")
    a1.set_xlabel("Step 순번")
    a1.set_ylabel("ms")
    a2.set_xlabel("Cycle 순번")
    a2.set_ylabel("ms")
    a1.legend(frameon=False, fontsize=8)
    a2.legend(frameon=False, fontsize=8)
    sym = next(x for x in r["symmetrySummary"] if x["metric"] == "STEP_TIME_MS")
    _title(a1, f"Step Time 좌우 비교 (SI {sym['symmetryIndexPercent']:.1f}% — 산술값, 판정 아님)")
    _title(a2, "Stride Duration (Cycle별)")
    _save(fig, out / "step-stride-time.png")
    files.append("step-stride-time.png")
    # 5. Knee angle waveform(시간) + 정규화 주기(0~100%)
    fig, (a1, a2) = plt.subplots(1, 2, figsize=(11, 3.6))
    t = np.array([np.nan if v is None else v for v in ts["frames"]["timestampMs"]]) / 1000
    for side in ("LEFT", "RIGHT"):
        k = np.array([np.nan if v is None else v for v in ts["frames"][f"{side.lower()}KneeFlexionDeg"]])
        a1.plot(t, k, color=COL[side], lw=1.5, label=side)
        w = r["waveformSummary"]["knee"][side]
        x = np.arange(len(w["median"]))
        med = np.array([np.nan if v is None else v for v in w["median"]])
        q1 = np.array([np.nan if v is None else v for v in w["q1"]])
        q3 = np.array([np.nan if v is None else v for v in w["q3"]])
        a2.fill_between(x, q1, q3, color=COL[side], alpha=0.15, lw=0)
        a2.plot(x, med, color=COL[side], lw=2, label=f"{side} 중앙값 (n={w['cycleCount']} cycles)")
    a1.set_xlabel("실제 측정 시간 (s)")
    a1.set_ylabel("Knee Flexion Proxy (deg, 2D 투영)")
    a2.set_xlabel("보행 주기 (%) — 0% = IC Proxy")
    a2.set_ylabel("deg")
    a1.legend(frameon=False, fontsize=8)
    a2.legend(frameon=False, fontsize=8)
    _title(a1, "Knee Angle Waveform")
    _title(a2, "Normalized Gait Cycle (101점, 띠 = Q1~Q3)")
    _save(fig, out / "knee-waveform.png")
    files.append("knee-waveform.png")
    # 6. Stance/Swing proxy %
    fig, ax = plt.subplots(figsize=(6, 3))
    for i, side in enumerate(("LEFT", "RIGHT")):
        cs = [c for c in r["strideSummary"]["cycles"] if c["bodySide"] == side and c["cycleStatus"] == "COMPLETE"]
        for j, c in enumerate(cs):
            y = i * 5 + j
            ax.barh(y, c["stanceProxyPercent"], color=COL[side], height=0.7)
            ax.barh(y, c["swingProxyPercent"], left=c["stanceProxyPercent"], color=COL[side], alpha=0.35, height=0.7)
            ax.text(
                c["stanceProxyPercent"] / 2,
                y,
                f"{c['stanceProxyPercent']:.0f}%",
                va="center",
                ha="center",
                color="white",
                fontsize=7,
            )
    ax.set_yticks([])
    ax.set_xlabel("주기 대비 % — 진한 색 Stance Proxy · 옅은 색 Swing Proxy (위: LEFT, 아래: RIGHT)")
    _title(ax, "Stance / Swing Proxy (COMPLETE Cycle)")
    _save(fig, out / "stance-swing-proxy.png")
    files.append("stance-swing-proxy.png")
    # 7. Observation quality
    o = r["observationSummary"]
    fig, ax = plt.subplots(figsize=(7, 2.6))
    labels = ["전체 프레임", "Pose 검출", "골반 중심 유효", "LEFT 뒤꿈치 유효", "RIGHT 뒤꿈치 유효"]
    vals = [
        o["totalFrames"],
        o["poseDetectedFrames"],
        o["hipCenterValidFrames"],
        o["heelValidFrames"]["LEFT"],
        o["heelValidFrames"]["RIGHT"],
    ]
    ax.barh(labels[::-1], vals[::-1], color=[RIGHT, LEFT, GREY, GREY, GREY], height=0.6)
    for y, v in enumerate(vals[::-1]):
        ax.text(v, y, f" {v}", va="center", color=INK, fontsize=8)
    ax.set_xlabel(f"프레임 수 — 실제 관측 FPS {o['observedFps']:.1f}, 구간 {o['segmentCount']}개(결측 300 ms 포함)")
    _title(ax, "Observation Quality")
    _save(fig, out / "observation-quality.png")
    files.append("observation-quality.png")
    if evaluation:
        # 8. Method comparison(평가 세트·스트레스 세트)
        fig, axes = plt.subplots(1, 2, figsize=(11, 3.4), sharey=True)
        for ax, key, name in (
            (axes[0], "methodComparison", "평가 세트(40)"),
            (axes[1], "stressMethodComparison", "스트레스 세트(30)"),
        ):
            rows = evaluation[key]
            x = np.arange(len(rows))
            for k, (metric, color) in enumerate((("precision", LEFT), ("recall", RIGHT), ("f1", "#00b894"))):
                vals = [row["events"][metric] for row in rows]
                ax.bar(x + (k - 1) * 0.25, vals, width=0.23, color=color, label=metric.capitalize())
                for xi, v in zip(x, vals, strict=True):
                    ax.text(xi + (k - 1) * 0.25, v + 0.005, f"{v:.2f}", ha="center", fontsize=6.5, color=INK)
            ax.set_xticks(x, [row["method"].split("_", 1)[0] for row in rows])
            ax.set_ylim(0.7, 1.02)
            _title(ax, f"방법 비교 — {name}")
        axes[0].legend(frameon=False, fontsize=8, loc="lower left")
        axes[0].set_ylabel("이벤트 검출 (허용 오차 150 ms)")
        _save(fig, out / "method-comparison.png")
        files.append("method-comparison.png")
    return files


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--evaluation", type=Path)
    a = ap.parse_args()
    ev = json.loads(a.evaluation.read_text(encoding="utf-8")) if a.evaluation else None
    print(make_plots(a.out, ev))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
