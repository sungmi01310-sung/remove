"""STEP 11 학습 CLI. apps/ai-server 폴더에서 실행:

  python -m training.exercise_classification.cli <command> [options]

  dataset:generate-synthetic  --version syn-v0.1.0 --seed 20270110 --participants 40 --recordings-per-class 2
  dataset:import-video        --video a.mp4 --participant P001 --recording R001 --label ELBOW_FLEXION_EXTENSION
                              --side LEFT --view LEFT_SIDE --source CONSENTED_DEMO --consent CONSENT-2027-001
  dataset:import-landmarks    --file export.json            (브라우저 개발 모드 내보내기)
  dataset:assemble            --version real-v0.1.0 --inputs datasets/local/imports   (Import한 Recording → Manifest)
  dataset:validate            --version syn-v0.1.0
  dataset:split               --version syn-v0.1.0 --seed 20270111
  model:run-experiments       --config training/exercise_classification/configs/experiments.yaml [--smoke]
  model:verify                --model-id exercise-classifier-syn-v0.1.0
  model:promote               --model-id ... --to DEMO_APPROVED   (정책 검사 — Synthetic 전용 모델은 거부)
  model:benchmark             --model-id ... [--repeats 50]
  model:gate                  --model-id ...   (STEP 20: 평가 결과 파일로 승격 기준 확인)
  model:activate              --model-id ...   (통과 시 registry:current를 바꿈, 상태는 그대로)
  model:rollback                               (registry:current를 직전 모델로 되돌림)
각 명령은 데이터셋 버전·설정·처리 수·결과 위치·소요 시간을 출력한다. 실패하면 사유와 함께 exit 1.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

AI_ROOT = Path(__file__).resolve().parents[2]


def _print(obj: object) -> None:
    print(json.dumps(obj, ensure_ascii=False, indent=1))


def cmd_generate(a: argparse.Namespace) -> dict:
    from training.exercise_classification.data.manifest import generate_synthetic_dataset

    if a.generator == "1.1.0":
        from training.exercise_classification.data.manifest import generate_synthetic_dataset_v2

        m = generate_synthetic_dataset_v2(a.version, a.seed, a.participants, a.recordings_per_class)
    else:
        m = generate_synthetic_dataset(a.version, a.seed, a.participants, a.recordings_per_class)
    return {
        k: m[k]
        for k in (
            "datasetVersion",
            "participantCount",
            "recordingCount",
            "unknownEvalRecordingCount",
            "classDistribution",
            "captureViewDistribution",
            "contentChecksum",
            "checksum",
        )
    }


def cmd_import_video(a: argparse.Namespace) -> dict:
    from training.exercise_classification.data.importers import import_video
    from training.exercise_classification.data.manifest import DATASETS_ROOT
    from training.exercise_classification.data.recordings import write_recording

    rec = import_video(
        Path(a.video),
        AI_ROOT / "models" / "pose",
        participant_id=a.participant,
        recording_id=a.recording,
        label=a.label,
        body_side=a.side,
        capture_view=a.view,
        source=a.source,
        consent_reference=a.consent,
        license_reference=a.license,
        active_start_ms=a.active_start,
        active_end_ms=a.active_end,
    )
    out = DATASETS_ROOT / "local" / "imports" / f"{a.recording}.json.gz"
    sha = write_recording(rec, out)
    detected = sum(1 for f in rec["frames"] if f["normalized"] is not None)
    return {
        "recordingId": a.recording,
        "frames": rec["frameCount"],
        "detectedFrames": detected,
        "effectiveFps": rec["effectiveFps"],
        "output": str(out),
        "sha256": sha,
    }


def cmd_import_landmarks(a: argparse.Namespace) -> dict:
    from training.exercise_classification.data.importers import import_browser_export
    from training.exercise_classification.data.manifest import DATASETS_ROOT
    from training.exercise_classification.data.recordings import write_recording

    rec = import_browser_export(Path(a.file))
    out = DATASETS_ROOT / "local" / "imports" / f"{rec['recordingId']}.json.gz"
    return {
        "recordingId": rec["recordingId"],
        "frames": rec["frameCount"],
        "output": str(out),
        "sha256": write_recording(rec, out),
    }


def cmd_assemble(a: argparse.Namespace) -> dict:
    from training.exercise_classification.data.manifest import (
        DATASETS_ROOT,
        ManifestError,
        build_manifest,
        sample_entry,
        write_manifest,
    )
    from training.exercise_classification.data.recordings import read_recording, validate_recording, write_recording

    out_dir = DATASETS_ROOT / "local" / a.version
    if out_dir.exists() and any(out_dir.iterdir()):
        raise ManifestError(f"dataset version already exists: {a.version}")
    samples, sources = [], {}
    for p in sorted(Path(a.inputs).glob("*.json.gz")):
        rec = read_recording(p)
        errs = validate_recording(rec)
        if errs:
            raise ManifestError(f"{p.name}: {errs}")
        rel = f"local/{a.version}/recordings/{rec['recordingId']}.json.gz"
        sha = write_recording(rec, DATASETS_ROOT / rel)
        samples.append(sample_entry(rec, rel, sha, "UNKNOWN_EVAL" if rec["label"] == "UNKNOWN_EVAL" else "TRAINING"))
        sources[rec["source"]] = rec.get("licenseReference") or rec.get("consentReference")
    m = build_manifest(a.version, samples, [{"source": s, "reference": r} for s, r in sorted(sources.items())], None)
    write_manifest(m)
    return {k: m[k] for k in ("datasetVersion", "participantCount", "recordingCount", "classDistribution", "checksum")}


def cmd_validate(a: argparse.Namespace) -> dict:
    from training.exercise_classification.data.manifest import load_manifest

    m = load_manifest(a.version)
    return {
        "datasetVersion": m["datasetVersion"],
        "valid": True,
        "samples": m["sampleCount"],
        "participants": m["participantCount"],
        "checksum": m["checksum"],
    }


def cmd_split(a: argparse.Namespace) -> dict:
    from training.exercise_classification.data.manifest import (
        DATASETS_ROOT,
        finalize_manifest,
        load_manifest,
        write_manifest,
    )
    from training.exercise_classification.data.split import check_leakage, participant_split

    m = load_manifest(a.version)
    sp = participant_split(m, a.seed, tuple(a.ratios), allow_recording_level=a.allow_recording_level)
    report = check_leakage(m, sp)
    p = DATASETS_ROOT / "splits" / f"{a.version}-split.json"
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(sp, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    m["splitManifestHash"] = sp["splitManifestHash"]
    write_manifest(finalize_manifest(m))
    return {
        "datasetVersion": a.version,
        "strategy": sp["strategy"],
        "participantIndependent": sp["participantIndependent"],
        "counts": sp["counts"],
        "unknownEval": len(sp["unknownEvalSamples"]),
        "leakage": report,
        "output": str(p),
    }


def cmd_run(a: argparse.Namespace) -> dict:
    from training.exercise_classification.train.experiments import run_all

    root = run_all(Path(a.config), smoke=a.smoke)
    return {
        "output": str(root),
        "summary": json.loads((root / "summary.json").read_text(encoding="utf-8"))["experiments"],
    }


def cmd_verify(a: argparse.Namespace) -> dict:
    from app.ml.exercise_classification.package import resolve_model

    pkg = resolve_model(
        AI_ROOT / "models" / "exercise_classification" / "registry.json", a.model_id, allow_experimental=True
    )
    return {
        "modelId": pkg.model_id,
        "status": pkg.status,
        "packageChecksum": pkg.package_checksum,
        "weightsChecksum": pkg.weights_checksum,
        "featureSet": pkg.feature_schema["featureSet"],
        "inputSize": pkg.model_config["inputSize"],
    }


def cmd_promote(a: argparse.Namespace) -> dict:
    from app.ml.exercise_classification.package import check_promotion, sha256_file, verify_package

    reg_path = AI_ROOT / "models" / "exercise_classification" / "registry.json"
    reg = json.loads(reg_path.read_text(encoding="utf-8"))
    entry = next(m for m in reg["models"] if m["modelId"] == a.model_id)
    d = reg_path.parent / entry["path"]
    pkg = verify_package(d, entry["packageChecksum"])
    reasons = check_promotion(pkg.metadata, a.to)
    if reasons:
        raise SystemExit("promotion refused: " + ", ".join(reasons))
    meta = pkg.metadata | {"promotionStatus": a.to}
    (d / "model-metadata.json").write_text(json.dumps(meta, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    checks = json.loads((d / "checksums.json").read_text(encoding="utf-8"))
    checks["model-metadata.json"] = sha256_file(d / "model-metadata.json")
    (d / "checksums.json").write_text(json.dumps(checks, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    entry.update({"promotionStatus": a.to, "packageChecksum": sha256_file(d / "checksums.json")})
    reg_path.write_text(json.dumps(reg, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    return {"modelId": a.model_id, "promotionStatus": a.to}


def _gate(model_id: str) -> dict:
    """Test 결과 파일끼리 비교한다. 결과의 modelHash가 패키지 가중치와 같은 것만 인정한다."""
    from app.ml.exercise_classification.package import load_registry
    from evaluation.common.result import RESULTS, load_results
    from evaluation.mlops.gate import REGISTRY, evaluate_gate

    reg = load_registry(REGISTRY)
    runs = [r for r in load_results(RESULTS / "classification") if r["name"].startswith("test-")]
    meta = json.loads((REGISTRY.parent / model_id / "model-metadata.json").read_text(encoding="utf-8"))
    exp = meta["trainingRunId"].rsplit("/", 1)[-1]
    cand = next(r for r in runs if r["name"] == f"test-{exp}")
    current = (reg.get("deployment") or {}).get("current") or "exercise-classifier-syn-v0.1.0"
    base = next(r for r in runs if r["modelVersion"] == current)
    return evaluate_gate(base, cand)


def cmd_gate(a: argparse.Namespace) -> dict:
    return _gate(a.model_id)


def cmd_activate(a: argparse.Namespace) -> dict:
    from evaluation.mlops.gate import activate

    return activate(a.model_id, _gate(a.model_id))


def cmd_rollback(a: argparse.Namespace) -> dict:
    from evaluation.mlops.gate import rollback

    return rollback()


def cmd_benchmark(a: argparse.Namespace) -> dict:
    from training.exercise_classification.train.benchmark import run_benchmark

    return run_benchmark(a.model_id, a.repeats, a.warmup, Path(a.out) if a.out else None)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="exercise-classification")
    sub = ap.add_subparsers(dest="cmd", required=True)
    g = sub.add_parser("dataset:generate-synthetic")
    g.add_argument("--version", required=True)
    g.add_argument("--seed", type=int, default=20270110)
    g.add_argument("--participants", type=int, default=40)
    g.add_argument("--recordings-per-class", type=int, default=2)
    g.add_argument("--generator", choices=("1.0.0", "1.1.0"), default="1.0.0", help="syn-v0.2.0부터 1.1.0")
    g.set_defaults(fn=cmd_generate)
    v = sub.add_parser("dataset:import-video")
    for k in ("--video", "--participant", "--recording", "--label", "--side", "--view", "--source"):
        v.add_argument(k, required=True)
    v.add_argument("--consent")
    v.add_argument("--license")
    v.add_argument("--active-start", type=float)
    v.add_argument("--active-end", type=float)
    v.set_defaults(fn=cmd_import_video)
    il = sub.add_parser("dataset:import-landmarks")
    il.add_argument("--file", required=True)
    il.set_defaults(fn=cmd_import_landmarks)
    asm = sub.add_parser("dataset:assemble")
    asm.add_argument("--version", required=True)
    asm.add_argument("--inputs", required=True)
    asm.set_defaults(fn=cmd_assemble)
    va = sub.add_parser("dataset:validate")
    va.add_argument("--version", required=True)
    va.set_defaults(fn=cmd_validate)
    sp = sub.add_parser("dataset:split")
    sp.add_argument("--version", required=True)
    sp.add_argument("--seed", type=int, default=20270111)
    sp.add_argument("--ratios", type=float, nargs=3, default=(0.7, 0.15, 0.15))
    sp.add_argument("--allow-recording-level", action="store_true")
    sp.set_defaults(fn=cmd_split)
    r = sub.add_parser("model:run-experiments")
    r.add_argument("--config", required=True)
    r.add_argument("--smoke", action="store_true")
    r.set_defaults(fn=cmd_run)
    ve = sub.add_parser("model:verify")
    ve.add_argument("--model-id", required=True)
    ve.set_defaults(fn=cmd_verify)
    pr = sub.add_parser("model:promote")
    pr.add_argument("--model-id", required=True)
    pr.add_argument("--to", required=True)
    pr.set_defaults(fn=cmd_promote)
    for name, fn in (("model:gate", cmd_gate), ("model:activate", cmd_activate)):
        ga = sub.add_parser(name)
        ga.add_argument("--model-id", required=True)
        ga.set_defaults(fn=fn)
    sub.add_parser("model:rollback").set_defaults(fn=cmd_rollback)
    b = sub.add_parser("model:benchmark")
    b.add_argument("--model-id", required=True)
    b.add_argument("--repeats", type=int, default=50)
    b.add_argument("--warmup", type=int, default=5)
    b.add_argument("--out")
    b.set_defaults(fn=cmd_benchmark)
    a = ap.parse_args(argv)
    t0 = time.perf_counter()
    try:
        out = a.fn(a)
    except Exception as exc:  # noqa: BLE001 - CLI: 실패 사유 출력
        _print(
            {
                "command": a.cmd,
                "status": "FAILED",
                "error": f"{type(exc).__name__}: {exc}",
                "seconds": round(time.perf_counter() - t0, 2),
            }
        )
        return 1
    _print({"command": a.cmd, "status": "OK", "seconds": round(time.perf_counter() - t0, 2), "result": out})
    return 0


if __name__ == "__main__":
    sys.exit(main())
