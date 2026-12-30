"""Split별 Window 데이터 구축(학습 Label은 Window 메타데이터로만 붙이고 Feature 계산에는 전달하지 않는다).

Transition 정책(사전 고정)
- 운동·기타 동작 Recording: Window가 실제 동작 구간(activeStart~activeEnd)과 75% 이상 겹치면 Recording 라벨,
  25% 초과 75% 미만이면 TRANSITION(학습·평가 제외, 개수만 기록), 25% 이하면 PREPARATION(제외 — 준비 동작을 IDLE로 임의
  재라벨하지 않음)
- IDLE Recording: 모든 Window가 IDLE
- 품질 기준 미달 Window(관측 부족 등)는 제외하고 사유별 개수를 기록
"""

from __future__ import annotations

import warnings
from collections import Counter
from dataclasses import dataclass, field

import numpy as np

from app.ml.exercise_classification.constants import CLASS_INDEX
from app.ml.exercise_classification.features import compute_frame_features
from app.ml.exercise_classification.sequences import WindowBatch, make_windows, to_grid
from training.exercise_classification.data.augmentation import augment_recording
from training.exercise_classification.data.manifest import load_sample
from training.exercise_classification.data.recordings import to_frame_arrays

ACTIVE_MIN_OVERLAP = 0.75
PREP_MAX_OVERLAP = 0.25


@dataclass
class SplitWindows:
    name: str
    blocks: dict[str, np.ndarray] = field(default_factory=dict)
    valid: dict[str, np.ndarray] = field(default_factory=dict)
    labels: np.ndarray = field(default_factory=lambda: np.zeros(0, dtype=np.int64))
    meta: list[dict] = field(default_factory=list)
    excluded: Counter = field(default_factory=Counter)
    recording_ids: set = field(default_factory=set)

    @property
    def count(self) -> int:
        return int(self.labels.size)


def window_label(rec: dict, start: float, end: float) -> str | None:
    if rec["label"] in ("IDLE", "UNKNOWN_EVAL"):
        return rec["label"]
    a, b = rec.get("activeStartMs"), rec.get("activeEndMs")
    if a is None or b is None:
        return rec["label"]
    ov = max(0.0, min(end, b) - max(start, a)) / max(end - start, 1e-9)
    if ov >= ACTIVE_MIN_OVERLAP:
        return rec["label"]
    if ov <= PREP_MAX_OVERLAP:
        return "PREPARATION"
    return "TRANSITION"


def recording_windows(rec: dict, seq: dict) -> WindowBatch:
    return make_windows(to_grid(compute_frame_features(to_frame_arrays(rec)), seq), seq)


def build_split(
    manifest: dict,
    sample_ids: list[str],
    name: str,
    seq: dict,
    aug_cfg: dict | None = None,
    aug_seed: int = 0,
    unknown: bool = False,
) -> SplitWindows:
    if aug_cfg and name != "train":
        raise ValueError("augmentation is only allowed for the train split")
    by_id = {s["sampleId"]: s for s in manifest["samples"]}
    out = SplitWindows(name)
    acc: dict[str, list[np.ndarray]] = {}
    vacc: dict[str, list[np.ndarray]] = {}
    labels: list[int] = []
    rng = np.random.default_rng(aug_seed)
    for sid in sample_ids:
        s = by_id[sid]
        rec = load_sample(manifest, s)
        variants = [rec]
        if aug_cfg and aug_cfg.get("copiesPerRecording", 0) > 0:
            variants += [
                augment_recording(rec, aug_cfg["transforms"], rng, k + 1)
                for k in range(int(aug_cfg["copiesPerRecording"]))
            ]
        out.recording_ids.add(rec["recordingId"])
        for v in variants:
            wb = recording_windows(v, seq)
            for i in range(wb.count):
                if not wb.accepted[i]:
                    out.excluded[str(wb.reject_reason[i])] += 1
                    continue
                lab = window_label(v, wb.start_ms[i], wb.end_ms[i])
                if unknown:
                    lab_idx = -1
                elif lab in CLASS_INDEX:
                    lab_idx = CLASS_INDEX[lab]
                else:
                    out.excluded[str(lab)] += 1
                    continue
                for k, arr in wb.blocks.items():
                    acc.setdefault(k, []).append(arr[i])
                    vacc.setdefault(k, []).append(wb.valid[k][i])
                labels.append(lab_idx)
                out.meta.append(
                    {
                        "sampleId": v["sampleId"],
                        "recordingId": v["recordingId"],
                        "parentSampleId": v["parentSampleId"],
                        "participantId": v["pseudonymousParticipantId"],
                        "captureView": v["captureView"],
                        "posture": v.get("posture"),
                        "subtype": v.get("subtype"),
                        "augmented": v is not rec,
                        "windowStartMs": wb.start_ms[i],
                        "windowEndMs": wb.end_ms[i],
                    }
                )
    out.blocks = {k: np.stack(v) for k, v in acc.items()}
    out.valid = {k: np.stack(v) for k, v in vacc.items()}
    out.labels = np.asarray(labels, dtype=np.int64)
    return out


def as_window_batch(sw: SplitWindows) -> WindowBatch:
    wb = WindowBatch(blocks=sw.blocks, valid=sw.valid)
    wb.start_ms = [m["windowStartMs"] for m in sw.meta]
    wb.end_ms = [m["windowEndMs"] for m in sw.meta]
    wb.accepted = [True] * sw.count
    wb.observed_ratio = [1.0] * sw.count
    wb.reject_reason = [None] * sw.count
    win = next(iter(sw.blocks.values())).shape[1] if sw.blocks else 40
    wb.observed = np.ones((sw.count, win), dtype=bool)
    return wb


def summary_features(sw: SplitWindows) -> tuple[np.ndarray, list[str]]:
    """Random Forest용 Window 요약 Feature(각도 통계·변화 속도·관절 변위 통계). 무효 값은 제외하고 계산."""
    ang = np.where(sw.valid["angles"], sw.blocks["angles"], np.nan)  # (N,T,6)
    av = np.where(sw.valid["angular_velocity"], np.abs(sw.blocks["angular_velocity"]), np.nan)
    cv = np.where(sw.valid["coord_velocity"], sw.blocks["coord_velocity"], np.nan)  # (N,T,24)
    co = np.where(sw.valid["coords"], sw.blocks["coords"], np.nan)
    n = sw.count
    speed = np.sqrt(cv[:, :, 0::2] ** 2 + cv[:, :, 1::2] ** 2)  # (N,T,12)
    with np.errstate(all="ignore"), warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        feats = [
            np.nanmean(ang, axis=1),
            np.nanstd(ang, axis=1),
            np.nanmin(ang, axis=1),
            np.nanmax(ang, axis=1),
            np.nanmax(ang, axis=1) - np.nanmin(ang, axis=1),
            np.nanmean(av, axis=1),
            np.nanmax(av, axis=1),
            np.nanmean(speed, axis=1),
            np.nanstd(co, axis=1).reshape(n, -1),
            np.nanmean(co, axis=1).reshape(n, -1),
        ]
    x = np.concatenate([f.reshape(n, -1) for f in feats], axis=1)
    x = np.nan_to_num(x, nan=0.0, posinf=0.0, neginf=0.0)
    names = (
        [f"ANGLE{k}_{s}" for s in ("MEAN", "STD", "MIN", "MAX", "RANGE", "ABSVEL_MEAN", "ABSVEL_MAX") for k in range(6)]
        + [f"JOINT{k}_SPEED_MEAN" for k in range(12)]
        + [f"COORD{k}_STD" for k in range(24)]
        + [f"COORD{k}_MEAN" for k in range(24)]
    )
    return x, names
