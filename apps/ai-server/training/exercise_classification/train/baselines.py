"""Baseline: DummyClassifier(최빈 클래스), RandomForestClassifier(Window 요약 Feature).

딥러닝 모델과 같은 Split Manifest·같은 평가 함수로 비교한다. Raw Window를 Flatten하지 않고 요약 Feature를 쓴다.
"""

from __future__ import annotations

import pickle
import time

import numpy as np
from sklearn.dummy import DummyClassifier
from sklearn.ensemble import RandomForestClassifier

from app.ml.exercise_classification.constants import NUM_CLASSES


def _full_proba(model, x: np.ndarray) -> np.ndarray:  # type: ignore[no-untyped-def]
    p = model.predict_proba(x)
    out = np.zeros((x.shape[0], NUM_CLASSES))
    out[:, model.classes_] = p
    return out


def fit_baseline(kind: str, x: np.ndarray, y: np.ndarray, cfg: dict, seed: int) -> dict:
    if kind == "DUMMY":
        model = DummyClassifier(strategy=cfg.get("strategy", "most_frequent"))
    elif kind == "RANDOM_FOREST":
        model = RandomForestClassifier(
            n_estimators=int(cfg.get("nEstimators", 200)),
            max_depth=cfg.get("maxDepth"),
            min_samples_leaf=int(cfg.get("minSamplesLeaf", 1)),
            class_weight=cfg.get("classWeight", "balanced"),
            random_state=seed,
            n_jobs=1,
        )
    else:
        raise ValueError(kind)
    t0 = time.perf_counter()
    model.fit(x, y)
    train_s = time.perf_counter() - t0
    return {"model": model, "trainSeconds": round(train_s, 4), "modelSizeBytes": len(pickle.dumps(model))}


def predict_baseline(model, x: np.ndarray) -> tuple[np.ndarray, float]:  # type: ignore[no-untyped-def]
    t0 = time.perf_counter()
    p = _full_proba(model, x)
    return p, (time.perf_counter() - t0) * 1000.0 / max(x.shape[0], 1)
