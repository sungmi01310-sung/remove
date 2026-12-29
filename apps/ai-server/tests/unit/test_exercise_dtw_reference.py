"""DTW(직접 구현) 손계산 Fixture·성질, Reference 체크섬·호환성, 분석 정의 검증·해시, 품질 판정."""

from __future__ import annotations

import copy
import json
from pathlib import Path

import numpy as np
import pytest

from app.analysis.exercise.dtw import (
    DtwInputError,
    accumulated_cost,
    accumulated_cost_loop,
    band_mask,
    cost_matrix,
    dtw,
)
from app.analysis.exercise.exceptions import InvalidExerciseConfiguration, ReferenceChecksumMismatch
from app.analysis.exercise.quality import decide_quality
from app.analysis.exercise.reference_motion import ReferenceMotion, compatibility, reference_checksum, verify_reference
from app.analysis.exercise.registry import (
    DEMO_DEFINITION_SNAPSHOTS,
    canonical_json,
    configuration_hash,
    definition_from_snapshot,
    demo_definition,
)
from tests.exercise_fixtures import reference_snapshot

REPO = Path(__file__).resolve().parents[4]

# ── DTW ──


def test_dtw_hand_computed_fixture() -> None:
    """ref [0,1,2], obs [0,2], scale 1:
    cost = |r_i − o_j| = [[0,2],[1,1],[2,0]]
    D(1,1)=0, D(2,1)=1, D(3,1)=3, D(1,2)=2, D(2,2)=1+min(0,1,2)=1, D(3,2)=0+min(1,1,3)=1
    역추적(대각 우선) → (0,0),(1,0),(2,1), raw 1, 정규화 1/3."""
    r = dtw(np.array([0.0, 1.0, 2.0]), np.array([0.0, 2.0]), feature_scale=1.0, window_ratio=1.0, max_length=10)
    assert r is not None
    assert r.raw_distance == pytest.approx(1.0)
    assert r.path == [(0, 0), (1, 0), (2, 1)]
    assert r.normalized_distance == pytest.approx(1.0 / 3.0)


def test_dtw_identical_sequences_have_zero_distance_and_diagonal_path() -> None:
    x = np.sin(np.linspace(0, 3, 40)) * 50
    r = dtw(x, x, feature_scale=90.0, window_ratio=0.1, max_length=600)
    assert r is not None and r.raw_distance == 0.0
    assert r.path == [(i, i) for i in range(40)]


def test_dtw_path_is_monotone_continuous_and_in_band() -> None:
    rng = np.random.default_rng(2)
    a, b = rng.normal(0, 30, 50), rng.normal(0, 30, 70)
    r = dtw(a, b, feature_scale=90.0, window_ratio=0.2, max_length=600)
    assert r is not None
    assert r.path[0] == (0, 0) and r.path[-1] == (49, 69)
    mask = band_mask(50, 70, 0.2)
    for (i0, j0), (i1, j1) in zip(r.path, r.path[1:], strict=False):
        assert (i1 - i0, j1 - j0) in ((1, 1), (1, 0), (0, 1))
    assert all(mask[i, j] for i, j in r.path)


def test_dtw_time_stretch_is_cheaper_than_euclidean_after_resampling() -> None:
    t = np.linspace(0, 1, 60)
    ref = 100 * np.sin(np.pi * t)
    slow = 100 * np.sin(np.pi * np.clip(t * 1.3 - 0.15, 0, 1))  # 시간 축 왜곡
    r = dtw(ref, slow, feature_scale=90.0, window_ratio=0.25, max_length=600)
    assert r is not None
    euclid = float(np.mean(np.abs(ref - slow) / 90.0))
    assert r.normalized_distance < euclid


def test_dtw_vectorized_equals_loop() -> None:
    rng = np.random.default_rng(9)
    a, b = rng.normal(0, 1, 37), rng.normal(0, 1, 53)
    c = cost_matrix(a, b, 1.0)
    m = band_mask(37, 53, 0.3)
    np.testing.assert_allclose(accumulated_cost(c, m), accumulated_cost_loop(c, m))


def test_dtw_input_errors_and_no_admissible_path() -> None:
    with pytest.raises(DtwInputError) as e:
        dtw(np.array([]), np.array([1.0]), feature_scale=1.0, window_ratio=0.2, max_length=10)
    assert e.value.code == "EMPTY_REFERENCE"
    with pytest.raises(DtwInputError) as e:
        dtw(np.ones(3), np.array([1.0, np.nan]), feature_scale=1.0, window_ratio=0.2, max_length=10)
    assert e.value.code == "NON_FINITE_OBSERVED"
    with pytest.raises(DtwInputError) as e:
        dtw(np.ones(11), np.ones(3), feature_scale=1.0, window_ratio=0.2, max_length=10)
    assert e.value.code == "REFERENCE_TOO_LONG"
    with pytest.raises(DtwInputError):
        dtw(np.ones(3), np.ones(3), feature_scale=0.0, window_ratio=0.2, max_length=10)
    # 띠가 매우 좁으면 길이 차이가 큰 두 시퀀스 사이에 허용 경로가 없을 수 있다 → None(비교 불가)
    # ratio 0, 길이 2×40 → 허용 셀은 (0,0)과 (1,39)뿐이라 연속 경로가 없다
    assert dtw(np.ones(2), np.ones(40), feature_scale=1.0, window_ratio=0.0, max_length=100) is None


# ── Reference ──


def _ref(**over) -> ReferenceMotion:
    s = reference_snapshot("ELBOW_FLEXION_EXTENSION", "LEFT")
    s.update(over)
    return ReferenceMotion(
        reference_id=s["referenceId"],
        reference_version=s["referenceVersion"],
        exercise_type=s["exerciseType"],
        exercise_definition_version=s["exerciseDefinitionVersion"],
        body_side=s["bodySide"],
        capture_view=s["captureView"],
        coordinate_system=s["coordinateSystem"],
        angle_convention=s["angleConvention"],
        angle_metric=s["angleMetric"],
        sampling_interval_ms=s["samplingIntervalMs"],
        samples=tuple(s["samples"]),
        smoothing_config=s["smoothingConfig"],
        algorithm_version=s["algorithmVersion"],
        source=s["source"],
        checksum=s["checksum"],
        approval_status=s["approvalStatus"],
    )


def test_reference_checksum_detects_tampering() -> None:
    ref = _ref()
    verify_reference(ref)
    tampered = _ref(samples=[*ref.samples[:-1], ref.samples[-1] + 1.0])
    with pytest.raises(ReferenceChecksumMismatch):
        verify_reference(tampered)


def test_reference_compatibility_reasons() -> None:
    d = demo_definition("ELBOW_FLEXION_EXTENSION")
    assert compatibility(_ref(), d, body_side="LEFT", capture_view="LEFT_SIDE") == []
    # 측면은 기본 규칙상 달라도 됨(requireSameBodySide=false), 촬영 방향은 같아야 함
    assert compatibility(_ref(), d, body_side="RIGHT", capture_view="LEFT_SIDE") == []
    assert "DIFFERENT_CAPTURE_VIEW" in compatibility(_ref(), d, body_side="LEFT", capture_view="RIGHT_SIDE")
    assert "REFERENCE_NOT_APPROVED" in compatibility(
        _ref(approvalStatus="PENDING"), d, body_side="LEFT", capture_view="LEFT_SIDE"
    )
    knee = demo_definition("KNEE_FLEXION_EXTENSION")
    reasons = compatibility(_ref(), knee, body_side="LEFT", capture_view="LEFT_SIDE")
    assert {"DIFFERENT_EXERCISE_TYPE", "DIFFERENT_ANGLE_METRIC"} <= set(reasons)


# ── 분석 정의 ──


def test_canonical_json_and_hash_are_order_independent_and_match_fixture() -> None:
    a = {"b": 1.0, "a": [1, 2.5, {"z": True, "y": None}]}
    b = {"a": [1, 2.5, {"y": None, "z": True}], "b": 1}
    assert canonical_json(a) == canonical_json(b) == '{"a":[1,2.5,{"y":null,"z":true}],"b":1}'
    fx = REPO / "packages/shared-types/contracts/fixtures/exercise-canonical-hash.json"
    if fx.exists():  # TS와 같은 규칙인지 공용 Fixture로 확인(파일은 shared-types 단계에서 생성)
        data = json.loads(fx.read_text(encoding="utf-8"))
        for case in data["cases"]:
            assert canonical_json(case["value"]) == case["canonical"]
            assert configuration_hash(case["value"]) == case["sha256"]


@pytest.mark.parametrize("exercise", sorted(DEMO_DEFINITION_SNAPSHOTS))
def test_demo_definitions_are_valid_and_roundtrip(exercise: str) -> None:
    snap = DEMO_DEFINITION_SNAPSHOTS[exercise]
    d = definition_from_snapshot(copy.deepcopy(snap))
    assert d.to_snapshot() == json.loads(json.dumps(snap))
    assert d.threshold_source == "DEMO_ENGINEERING_CONFIG"
    se, sx, tx, te = d.excursion_thresholds()
    assert se < sx < tx < te


@pytest.mark.parametrize(
    "patch",
    [
        {"lowerExitThreshold": 25},  # lowerEnter(30) < lowerExit 위반
        {"upperEnterThreshold": 200},
        {"minAmplitudeDeg": 0},
        {"minRepDurationMs": 20000},
        {"minObservationCoverage": 1.5},
        {"maxInterpolationGapMs": 900},  # ≥ maxFrameGap
        {"unknownField": 1},
        {"motionDirection": "SIDEWAYS"},
        {
            "smoothing": {
                "method": "SAVITZKY_GOLAY",
                "windowMs": 300,
                "polyOrder": 2,
                "resampleIntervalMs": 33,
                "medianWindow": 4,
                "emaTauMs": 120,
                "fallback": "MEDIAN",
            }
        },
    ],
)
def test_invalid_definitions_are_rejected(patch: dict) -> None:
    snap = {**copy.deepcopy(DEMO_DEFINITION_SNAPSHOTS["ELBOW_FLEXION_EXTENSION"]), **patch}
    with pytest.raises(InvalidExerciseConfiguration):
        definition_from_snapshot(snap)


def test_reference_checksum_is_canonical() -> None:
    assert reference_checksum("M", [1.0, 2.5], 50.0) == reference_checksum("M", [1, 2.5], 50)


# ── 품질 판정 ──


@pytest.mark.parametrize(
    ("kw", "expected"),
    [
        ({"valid_frames": 0}, "NOT_ANALYZABLE"),
        ({"protocol_supported": False}, "UNSUPPORTED_PROTOCOL"),
        ({"analyzable_segments": 0}, "INSUFFICIENT_DATA"),
        ({"observation_coverage": 0.2}, "INSUFFICIENT_DATA"),
        ({"observation_coverage": 0.6}, "LIMITED"),
        ({"flags": {"CAPTURE_PROTOCOL_MISMATCH"}}, "LIMITED"),
        ({}, "VALID"),
    ],
)
def test_quality_decision_order(kw: dict, expected: str) -> None:
    base = {
        "protocol_supported": True,
        "valid_frames": 100,
        "observation_coverage": 0.95,
        "analyzable_segments": 1,
        "min_observation_coverage": 0.7,
        "flags": {"CAMERA_ROLL_UNVERIFIED"},
    }
    base.update(kw)
    assert decide_quality(**base) == expected


def test_shared_exercise_fixtures_are_up_to_date() -> None:
    """정의 스냅샷·canonical 해시 Fixture(TS·seed가 읽음)가 Python 정의와 같은지 확인."""
    import subprocess
    import sys

    script = Path(__file__).resolve().parents[2] / "scripts" / "export_exercise_fixtures.py"
    result = subprocess.run([sys.executable, str(script), "--check"], capture_output=True, text=True, check=False)  # noqa: S603
    assert result.returncode == 0, result.stdout + result.stderr
