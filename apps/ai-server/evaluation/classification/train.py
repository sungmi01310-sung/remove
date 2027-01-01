"""Validation 비교용 학습. Test는 읽지 않는다.

python -m evaluation.classification.train --arch dscnn --features FULL        # seed 3개
"""

from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

import numpy as np

from app.ml.exercise_classification.decision import softmax
from evaluation.classification import data as D
from evaluation.classification import unknown as U
from evaluation.common.datasets import dataset_ref
from evaluation.common.env import AI_ROOT
from evaluation.common.result import EvalResult, file_hash
from training.exercise_classification.train import metrics as MT

RUNS = AI_ROOT / "experiments" / "step20"


def run_dir(arch: str, features: str, seed: int) -> Path:
    return RUNS / f"{arch}-{features}-s{seed}"


def embed(model, x: np.ndarray) -> np.ndarray:  # type: ignore[no-untyped-def]
    import torch

    model.eval()
    with torch.inference_mode():
        return np.concatenate([model.embed(torch.from_numpy(x[k : k + 256])).numpy() for k in range(0, len(x), 256)])


def train_one(cfg: dict, arch: str, features: str, seed: int) -> Path:
    import torch

    from training.exercise_classification.data.dataset import ExerciseSequenceDataset
    from training.exercise_classification.train.trainer import predict_logits, train_model

    torch.set_num_threads(2)
    tr, va, uv = (D.windows(cfg, p) for p in ("train", "validation", "unknownValidation"))
    norm = D.fit_normalizer(tr, features)
    xtr, xva, xuv = (D.tensor(s, features, norm) for s in (tr, va, uv))
    ds = [
        ExerciseSequenceDataset(x, s.labels, np.ones(x.shape[:2]), [m["sampleId"] for m in s.meta])
        for x, s in ((xtr, tr), (xva, va))
    ]
    out = run_dir(arch, features, seed)
    res = train_model({**cfg["training"], "model": cfg["architectures"][arch], "seed": seed}, *ds, out)
    lv, lu = predict_logits(res.model, xva, "cpu"), predict_logits(res.model, xuv, "cpu")
    temp = MT.fit_temperature(lv, va.labels)
    etr, ev, eu = (embed(res.model, x) for x in (xtr, xva, xuv))
    rep = MT.classification_report(va.labels, lv.argmax(1))
    p = softmax(lv, temp)
    det = {}
    for m in U.METHODS:
        params = U.fit(m, etr, tr.labels)
        det[m] = U.detection(U.scores(params, lv, ev, temp), U.scores(params, lu, eu, temp))
    weights = out / "best.pt"
    (out / "normalizer.json").write_text(json.dumps(norm.to_json()), encoding="utf-8")
    (out / "model-config.json").write_text(json.dumps(res.model_config), encoding="utf-8")
    view = MT.group_level(p, va.labels, va.meta, "captureView")["groups"]
    return EvalResult(
        engine="classification",
        name=f"dev-{arch}-{features}-s{seed}",
        dataset=dataset_ref("synthetic-motion", cfg["dataset"]["version"], "validation"),
        config={
            "arch": arch,
            "features": features,
            "seed": seed,
            "model": res.model_config,
            "training": cfg["training"],
        },
        metrics={
            "macroF1": rep["macroF1"],
            "accuracy": rep["accuracy"],
            "perClassF1": {k: v["f1"] for k, v in rep["perClass"].items()},
            "accuracyByView": {k: v["accuracy"] for k, v in view.items()},
            "temperature": round(temp, 4),
            "ece": MT.ece(p, va.labels)[0],
            "nll": round(MT.nll(p, va.labels), 6),
            "unknownDetection": det,
            "parameterCount": res.parameter_count,
            "weightsBytes": weights.stat().st_size,
            "bestEpoch": res.best_epoch,
            "trainSeconds": res.total_seconds,
        },
        sample_count=int(va.count),
        model_version=f"{arch}-{features}-s{seed}",
        model_hash=file_hash(weights),
        seed=seed,
        limitations=["합성 데이터의 Validation 결과다. 실제 사람 성능이 아니다.", "학습을 다른 작업과 함께 실행했다."],
        extra={"trainWindows": int(tr.count), "unknownValidationWindows": int(uv.count)},
    ).write()


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--arch", required=True)
    ap.add_argument("--features", nargs="+", required=True)
    ap.add_argument("--prepare", action="store_true")
    a = ap.parse_args()
    cfg = D.load_config()
    for f in a.features:
        for seed in cfg["seeds"]:
            t = time.perf_counter()
            r = json.loads(train_one(cfg, a.arch, f, seed).read_text(encoding="utf-8"))["metrics"]
            best = max(r["unknownDetection"].items(), key=lambda kv: kv[1]["auroc"])
            print(
                a.arch,
                f,
                seed,
                "F1",
                r["macroF1"],
                "epoch",
                r["bestEpoch"],
                best,
                f"{time.perf_counter() - t:.0f}s",
                flush=True,
            )


if __name__ == "__main__":
    main()
