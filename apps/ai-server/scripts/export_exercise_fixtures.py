"""STEP 10 운동 분석 공용 Fixture 생성.

  python scripts/export_exercise_fixtures.py            # 결정적 파일 갱신(정의·해시 Fixture)
  python scripts/export_exercise_fixtures.py --check    # 커밋된 파일과 다르면 exit 1 (테스트·CI)
  python scripts/export_exercise_fixtures.py --engine   # 계약 Fixture(합성 좌표로 엔진 실행 결과) 갱신

출력(packages/shared-types/contracts):
- exercise-demo-definitions.json : DEMO_ENGINEERING_CONFIG 정의 스냅샷 + configurationHash (seed·TS가 읽음)
- fixtures/exercise-canonical-hash.json : canonical JSON·SHA-256 교차 언어 Fixture (TS 테스트가 같은 값을 계산)
- fixtures/valid|invalid/exercise-motion-*.json (--engine) : 계약 Fixture. 결과는 합성 좌표로 실제 엔진을 실행한 값이며
  실제 환자·MediaPipe 결과가 아니다(reason 필드에 명시). 실행 시간 필드는 고정값으로 바꾼다.
"""

from __future__ import annotations

import copy
import gzip
import hashlib
import json
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[3]
CONTRACTS = ROOT / "packages" / "shared-types" / "contracts"
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


from app.analysis.exercise.exceptions import ExerciseAnalysisError  # noqa: E402
from app.analysis.exercise.reference_motion import reference_checksum  # noqa: E402
from app.analysis.exercise.registry import (  # noqa: E402
    DEMO_DEFINITION_SNAPSHOTS,
    canonical_json,
    configuration_hash,
    definition_from_snapshot,
)


def _mutate(base: dict[str, Any], path: str, value: Any) -> dict[str, Any]:
    """path 'a.b' 위치를 value로 바꾼다. value가 _DELETE면 키 삭제."""
    out = copy.deepcopy(base)
    *parents, last = path.split(".")
    cur = out
    for k in parents:
        cur = cur[k]
    if value is _DELETE:
        del cur[last]
    else:
        cur[last] = value
    return out


_DELETE = object()

# (이름, 기준 운동, 경로, 값) — 판정은 Python registry가 실제로 내린 결과(valid)를 기록한다
VALIDATION_MUTATIONS: list[tuple[str, str, str, Any]] = [
    ("thresholds_reordered", "ELBOW_FLEXION_EXTENSION", "lowerExitThreshold", 200.0),
    ("upper_below_lower", "ELBOW_FLEXION_EXTENSION", "upperExitThreshold", 5.0),
    ("unknown_top_key", "ELBOW_FLEXION_EXTENSION", "score", 1),
    ("unknown_smoothing_key", "ELBOW_FLEXION_EXTENSION", "smoothing.extra", 1),
    ("missing_key", "ELBOW_FLEXION_EXTENSION", "minDwellMs", _DELETE),
    ("wrong_metric", "ELBOW_FLEXION_EXTENSION", "primaryMetric", "KNEE_FLEXION_PROXY_DEG"),
    ("wrong_convention", "LATERAL_ARM_RAISE", "angleConvention", "FLEXION_PROXY_180_MINUS_INTERIOR"),
    ("wrong_landmarks", "ELBOW_FLEXION_EXTENSION", "requiredLandmarks.LEFT", [11, 13, 16]),
    ("bad_view", "ELBOW_FLEXION_EXTENSION", "supportedCaptureViews.LEFT", ["UNKNOWN"]),
    ("empty_sides", "ELBOW_FLEXION_EXTENSION", "supportedSides", []),
    ("even_median_window", "KNEE_FLEXION_EXTENSION", "smoothing.medianWindow", 4),
    ("sg_fallback", "KNEE_FLEXION_EXTENSION", "smoothing.fallback", "SAVITZKY_GOLAY"),
    ("coverage_zero", "KNEE_FLEXION_EXTENSION", "minObservationCoverage", 0.0),
    ("amplitude_too_big", "KNEE_FLEXION_EXTENSION", "minAmplitudeDeg", 500.0),
    ("dtw_window_ratio", "LATERAL_ARM_RAISE", "dtw.windowRatio", 1.5),
    ("rule_not_bool", "LATERAL_ARM_RAISE", "referenceCompatibilityRules.requireSameBodySide", 1),
    ("bool_as_number", "LATERAL_ARM_RAISE", "minDwellMs", True),
    ("string_number", "LATERAL_ARM_RAISE", "minDwellMs", "120"),
    ("interp_ge_gap", "LATERAL_ARM_RAISE", "maxInterpolationGapMs", 100000.0),
    ("bad_source", "LATERAL_ARM_RAISE", "thresholdSource", "CLINICAL_STANDARD"),
    ("bad_schema", "LATERAL_ARM_RAISE", "schemaVersion", "9.9"),
    ("therapist_source_ok", "ELBOW_FLEXION_EXTENSION", "thresholdSource", "THERAPIST_DEFINED_CONFIG"),
    ("dwell_changed_ok", "KNEE_FLEXION_EXTENSION", "minDwellMs", 150.0),
    ("version_changed_ok", "LATERAL_ARM_RAISE", "analysisDefinitionVersion", "demo-2.0.0"),
]


def validation_cases() -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for name, base, path, value in VALIDATION_MUTATIONS:
        cfg = _mutate(DEMO_DEFINITION_SNAPSHOTS[base], path, value)
        try:
            definition_from_snapshot(cfg)
            valid = True
        except ExerciseAnalysisError:
            valid = False
        out.append({"name": name, "valid": valid, "config": cfg})
    for k, v in sorted(DEMO_DEFINITION_SNAPSHOTS.items()):
        out.append({"name": f"demo_{k}", "valid": True, "config": v})
    return out


CANONICAL_CASES: list[Any] = [
    {"b": 1.0, "a": [1, 2.5, {"z": True, "y": None}]},
    {
        "small": 1e-5,
        "tiny": 1.5e-7,
        "safeBig": 9007199254740991.0,
        "exp": 2.5e-10,
        "neg": -0.25,
        "third": 0.30000000000000004,
    },
    {"한글": "값", "quote": 'a"b\\c', "nl": "x\ny", "ctrl": "\u0001"},
    [],
    {},
]


def deterministic_files() -> dict[Path, str]:
    defs = {
        "description": "DEMO_ENGINEERING_CONFIG — 엔지니어링 설정값(임상 기준·치료 목표 아님). "
        "Generated from apps/ai-server/app/analysis/exercise/registry.py — do not edit by hand.",
        "definitions": [
            {"exerciseType": k, "configurationHash": configuration_hash(v), "config": v}
            for k, v in sorted(DEMO_DEFINITION_SNAPSHOTS.items())
        ],
    }
    cases = {
        "description": "canonical JSON(정렬 키·공백 없음·ECMAScript 숫자 표기) + SHA-256 — Python·TS 동일성 Fixture",
        "cases": [
            {
                "value": c,
                "canonical": canonical_json(c),
                "sha256": hashlib.sha256(canonical_json(c).encode("utf-8")).hexdigest(),
            }
            for c in CANONICAL_CASES
        ]
        + [
            {
                "value": v,
                "canonical": canonical_json(v),
                "sha256": configuration_hash(v),
            }
            for _, v in sorted(DEMO_DEFINITION_SNAPSHOTS.items())
        ],
    }
    validation = {
        "description": "분석 정의 검증 판정(Python registry.definition_from_snapshot 결과) — TS validateExerciseDefinitionConfig 동일성 Fixture",
        "cases": validation_cases(),
        "referenceChecksums": [
            {"angleMetric": m, "samples": smp, "samplingIntervalMs": dt, "checksum": reference_checksum(m, smp, dt)}
            for m, smp, dt in [
                ("ELBOW_FLEXION_PROXY_DEG", [10.0, 45.5, 120.0, 45.5, 10.0], 50.0),
                ("KNEE_FLEXION_PROXY_DEG", [90.0, 0.00001, 1e-7, 90.0], 33.333),
            ]
        ],
    }
    render = lambda o: json.dumps(o, indent=2, ensure_ascii=False) + "\n"  # noqa: E731
    return {
        CONTRACTS / "fixtures" / "exercise-definition-validation.json": render(validation),
        CONTRACTS / "exercise-demo-definitions.json": render(defs),
        CONTRACTS / "fixtures" / "exercise-canonical-hash.json": render(cases),
    }


def engine_fixtures() -> dict[Path, str]:
    from app.core.config import Settings
    from app.engines.exercise_motion import ExerciseJob, ExerciseMotionAnalysisEngine
    from app.schemas.exercise_motion import ExerciseMotionAnalysisInput
    from tests.exercise_fixtures import exercise_input, motion_frames, reference_snapshot, rep_profile
    from tests.posture_fixtures import gz_chunks

    ex = "ELBOW_FLEXION_EXTENSION"
    prof = rep_profile(10, 120, rest_ms=800, up_ms=800, hold_ms=300, down_ms=800)
    frames = motion_frames(ex, "LEFT", prof, n=int((prof.period + 800) / 100.0), fps=10.0)
    chunks = gz_chunks(frames, per_batch=40)
    org = "01940000-0000-7000-8000-000000000001"
    from tests.exercise_fixtures import SESSION

    refs = []
    for seq, data in chunks:
        digest = hashlib.sha256(data).hexdigest()
        refs.append(
            {
                "bucket": "remove-private",
                "key": f"organizations/{org}/motion-sessions/{SESSION}/chunks/"
                f"{seq:06d}-01940000-0000-7000-8000-{seq:012d}-{digest[:12]}.json.gz",
                "sizeBytes": len(data),
                "sha256": digest,
                "sequenceNumber": seq,
            }
        )
    ref = reference_snapshot(ex, "LEFT", interval_ms=100.0)
    payload_in = exercise_input(ex, "LEFT", refs, reference=ref)
    inp = ExerciseMotionAnalysisInput.model_validate(payload_in)
    out = ExerciseMotionAnalysisEngine(Settings()).run(ExerciseJob(inp, chunks), None).exercise_motion
    assert out is not None
    out = json.loads(json.dumps(out))
    out["processingTimeMs"] = 1.0
    out["stageTimingsMs"] = {k: 0.1 for k in sorted(out["stageTimingsMs"])}
    _ = gzip  # chunk 바이트는 저장하지 않는다(참조만)

    synthetic = "합성 좌표(수학적으로 만든 팔꿈치 굽힘 1회)로 실제 엔진을 실행한 결과 — 실제 환자·MediaPipe 결과 아님"
    valid = {
        "exercise-motion-analysis-input.json": {
            "model": "ExerciseMotionAnalysisInput",
            "reason": synthetic,
            "payload": payload_in,
        },
        "exercise-motion-analysis-output.json": {
            "model": "ExerciseMotionAnalysisOutput",
            "reason": synthetic,
            "payload": out,
        },
    }

    def mutate(base: dict, fn) -> dict:  # type: ignore[no-untyped-def]
        p = copy.deepcopy(base)
        fn(p)
        return p

    invalid = {
        "exercise-output-score-field.json": ("ExerciseMotionAnalysisOutput", "정의되지 않은 점수 필드 거부", True,
                                             mutate(out, lambda p: p.__setitem__("score", 87))),
        "exercise-output-normal-status.json": ("ExerciseMotionAnalysisOutput", "정상/비정상 판정 상태값 거부", True,
                                               mutate(out, lambda p: p.__setitem__("qualityStatus", "NORMAL"))),
        "exercise-output-negative-count.json": ("ExerciseMotionAnalysisOutput", "음수 반복 수 거부", True,
                                                mutate(out, lambda p: p["repetitionSummary"].__setitem__("repetitionCount", -1))),
        "exercise-output-wrong-analysis-source.json": ("ExerciseMotionAnalysisOutput", "분석 주체는 SERVER_GEOMETRY만 허용", True,
                                                       mutate(out, lambda p: p.__setitem__("analysisSource", "CLIENT_MODEL"))),
        "exercise-input-external-url.json": ("ExerciseMotionAnalysisInput", "외부 URL chunk 키 거부", True,
                                             mutate(payload_in, lambda p: p["chunks"][0].__setitem__("key", "https://example.com/x.json.gz"))),
        "exercise-input-unknown-exercise.json": ("ExerciseMotionAnalysisInput", "지원하지 않는 운동 유형 거부", True,
                                                 mutate(payload_in, lambda p: p.__setitem__("exerciseType", "SQUAT"))),
        "exercise-input-reference-angle-over-180.json": ("ExerciseMotionAnalysisInput", "Reference 각도 범위(0~180) 위반 거부", True,
                                                         mutate(payload_in, lambda p: p["reference"]["samples"].__setitem__(0, 190.0))),
    }  # fmt: skip
    render = lambda o: json.dumps(o, indent=2, ensure_ascii=False) + "\n"  # noqa: E731
    files = {CONTRACTS / "fixtures" / "valid" / name: render(v) for name, v in valid.items()}
    for name, (model, reason, detectable, payload) in invalid.items():
        files[CONTRACTS / "fixtures" / "invalid" / name] = render(
            {"model": model, "reason": reason, "schemaDetectable": detectable, "payload": payload}
        )
    return files


def main() -> int:
    if "--engine" in sys.argv:
        files = engine_fixtures()
    else:
        files = deterministic_files()
    if "--check" in sys.argv:
        stale = [p for p, c in files.items() if not p.exists() or p.read_text(encoding="utf-8") != c]
        if stale:
            for p in stale:
                print(f"[exercise] {p.relative_to(ROOT)} is out of date. Run scripts/export_exercise_fixtures.py")
            return 1
        print("[exercise] fixtures up to date")
        return 0
    for p, c in files.items():
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(c, encoding="utf-8", newline="\n")
        print(f"[exercise] wrote {p.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
