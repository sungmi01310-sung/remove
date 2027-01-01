"""선택한 모델을 기존 패키지 형식(exercise-classifier-syn-v0.2.0, EXPERIMENTAL)으로 등록한다.

  python -m evaluation.classification.package_model

평가 수치는 final.py가 쓴 Test 결과 파일에서만 읽는다. 다시 학습해 같은 가중치가 나오는지도 확인해 기록한다.
"""

from __future__ import annotations

import json
import tempfile
from pathlib import Path
from types import SimpleNamespace

import numpy as np

from evaluation.classification import data as D
from evaluation.classification import unknown as U
from evaluation.classification.export import FILES, OUT, selected
from evaluation.classification.final import forward, load_run
from evaluation.classification.train import embed, run_dir
from evaluation.common.env import git_state, software
from evaluation.common.result import RESULTS, load_results
from training.exercise_classification.data import manifest as M
from training.exercise_classification.data.dataset import ExerciseSequenceDataset
from training.exercise_classification.train import metrics as MT
from training.exercise_classification.train.packaging import write_package
from training.exercise_classification.train.trainer import train_model

MODEL_ID = "exercise-classifier-syn-v0.2.0"


def main() -> None:
    import torch

    sel, cfg = selected(), D.load_config()
    arch, feat, seed = sel["arch"], sel["features"], sel["seed"]
    results = load_results(RESULTS / "classification")
    by_name = {r["name"]: r for r in results}
    test = by_name[f"test-{arch}-{feat}-s{seed}"]
    t = test["metrics"]
    tr, va, te, uv, ut = (D.windows(cfg, p) for p in D.PARTS)
    model, norm, weights = load_run(arch, feat, seed)
    xtr, xva = (D.tensor(s, feat, norm) for s in (tr, va))
    lv = forward(model, xva)
    temp = MT.fit_temperature(lv, va.labels)
    th = MT.select_thresholds(U.softmax(lv, temp), va.labels)
    par = U.fit(sel["unknownMethod"], embed(model, xtr), tr.labels)
    cut = U.threshold_at_known_rejection(
        U.scores(par, lv, embed(model, xva), temp), cfg["selection"]["knownRejectionRate"]
    )

    # 같은 seed로 다시 학습해 재현되는지 확인
    torch.set_num_threads(2)
    ds = [
        ExerciseSequenceDataset(x, s.labels, np.ones(x.shape[:2]), [m["sampleId"] for m in s.meta])
        for x, s in ((xtr, tr), (xva, va))
    ]
    with tempfile.TemporaryDirectory() as tmp:
        again = train_model(
            {**cfg["training"], "model": cfg["architectures"][arch], "seed": seed}, *ds, Path(tmp) / "run"
        )
        diff = float(np.abs(forward(again.model, xva) - lv).max())
    repro = {"sameWeights": diff == 0.0, "maxAbsLogitDifferenceValidation": diff}
    print("재학습 차이", repro)

    hist = [
        json.loads(x)
        for x in (run_dir(arch, feat, seed) / "training-history.jsonl").read_text(encoding="utf-8").splitlines()
        if x.strip()
    ]
    hist = hist[-max(h["epoch"] for h in hist) :]
    split, manifest = D.load_split(cfg["dataset"]["version"]), M.load_manifest(cfg["dataset"]["version"])
    people = {
        p: len({m["participantId"] for m in s.meta}) for p, s in (("train", tr), ("validation", va), ("test", te))
    }
    exps = []
    for r in results:
        if r["name"].startswith("test-"):
            m = r["metrics"]
            exps.append(
                {
                    "id": r["name"][5:],
                    "kind": r["config"].get("arch", r["config"].get("kind", "BASELINE")).upper(),
                    "featureSet": r["config"].get("features", "WINDOW_SUMMARY_STATISTICS"),
                    "testMacroF1": m["macroF1"],
                    "testAccuracy": m["accuracy"],
                    "parameterCount": (by_name.get(f"dev-{r['name'][5:]}") or {"metrics": {}})["metrics"].get(
                        "parameterCount"
                    ),
                    "validationMacroF1": (by_name.get(f"dev-{r['name'][5:]}") or {"metrics": {}})["metrics"].get(
                        "macroF1"
                    ),
                }
            )
    window = {
        "sampleCount": test["sampleCount"],
        "accuracy": t["accuracy"],
        "macroF1": t["macroF1"],
        "perClass": t["perClass"],
        "confusionMatrix": t["confusionMatrix"],
        "missingClasses": [],
    }
    for k, src in (("macroPrecision", "precision"), ("macroRecall", "recall")):
        window[k] = round(float(np.mean([v[src] for v in t["perClass"].values()])), 6)
    sup = np.array([v["support"] for v in t["perClass"].values()])
    window["weightedF1"] = round(float(np.average([v["f1"] for v in t["perClass"].values()], weights=sup)), 6)
    u = t["decision"]
    evaluation = {
        "selectedExperiment": f"{arch}-{feat}-s{seed}",
        "selectionMetric": "validation macroF1 (seed 3개 평균)",
        "window": window,
        "recording": {
            "recordingCount": len(te.recording_ids),
            "accuracy": t["recordingAccuracy"],
            "macroF1": t["recordingMacroF1"],
        },
        "participant": t["byParticipant"],
        "captureView": {"groups": t["byView"]},
        "calibration": {
            "method": "TEMPERATURE_SCALING_ON_VALIDATION",
            "temperature": round(temp, 6),
            "test": {
                "eceBefore": t["uncalibrated"]["ece"],
                "eceAfter": t["ece"],
                "nllBefore": t["uncalibrated"]["nll"],
                "nllAfter": t["nll"],
                "brierBefore": t["uncalibrated"]["brier"],
                "brierAfter": t["brier"],
            },
        },
        "thresholds": th.to_json(),
        "acceptance": {
            "acceptedCoverage": u["knownCoverage"],
            "acceptedAccuracy": u["acceptedAccuracy"],
            "knownMotionRejectionRate": u["knownRejectionRate"],
        },
        "unknownMotion": {
            "status": "EVALUATED",
            "windowCount": test["unknownTestWindows"],
            "falseAcceptanceRate": u["unknownAcceptedAsExerciseRate"],
            "acceptedAsOtherMotionRate": u["unknownAcceptedAsOtherMotionRate"],
            "rejectedRate": round(1 - u["unknownAcceptedAsExerciseRate"] - u["unknownAcceptedAsOtherMotionRate"], 6),
            "heldOutSubtypes": sorted({m["subtype"] for m in ut.meta}),
            "detector": sel["unknownMethod"],
        },
        "reproducibility": repro,
    }
    summary = {
        "batchId": "step20",
        "participants": people,
        "recordings": {k: len(s.recording_ids) for k, s in (("train", tr), ("validation", va), ("test", te))},
        "windows": {
            "train": int(tr.count),
            "validation": int(va.count),
            "test": int(te.count),
            "unknownValidation": int(uv.count),
            "testUnknown": int(ut.count),
        },
        "experiments": exps,
    }
    train = SimpleNamespace(
        best_state=model.state_dict(),
        model_config=json.loads((run_dir(arch, feat, seed) / "model-config.json").read_text(encoding="utf-8")),
        history=hist,
    )
    out = write_package(
        {"sequence": cfg["sequence"], "package": {"modelId": MODEL_ID, "modelVersion": "0.2.0"}},
        {
            "result": {
                "id": evaluation["selectedExperiment"],
                "parameterCount": by_name[f"dev-{arch}-{feat}-s{seed}"]["metrics"]["parameterCount"],
            },
            "train": train,
            "fs": feat,
            "norm": norm,
        },
        evaluation,
        summary,
        SimpleNamespace(manifest=manifest, split=split),
        temp,
        th,
        {**software(), **git_state(), "device": "cpu", "torchThreads": 2},
        unknown_detector={
            "params": par,
            "threshold": cut,
            "selectedOn": "VALIDATION",
            "knownRejectionTarget": cfg["selection"]["knownRejectionRate"],
        },
        onnx=OUT / FILES["ORT_FP32"],
    )
    print(out, weights)


if __name__ == "__main__":
    main()
