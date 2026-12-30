"""실제 학습·평가 결과로만 그래프를 만든다(가상 수치 없음). 그림에는 데이터 출처를 표시한다."""

from __future__ import annotations

from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402

BLUE, MAGENTA, OLIVE, GRAY = "#1664E8", "#C0397E", "#8A6D00", "#5B6B80"


def _foot(fig, note: str) -> None:  # type: ignore[no-untyped-def]
    fig.text(0.01, 0.005, note, fontsize=7, color=GRAY, ha="left", va="bottom")


def learning_curves(history: list[dict], path: Path, title: str, note: str) -> None:
    ep = [h["epoch"] for h in history]
    fig, ax = plt.subplots(1, 5, figsize=(20, 3.6))
    pairs = [
        ("Loss", "trainLoss", "validationLoss"),
        ("Accuracy", "trainAccuracy", "validationAccuracy"),
        ("Macro F1", "trainMacroF1", "validationMacroF1"),
    ]
    for a, (name, tk, vk) in zip(ax[:3], pairs, strict=True):
        a.plot(ep, [h[tk] for h in history], color=BLUE, lw=2, label="train")
        a.plot(ep, [h[vk] for h in history], color=MAGENTA, lw=2, ls="--", label="validation")
        a.set_title(name)
        a.set_xlabel("epoch")
        a.grid(alpha=0.3)
        a.legend(frameon=False)
    ax[3].plot(ep, [h["learningRate"] for h in history], color=OLIVE, lw=2)
    ax[3].set_title("Learning rate")
    ax[3].set_yscale("log")
    ax[4].bar(ep, [h["elapsedTimeSeconds"] for h in history], color=GRAY)
    ax[4].set_title("Epoch duration (s)")
    for a in ax[3:]:
        a.set_xlabel("epoch")
        a.grid(alpha=0.3)
    fig.suptitle(title)
    _foot(fig, note)
    fig.tight_layout(rect=(0, 0.03, 1, 0.95))
    fig.savefig(path, dpi=110)
    plt.close(fig)


def confusion(cm: list[list[float]], labels: list[str], path: Path, title: str, note: str, normalized: bool) -> None:
    m = np.asarray(cm, dtype=float)
    fig, ax = plt.subplots(figsize=(6.4, 5.4))
    ax.imshow(m, cmap="Blues", vmin=0, vmax=1 if normalized else max(m.max(), 1))
    short = [
        lb.replace("_FLEXION_EXTENSION", "").replace("LATERAL_ARM_RAISE", "LAT_RAISE").replace("OTHER_MOTION", "OTHER")
        for lb in labels
    ]
    ax.set_xticks(range(len(labels)), short, rotation=30, ha="right")
    ax.set_yticks(range(len(labels)), short)
    ax.set_xlabel("predicted")
    ax.set_ylabel("actual")
    for i in range(m.shape[0]):
        for j in range(m.shape[1]):
            ax.text(
                j,
                i,
                f"{m[i, j]:.2f}" if normalized else f"{int(m[i, j])}",
                ha="center",
                va="center",
                color="white" if m[i, j] > (0.5 if normalized else m.max() / 2) else "#12243B",
                fontsize=9,
            )
    ax.set_title(title)
    _foot(fig, note)
    fig.tight_layout(rect=(0, 0.03, 1, 1))
    fig.savefig(path, dpi=110)
    plt.close(fig)


def bars(values: dict[str, float | None], path: Path, title: str, ylabel: str, note: str) -> None:
    names = list(values)
    vals = [values[k] if values[k] is not None else 0.0 for k in names]
    fig, ax = plt.subplots(figsize=(max(6, len(names) * 1.2), 3.8))
    b = ax.bar(names, vals, color=BLUE)
    for rect, k in zip(b, names, strict=True):
        ax.text(
            rect.get_x() + rect.get_width() / 2,
            rect.get_height(),
            "n/a" if values[k] is None else f"{values[k]:.3f}",
            ha="center",
            va="bottom",
            fontsize=8,
        )
    ax.set_ylabel(ylabel)
    ax.set_title(title)
    ax.tick_params(axis="x", rotation=20)
    ax.grid(axis="y", alpha=0.3)
    _foot(fig, note)
    fig.tight_layout(rect=(0, 0.04, 1, 1))
    fig.savefig(path, dpi=110)
    plt.close(fig)


def reliability(diagram_before: list[dict], diagram_after: list[dict], path: Path, note: str) -> None:
    fig, ax = plt.subplots(figsize=(5, 4.4))
    ax.plot([0, 1], [0, 1], color=GRAY, ls=":", lw=1)
    for d, c, lb in ((diagram_before, MAGENTA, "before"), (diagram_after, BLUE, "after temperature")):
        if d:
            ax.plot([x["meanScore"] for x in d], [x["accuracy"] for x in d], marker="o", color=c, label=lb)
    ax.set_xlabel("mean top-1 score")
    ax.set_ylabel("accuracy")
    ax.set_title("Reliability diagram (test)")
    ax.legend(frameon=False)
    _foot(fig, note)
    fig.tight_layout(rect=(0, 0.04, 1, 1))
    fig.savefig(path, dpi=110)
    plt.close(fig)


def coverage(curve: list[dict], path: Path, note: str) -> None:
    fig, ax = plt.subplots(figsize=(5.4, 4))
    th = [c["threshold"] for c in curve]
    ax.plot(th, [c["coverage"] for c in curve], color=BLUE, lw=2, label="coverage")
    ax.plot(
        th,
        [c["acceptedAccuracy"] if c["acceptedAccuracy"] is not None else np.nan for c in curve],
        color=MAGENTA,
        lw=2,
        ls="--",
        label="accepted accuracy",
    )
    ax.set_xlabel("top-1 score threshold")
    ax.set_title("Coverage vs accepted accuracy (test)")
    ax.grid(alpha=0.3)
    ax.legend(frameon=False)
    _foot(fig, note)
    fig.tight_layout(rect=(0, 0.04, 1, 1))
    fig.savefig(path, dpi=110)
    plt.close(fig)
