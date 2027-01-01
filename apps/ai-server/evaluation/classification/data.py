"""분류 평가용 Window 준비. 같은 데이터·설정이면 만들어 둔 배열을 다시 쓴다(datasets/local/cache, Git 제외)."""

from __future__ import annotations

import json
import pickle
from collections import Counter
from pathlib import Path

import numpy as np
import yaml

from app.ml.exercise_classification.normalization import Normalizer
from app.ml.exercise_classification.sequences import assemble
from evaluation.common.env import AI_ROOT
from evaluation.common.result import canonical_hash
from training.exercise_classification.data import manifest as M
from training.exercise_classification.data.build import (
    ACTIVE_MIN_OVERLAP,
    SplitWindows,
    as_window_batch,
    build_split,
    summary_features,
)
from training.exercise_classification.data.split import check_leakage, near_duplicate_check

CONFIG = AI_ROOT / "training" / "exercise_classification" / "configs" / "step20.yaml"
CACHE = M.DATASETS_ROOT / "local" / "cache"
PARTS = ("train", "validation", "test", "unknownValidation", "unknownTest")


def load_config(path: Path = CONFIG) -> dict:
    return yaml.safe_load(path.read_text(encoding="utf-8"))


def load_split(version: str) -> dict:
    return json.loads((M.DATASETS_ROOT / "splits" / f"{version}-split.json").read_text(encoding="utf-8"))


def _ids(split: dict, part: str) -> list[str]:
    if part == "unknownValidation":
        return split["unknownValidationSamples"]
    return split["unknownEvalSamples"] if part == "unknownTest" else split["samples"][part]


def windows(cfg: dict, part: str) -> SplitWindows:
    sw = _windows(cfg, part)
    return _active_only(cfg, sw) if part.startswith("unknown") else sw


def _active_only(cfg: dict, sw: SplitWindows) -> SplitWindows:
    """미지원 동작 녹화에서 실제로 움직인 Window만 남긴다(아는 동작과 같은 75% 규칙).

    앞뒤 준비 구간은 그냥 서 있는 모습이라 IDLE이 맞는 답이다. 이를 Unknown으로 세면 오수용률이 부풀려진다.
    """
    m = json.loads(M.manifest_path(cfg["dataset"]["version"]).read_text(encoding="utf-8"))
    active = {s["sampleId"]: (s["activeStartMs"], s["activeEndMs"]) for s in m["samples"]}
    keep = []
    for i, mm in enumerate(sw.meta):
        a, b = active[mm["sampleId"]]
        s, e = mm["windowStartMs"], mm["windowEndMs"]
        if max(0.0, min(e, b) - max(s, a)) / (e - s) >= ACTIVE_MIN_OVERLAP:
            keep.append(i)
    return SplitWindows(
        sw.name,
        {k: v[keep] for k, v in sw.blocks.items()},
        {k: v[keep] for k, v in sw.valid.items()},
        sw.labels[keep],
        [sw.meta[i] for i in keep],
        sw.excluded + Counter(NOT_ACTIVE=sw.count - len(keep)),
        sw.recording_ids,
    )


def _windows(cfg: dict, part: str) -> SplitWindows:
    version = cfg["dataset"]["version"]
    split = load_split(version)
    aug = cfg["augmentation"] if part == "train" else None
    key = canonical_hash([version, split["splitManifestHash"], part, cfg["sequence"], aug])[:16]
    p = CACHE / f"{version}-{part}-{key}.pkl"
    if p.is_file():
        return pickle.loads(p.read_bytes())  # noqa: S301 - 이 모듈이 만든 로컬 캐시만 읽는다
    m = M.load_manifest(version)
    check_leakage(m, split)
    sw = build_split(
        m,
        _ids(split, part),
        "train" if part == "train" else part,
        cfg["sequence"],
        aug,
        int(aug["seed"]) if aug else 0,
        unknown=part.startswith("unknown"),
    )
    CACHE.mkdir(parents=True, exist_ok=True)
    p.write_bytes(pickle.dumps(sw))
    return sw


def fit_normalizer(train: SplitWindows, feature_set: str) -> Normalizer:
    from app.ml.exercise_classification.sequences import feature_names

    x, v = assemble(as_window_batch(train), feature_set)
    return Normalizer.fit(x, v, feature_names(feature_set), "TRAIN")


def tensor(sw: SplitWindows, feature_set: str, norm: Normalizer) -> np.ndarray:
    return norm.apply(*assemble(as_window_batch(sw), feature_set))


def leakage_report(cfg: dict) -> dict:
    """참여자·녹화·원본·체크섬 겹침 + 요약 Feature 거리로 찾은 가까운 중복 후보."""
    version = cfg["dataset"]["version"]
    m, split = M.load_manifest(version), load_split(version)
    summ = {}
    for part in ("train", "validation", "test"):
        sw = windows(cfg, part)
        x, _ = summary_features(sw)
        ids = np.asarray([mm["sampleId"] for mm in sw.meta])
        orig = np.asarray([not mm["augmented"] for mm in sw.meta])
        for sid in np.unique(ids[orig]):
            summ[str(sid)] = x[(ids == sid) & orig].mean(axis=0)
    dup = near_duplicate_check(summ, split)
    win = {p: {(mm["recordingId"], mm["windowStartMs"]) for mm in windows(cfg, p).meta} for p in PARTS}
    shared = sum(len(win[a] & win[b]) for i, a in enumerate(PARTS) for b in PARTS[i + 1 :])
    return {
        "intersections": check_leakage(m, split),
        "windowIntersections": shared,
        "augmentedOutsideTrain": sum(mm["augmented"] for p in PARTS[1:] for mm in windows(cfg, p).meta),
        "nearDuplicatePairs": len(dup),
        "nearDuplicateThreshold": 1e-3,
        "normalizerFittedOn": "TRAIN",
    }
