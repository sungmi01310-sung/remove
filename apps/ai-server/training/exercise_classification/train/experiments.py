"""Experiment Tracking(JSON/CSV) + 전체 학습·평가 실행.

experiments/<runId>/: config.yaml, dataset-manifest.json(요약), split-manifest.json, feature-schema.json,
environment.json,
training-history.csv/jsonl, validation-metrics.json, test-metrics.json, model-metadata.json, learning-curves.png,
confusion-matrix*.png, best.pt/last.pt. Run ID마다 새 폴더(덮어쓰지 않음).

모델 선택·Early Stopping·Temperature·판정 기준은 모두 Validation으로 정한다. Test는 선택이 끝난 뒤 한 번 평가한다.
"""

from __future__ import annotations

import datetime as dt
import hashlib
import json
import platform
import shutil
import subprocess
import sys
import time
import tracemalloc
from pathlib import Path

import numpy as np
import yaml

from app.ml.exercise_classification.constants import (
    CLASS_CODES,
    CLASS_MAPPING_HASH,
    FEATURE_VERSION,
    canonical_json,
    sha256_text,
)
from app.ml.exercise_classification.decision import softmax
from app.ml.exercise_classification.normalization import Normalizer
from app.ml.exercise_classification.sequences import assemble, feature_names
from training.exercise_classification.data import manifest as M
from training.exercise_classification.data.build import SplitWindows, as_window_batch, build_split, summary_features
from training.exercise_classification.data.split import check_leakage, near_duplicate_check, participant_split
from training.exercise_classification.train import metrics as MT
from training.exercise_classification.train import plots

AI_ROOT = Path(__file__).resolve().parents[3]
EXPERIMENTS_ROOT = AI_ROOT / "experiments"


def config_hash(cfg: dict) -> str:
    return sha256_text(canonical_json(cfg))


def git_commit() -> str | None:
    try:
        cmd = ["git", "rev-parse", "HEAD"]
        return subprocess.run(cmd, capture_output=True, text=True, check=True, cwd=AI_ROOT).stdout.strip()  # noqa: S603
    except Exception:  # noqa: BLE001
        return None


def environment(device: str) -> dict:
    env = {
        "python": platform.python_version(),
        "platform": platform.platform(),
        "processor": platform.processor(),
        "numpy": np.__version__,
        "device": device,
        "gitCommit": git_commit(),
    }
    try:
        import sklearn
        import torch

        env.update(
            {
                "torch": torch.__version__,
                "sklearn": sklearn.__version__,
                "cudaAvailable": bool(torch.cuda.is_available()),
                "torchThreads": torch.get_num_threads(),
            }
        )
    except ImportError:
        pass
    return env


def _write(path: Path, obj: object) -> None:
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


def _log(msg: str) -> None:
    print(f"[{dt.datetime.now().strftime('%H:%M:%S')}] {msg}", flush=True)


class PreparedData:
    def __init__(
        self,
        manifest: dict,
        split: dict,
        train: SplitWindows,
        val: SplitWindows,
        test: SplitWindows,
        unknown: SplitWindows,
        leakage: dict,
        near_dupes: list,
    ) -> None:
        self.manifest, self.split = manifest, split
        self.train, self.val, self.test, self.unknown = train, val, test, unknown
        self.leakage, self.near_dupes = leakage, near_dupes


def prepare(cfg: dict) -> PreparedData:
    ds = cfg["dataset"]
    t0 = time.perf_counter()
    m = M.load_manifest(ds["version"])
    split_path = M.DATASETS_ROOT / "splits" / f"{ds['version']}-split.json"
    if split_path.is_file():
        split = json.loads(split_path.read_text(encoding="utf-8"))
    else:
        split = participant_split(
            m,
            int(ds["splitSeed"]),
            tuple(ds.get("ratios", (0.7, 0.15, 0.15))),
            allow_recording_level=bool(ds.get("allowRecordingLevelSplit", False)),
        )
        split_path.parent.mkdir(parents=True, exist_ok=True)
        _write(split_path, split)
    leakage = check_leakage(m, split)  # 충돌 시 예외 → 학습 중단
    _log(
        f"dataset {ds['version']} verified, split {split['strategy']} "
        f"participantIndependent={split['participantIndependent']} leakage checks passed"
    )
    seq = cfg.get("sequence", {})
    aug = cfg.get("augmentation")
    train = build_split(
        m,
        split["samples"]["train"],
        "train",
        seq,
        aug if aug and aug.get("enabled") else None,
        int(aug.get("seed", 0)) if aug else 0,
    )
    val = build_split(m, split["samples"]["validation"], "validation", seq)
    test = build_split(m, split["samples"]["test"], "test", seq)
    unknown = build_split(m, split["unknownEvalSamples"], "test_unknown", seq, unknown=True)
    _log(
        f"windows train={train.count} val={val.count} test={test.count} unknown={unknown.count} "
        f"({time.perf_counter() - t0:.1f}s)"
    )
    # 가까운 중복 후보: Recording별 요약 Feature 평균(원본만)
    summ: dict[str, np.ndarray] = {}
    for sw in (train, val, test):
        x, _ = summary_features(sw)
        for sid in {mm["sampleId"] for mm in sw.meta if not mm["augmented"]}:
            idx = [i for i, mm in enumerate(sw.meta) if mm["sampleId"] == sid]
            summ[sid] = x[idx].mean(axis=0)
    dupes = near_duplicate_check(summ, split)
    return PreparedData(m, split, train, val, test, unknown, leakage, dupes)


def _tensors(sw: SplitWindows, feature_set: str, norm: Normalizer) -> np.ndarray:
    x, v = assemble(as_window_batch(sw), feature_set)
    return norm.apply(x, v)


def run_all(cfg_path: Path, smoke: bool = False) -> Path:
    cfg = yaml.safe_load(cfg_path.read_text(encoding="utf-8"))
    import torch

    from training.exercise_classification.data.dataset import ExerciseSequenceDataset
    from training.exercise_classification.train.trainer import (
        predict_logits,
        resolve_device,
        train_model,
    )

    batch_id = dt.datetime.now(dt.UTC).strftime("%Y%m%dT%H%M%SZ") + "-" + config_hash(cfg)[:8]
    root = EXPERIMENTS_ROOT / batch_id
    root.mkdir(parents=True, exist_ok=False)
    shutil.copy(cfg_path, root / "experiments-config.yaml")
    data = prepare(cfg)
    device = resolve_device(str(cfg.get("device", "auto")))
    env = environment(device)
    _write(root / "environment.json", env)
    _write(root / "split-manifest.json", data.split)
    _write(
        root / "leakage-report.json",
        {
            "checks": data.leakage,
            "nearDuplicateCandidates": data.near_dupes,
            "normalizerFittedOn": "TRAIN",
            "testUsedForSelection": False,
        },
    )
    m = data.manifest
    ds_summary = {k: v for k, v in m.items() if k != "samples"}
    _write(root / "dataset-manifest.json", ds_summary)
    note = (
        f"SYNTHETIC dataset {m['datasetVersion']} — not real human motion"
        if set(m["sourceDistribution"]) == {"SYNTHETIC"}
        else f"dataset {m['datasetVersion']}"
    )
    window_counts = {
        "train": data.train.count,
        "validation": data.val.count,
        "test": data.test.count,
        "testUnknown": data.unknown.count,
    }
    excluded = {
        "train": dict(data.train.excluded),
        "validation": dict(data.val.excluded),
        "test": dict(data.test.excluded),
    }
    plots.bars(
        {c: float((data.train.labels == i).sum()) for i, c in enumerate(CLASS_CODES)},
        root / "class-distribution-train.png",
        "Train windows per class (incl. augmentation)",
        "windows",
        note,
    )

    results: list[dict] = []
    torch_runs: dict[str, dict] = {}
    for exp in cfg["experiments"]:
        if smoke and not exp.get("smoke", False):
            continue
        run_dir = root / exp["id"]
        run_dir.mkdir()
        run_cfg = {**cfg["defaults"], **exp}
        (run_dir / "config.yaml").write_text(
            yaml.safe_dump(run_cfg, allow_unicode=True, sort_keys=True), encoding="utf-8"
        )
        _log(f"== {exp['id']} {exp['kind']} {exp.get('featureSet', '')}")
        if exp["kind"] in ("DUMMY", "RANDOM_FOREST"):
            from training.exercise_classification.train.baselines import fit_baseline, predict_baseline

            xtr, _ = summary_features(data.train)
            fb = fit_baseline(exp["kind"], xtr, data.train.labels, exp.get("params", {}), int(run_cfg["seed"]))
            pv, _ = predict_baseline(fb["model"], summary_features(data.val)[0])
            pt, per_ms = predict_baseline(fb["model"], summary_features(data.test)[0])
            val_rep = MT.classification_report(data.val.labels, pv.argmax(1))
            test_rep = MT.classification_report(data.test.labels, pt.argmax(1))
            res = {
                "id": exp["id"],
                "kind": exp["kind"],
                "featureSet": "WINDOW_SUMMARY_STATISTICS",
                "validation": val_rep,
                "test": test_rep,
                "trainSeconds": fb["trainSeconds"],
                "inferenceMsPerWindow": round(per_ms, 5),
                "modelSizeBytes": fb["modelSizeBytes"],
                "parameterCount": None,
            }
        else:
            fs = exp["featureSet"]
            names = feature_names(fs)
            xtr_raw, vtr = assemble(as_window_batch(data.train), fs)
            norm = Normalizer.fit(xtr_raw, vtr, names, "TRAIN")  # Train만 fit
            xtr = norm.apply(xtr_raw, vtr)
            xva, xte = _tensors(data.val, fs, norm), _tensors(data.test, fs, norm)
            win = xtr.shape[1]  # 고정 길이 Window(모두 관측 기준 통과)

            def obs(sw: SplitWindows, win: int = win) -> np.ndarray:
                return np.ones((sw.count, win))

            dtr = ExerciseSequenceDataset(
                xtr, data.train.labels, obs(data.train), [mm["sampleId"] for mm in data.train.meta]
            )
            dva = ExerciseSequenceDataset(xva, data.val.labels, obs(data.val), [mm["sampleId"] for mm in data.val.meta])
            tracemalloc.start()
            tr = train_model(run_cfg, dtr, dva, run_dir)
            _, peak = tracemalloc.get_traced_memory()
            tracemalloc.stop()
            lv = predict_logits(tr.model, xva, device)
            t0 = time.perf_counter()
            lt = predict_logits(tr.model, xte, device)
            per_ms = (time.perf_counter() - t0) * 1000.0 / max(xte.shape[0], 1)
            val_rep = MT.classification_report(data.val.labels, lv.argmax(1))
            test_rep = MT.classification_report(data.test.labels, lt.argmax(1))
            torch.save(tr.best_state, run_dir / "model.pt")
            plots.learning_curves(
                tr.history, run_dir / "learning-curves.png", f"{exp['id']} {tr.model_config['architecture']} {fs}", note
            )
            gap = [h["trainMacroF1"] - h["validationMacroF1"] for h in tr.history]
            res = {
                "id": exp["id"],
                "kind": exp["kind"],
                "featureSet": fs,
                "featureDimension": len(names),
                "validation": val_rep,
                "test": test_rep,
                "trainSeconds": tr.total_seconds,
                "epochs": tr.stopped_epoch,
                "bestEpoch": tr.best_epoch,
                "stoppedEarly": tr.stopped_early,
                "inferenceMsPerWindow": round(per_ms, 5),
                "modelSizeBytes": (run_dir / "model.pt").stat().st_size,
                "parameterCount": tr.parameter_count,
                "peakPythonMemoryKiB": round(peak / 1024, 1),
                "classWeights": tr.class_weights,
                "weightsChanged": tr.initial_weight_checksum != tr.final_weight_checksum,
                "finalWeightChecksum": tr.final_weight_checksum,
                "overfitting": {
                    "maxTrainMinusValidationMacroF1": round(max(gap), 6),
                    "lastTrainMinusValidationMacroF1": round(gap[-1], 6),
                    "validationLossMinEpoch": int(np.argmin([h["validationLoss"] for h in tr.history]) + 1),
                },
            }
            torch_runs[exp["id"]] = {
                "result": res,
                "train": tr,
                "norm": norm,
                "fs": fs,
                "cfg": run_cfg,
                "lv": lv,
                "lt": lt,
            }
        _write(run_dir / "validation-metrics.json", res["validation"])
        _write(run_dir / "test-metrics.json", res["test"])
        _write(run_dir / "result.json", {k: v for k, v in res.items() if k not in ("validation", "test")})
        results.append(res)
        _log(f"   val macroF1={res['validation']['macroF1']:.4f} test macroF1={res['test']['macroF1']:.4f}")

    summary: dict = {
        "batchId": batch_id,
        "configHash": config_hash(cfg),
        "datasetVersion": m["datasetVersion"],
        "datasetChecksum": m["checksum"],
        "splitManifestHash": data.split["splitManifestHash"],
        "participantIndependent": data.split["participantIndependent"],
        "featureVersion": FEATURE_VERSION,
        "classMappingHash": CLASS_MAPPING_HASH,
        "dataSources": sorted(m["sourceDistribution"]),
        "participants": {k: v["participants"] for k, v in data.split["counts"].items()},
        "recordings": {k: v["recordings"] for k, v in data.split["counts"].items()},
        "unknownEvalRecordings": len(data.split["unknownEvalSamples"]),
        "windows": window_counts,
        "excludedWindows": excluded,
        "environment": env,
        "selectionMetric": "validation macroF1",
        "experiments": [
            {k: v for k, v in r.items() if k not in ("validation", "test")}
            | {
                "validationMacroF1": r["validation"]["macroF1"],
                "validationAccuracy": r["validation"]["accuracy"],
                "testMacroF1": r["test"]["macroF1"],
                "testAccuracy": r["test"]["accuracy"],
            }
            for r in results
        ],
    }
    plots.bars(
        {r["id"]: r["validation"]["macroF1"] for r in results},
        root / "model-comparison-validation-macro-f1.png",
        "Validation macro F1 by experiment",
        "macro F1",
        note,
    )
    plots.bars(
        {r["id"]: r["test"]["macroF1"] for r in results},
        root / "model-comparison-test-macro-f1.png",
        "Test macro F1 by experiment (after selection)",
        "macro F1",
        note,
    )

    if torch_runs:
        best_id = max(
            torch_runs,
            key=lambda k: (
                torch_runs[k]["result"]["validation"]["macroF1"],
                -torch_runs[k]["result"]["parameterCount"],
            ),
        )
        sel = torch_runs[best_id]
        _log(f"selected {best_id} by validation macro F1")
        temp = MT.fit_temperature(sel["lv"], data.val.labels)  # Validation으로만
        pv_cal = softmax(sel["lv"], temp)
        th = MT.select_thresholds(pv_cal, data.val.labels)
        pt_raw, pt_cal = softmax(sel["lt"], 1.0), softmax(sel["lt"], temp)
        ece_b, diag_b = MT.ece(pt_raw, data.test.labels)
        ece_a, diag_a = MT.ece(pt_cal, data.test.labels)
        x_unk = _tensors(data.unknown, sel["fs"], sel["norm"]) if data.unknown.count else np.zeros((0,))
        p_unk = (
            softmax(predict_logits(sel["train"].model, x_unk, device), temp)
            if data.unknown.count
            else np.zeros((0, len(CLASS_CODES)))
        )
        evaluation = {
            "selectedExperiment": best_id,
            "selectionMetric": "validation macroF1",
            "window": MT.classification_report(data.test.labels, pt_cal.argmax(1)),
            "recording": MT.recording_level(pt_cal, data.test.labels, data.test.meta),
            "participant": MT.group_level(pt_cal, data.test.labels, data.test.meta, "participantId"),
            "captureView": MT.group_level(pt_cal, data.test.labels, data.test.meta, "captureView"),
            "calibration": {
                "method": "TEMPERATURE_SCALING_ON_VALIDATION",
                "temperature": round(temp, 6),
                "test": {
                    "eceBefore": ece_b,
                    "eceAfter": ece_a,
                    "nllBefore": round(MT.nll(pt_raw, data.test.labels), 6),
                    "nllAfter": round(MT.nll(pt_cal, data.test.labels), 6),
                    "brierBefore": round(MT.brier(pt_raw, data.test.labels), 6),
                    "brierAfter": round(MT.brier(pt_cal, data.test.labels), 6),
                },
            },
            "thresholds": th.to_json(),
            "acceptance": MT.accepted_stats(pt_cal, data.test.labels, th),
            "coverageCurve": MT.coverage_curve(pt_cal, data.test.labels),
            "unknownMotion": MT.unknown_stats(p_unk, th)
            | {"heldOutSubtypes": sorted({mm["subtype"] for mm in data.unknown.meta})},
        }
        plots.confusion(
            evaluation["window"]["confusionMatrix"]["counts"],
            list(CLASS_CODES),
            root / "confusion-matrix-test-counts.png",
            f"{best_id} test (window, counts)",
            note,
            False,
        )
        plots.confusion(
            evaluation["window"]["confusionMatrix"]["rowNormalized"],
            list(CLASS_CODES),
            root / "confusion-matrix-test-normalized.png",
            f"{best_id} test (row-normalized)",
            note,
            True,
        )
        plots.reliability(diag_b, diag_a, root / "reliability-diagram-test.png", note)
        plots.coverage(evaluation["coverageCurve"], root / "coverage-curve-test.png", note)
        shutil.copy(root / best_id / "learning-curves.png", root / "learning-curves-selected.png")
        # 재현성: 같은 설정·seed로 한 번 더 학습해 차이 측정
        repro = None
        if cfg.get("reproducibilityCheck", True):
            rdir = root / f"{best_id}-repeat"
            tr2 = train_model(
                sel["cfg"],
                ExerciseSequenceDataset(
                    _tensors(data.train, sel["fs"], sel["norm"]),
                    data.train.labels,
                    np.ones((data.train.count, int(cfg.get("sequence", {}).get("windowSize", 40)))),
                    [mm["sampleId"] for mm in data.train.meta],
                ),
                ExerciseSequenceDataset(
                    _tensors(data.val, sel["fs"], sel["norm"]),
                    data.val.labels,
                    np.ones((data.val.count, int(cfg.get("sequence", {}).get("windowSize", 40)))),
                    [mm["sampleId"] for mm in data.val.meta],
                ),
                rdir,
            )
            lv2 = predict_logits(tr2.model, _tensors(data.val, sel["fs"], sel["norm"]), device)
            repro = {
                "sameWeights": tr2.final_weight_checksum == sel["train"].final_weight_checksum,
                "maxAbsLogitDifferenceValidation": float(np.max(np.abs(lv2 - sel["lv"]))) if lv2.size else 0.0,
                "validationMacroF1": [
                    sel["result"]["validation"]["macroF1"],
                    MT.classification_report(data.val.labels, lv2.argmax(1))["macroF1"],
                ],
                "bestEpoch": [sel["train"].best_epoch, tr2.best_epoch],
            }
            evaluation["reproducibility"] = repro
        _write(root / "evaluation-selected.json", evaluation)
        summary["selected"] = {
            "experiment": best_id,
            "evaluation": {k: v for k, v in evaluation.items() if k not in ("coverageCurve",)},
        }
        if cfg.get("package", {}).get("enabled"):
            from training.exercise_classification.train.packaging import write_package

            pkg = write_package(cfg, sel, evaluation, summary, data, temp, th, env)
            summary["package"] = pkg
    _write(root / "summary.json", summary)
    _log(f"done -> {root}")
    return root


def file_sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


if __name__ == "__main__":  # pragma: no cover
    run_all(Path(sys.argv[1]))
