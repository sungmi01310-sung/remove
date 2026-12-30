"""Feature: 종횡비 보정·평행 이동·Scale 정규화·좌우 반전·각도·속도·순서·Mask·Label 미사용·학습/추론 동일성."""

from __future__ import annotations

import copy
import inspect
import math

import numpy as np
import pytest

from app.analysis.exercise.joint_angles import interior_angle_deg
from app.ml.exercise_classification.constants import ANGLES, JOINT_FLIP_PERMUTATION, JOINTS
from app.ml.exercise_classification.features import compute_frame_features
from app.ml.exercise_classification.normalization import Normalizer
from app.ml.exercise_classification.pipeline import prepare_session
from app.ml.exercise_classification.sequences import assemble, feature_names, feature_schema, make_windows, to_grid
from tests.ml.conftest import make_recording
from training.exercise_classification.data.augmentation import augment_recording
from training.exercise_classification.data.build import as_window_batch, build_split, recording_windows
from training.exercise_classification.data.recordings import to_frame_arrays


def _frames_from_points(points: dict[int, tuple[float, float]], w: float, h: float, n: int = 3) -> list[dict]:
    lm = [[0.5, 0.5, 0.0, 0.99, 0.99] for _ in range(33)]
    for k, (x, y) in points.items():
        lm[k] = [x, y, 0.0, 0.99, 0.99]
    return [
        {
            "frameIndex": i,
            "relativeTimeMs": i * 100.0,
            "frameWidth": w,
            "frameHeight": h,
            "detectedPoseCount": 1,
            "normalized": copy.deepcopy(lm),
            "world": None,
        }
        for i in range(n)
    ]


BASE = {
    11: (0.55, 0.30),
    12: (0.45, 0.30),
    13: (0.58, 0.45),
    14: (0.42, 0.45),
    15: (0.60, 0.58),
    16: (0.40, 0.58),
    23: (0.54, 0.60),
    24: (0.46, 0.60),
    25: (0.54, 0.75),
    26: (0.46, 0.75),
    27: (0.54, 0.90),
    28: (0.46, 0.90),
}


def _ff(points: dict, w: float = 1280, h: float = 720):  # type: ignore[no-untyped-def]
    return compute_frame_features(to_frame_arrays({"frames": _frames_from_points(points, w, h)}))


def test_feature_schema_order_and_dimension() -> None:
    names = feature_names("FULL")
    assert len(names) == 24 + 6 + 24 + 6 + 12 + 6 == 78
    assert (
        names[:2] == ["L_SHOULDER_X", "L_SHOULDER_Y"]
        and names[24] == "L_ELBOW_FLEXION_PROXY"
        and names[-1] == "R_SHOULDER_ELEVATION_PROXY_VALID"
    )
    assert (
        len(feature_names("COORDS")) == 24
        and len(feature_names("ANGLES")) == 6
        and len(feature_names("COORDS_ANGLES")) == 30
    )
    s1, s2 = feature_schema("FULL"), feature_schema("FULL")
    assert s1["schemaHash"] == s2["schemaHash"] and feature_schema("COORDS")["schemaHash"] != s1["schemaHash"]


def test_hip_centered_torso_scaled_coordinates_with_aspect_correction() -> None:
    w, h = 1280, 720
    ff = _ff(BASE, w, h)
    hip = np.array([(0.54 + 0.46) / 2 * w, -0.60 * h])
    sh = np.array([(0.55 + 0.45) / 2 * w, -0.30 * h])
    torso = np.linalg.norm(sh - hip)
    expect = (np.array([0.58 * w, -0.45 * h]) - hip) / torso
    assert np.allclose(ff.coords[0, 2], expect)  # L_ELBOW
    assert ff.reference_valid.all()


def test_translation_and_uniform_scale_invariance() -> None:
    a = _ff(BASE)
    shifted = {k: (x + 0.05, y - 0.04) for k, (x, y) in BASE.items()}
    b = _ff(shifted)
    assert np.allclose(a.coords, b.coords, atol=1e-9) and np.allclose(a.angles, b.angles, atol=1e-9)
    scaled = {k: (0.5 + (x - 0.5) * 0.8, 0.5 + (y - 0.5) * 0.8) for k, (x, y) in BASE.items()}
    c = _ff(scaled)
    assert np.allclose(a.coords, c.coords, atol=1e-9) and np.allclose(a.angles, c.angles, atol=1e-9)


def test_aspect_ratio_matters_before_normalization() -> None:
    """정규화 좌표를 그대로 쓰지 않음: 같은 normalized 좌표라도 화면 비율이 다르면 각도가 달라진다."""
    a = _ff(BASE, 1280, 720)
    b = _ff(BASE, 720, 720)
    assert not np.allclose(a.angles[0], b.angles[0])


def test_angle_features_match_step10_definition() -> None:
    w, h = 1280, 720
    ff = _ff(BASE, w, h)
    cart = {k: (x * w, -y * h) for k, (x, y) in BASE.items()}
    for k, (_n, (a, b, c), conv) in enumerate(ANGLES):
        ang = interior_angle_deg(cart[a], cart[b], cart[c])
        expected = 180 - ang if conv == "FLEXION_PROXY_180_MINUS_INTERIOR" else ang
        assert math.isclose(ff.angles[0, k], expected, abs_tol=1e-9)


def test_missing_and_low_visibility_landmarks_are_masked_not_zero() -> None:
    frames = _frames_from_points(BASE, 1280, 720)
    for f in frames:
        f["normalized"][15][3] = 0.1  # 왼손목 저가시성
    ff = compute_frame_features(to_frame_arrays({"frames": frames}))
    j = [n for n, _ in JOINTS].index("L_WRIST")
    assert not ff.joint_valid[:, j].any() and np.isnan(ff.coords[:, j]).all()
    assert not ff.angle_valid[:, 0].any()  # 왼팔꿈치 각도(11-13-15) 측정 불가
    assert ff.angle_valid[:, 1].all()


def test_reference_invalid_when_no_hip_visible() -> None:
    frames = _frames_from_points(BASE, 1280, 720)
    for f in frames:
        f["normalized"][23][3] = 0.1
        f["normalized"][24][3] = 0.1
    ff = compute_frame_features(to_frame_arrays({"frames": frames}))
    assert not ff.reference_valid.any() and not ff.joint_valid.any()


def test_horizontal_flip_swaps_left_right_landmarks_and_side_metadata() -> None:
    rec = make_recording(view="LEFT_SIDE")
    cfg = {"horizontalFlip": {"enabled": True, "probability": 1.0}}
    flipped = augment_recording(rec, cfg, np.random.default_rng(0), 1)
    assert flipped["captureView"] == "RIGHT_SIDE" and flipped["parentSampleId"] == rec["parentSampleId"]
    a = compute_frame_features(to_frame_arrays(rec))
    b = compute_frame_features(to_frame_arrays(flipped))
    ok = a.reference_valid & b.reference_valid
    # 반전 후 좌표 = (−x, y)이고 좌우 관절이 교환됨 → 원래 왼쪽 관절 값 = 반전 후 오른쪽 관절 값의 x 부호 반대
    perm = list(JOINT_FLIP_PERMUTATION)
    ja = a.coords[ok]
    jb = b.coords[ok][:, perm]
    both = a.joint_valid[ok] & b.joint_valid[ok][:, perm]
    assert np.allclose(ja[both][:, 0], -jb[both][:, 0], atol=1e-4) and np.allclose(
        ja[both][:, 1], jb[both][:, 1], atol=1e-4
    )
    # 각도도 좌우가 교환된다
    va = a.angle_valid[ok] & b.angle_valid[ok][:, [1, 0, 3, 2, 5, 4]]
    assert np.allclose(a.angles[ok][va], b.angles[ok][:, [1, 0, 3, 2, 5, 4]][va], atol=1e-3)


def test_velocity_is_recomputed_after_time_scaling() -> None:
    rec = make_recording(seed=5)
    slow = augment_recording(
        rec, {"timeScale": {"enabled": True, "probability": 1.0, "maxRatio": 0.0001}}, np.random.default_rng(0), 1
    )
    for f in slow["frames"]:
        f["relativeTimeMs"] = round(f["relativeTimeMs"] * 2.0, 3)  # 정확히 2배 느리게
    a = make_windows(to_grid(compute_frame_features(to_frame_arrays(rec))))
    b = make_windows(to_grid(compute_frame_features(to_frame_arrays(slow))))
    va = np.nanmax(np.abs(np.where(a.valid["angular_velocity"], a.blocks["angular_velocity"], np.nan)))
    vb = np.nanmax(np.abs(np.where(b.valid["angular_velocity"], b.blocks["angular_velocity"], np.nan)))
    assert vb < va * 0.75  # 같은 동작을 느리게 하면 각속도가 작아짐(재계산됨)


def test_windows_do_not_cross_long_gaps_and_short_gaps_are_interpolated() -> None:
    rec = make_recording(seed=7, duration=14.0)
    frames = rec["frames"]
    cut = [f for f in frames if not (6000 <= f["relativeTimeMs"] <= 7000)]  # 1초 공백 → 구간 분리
    rec2 = {**rec, "frames": cut}
    segs = to_grid(compute_frame_features(to_frame_arrays(rec2)))
    assert len(segs) == 2
    wb = make_windows(segs)
    for s, e in zip(wb.start_ms, wb.end_ms, strict=True):
        assert not (s < 6000 < e and s < 7000 < e)


def test_feature_builder_never_receives_label() -> None:
    assert "label" not in inspect.signature(compute_frame_features).parameters
    assert "label" not in inspect.signature(prepare_session).parameters
    rec = make_recording(seed=9)
    other = {**rec, "label": "IDLE", "subtype": "STAND_STILL", "sampleId": "x"}
    a, b = recording_windows(rec, {}), recording_windows(other, {})
    xa, _ = assemble(a, "FULL")
    xb, _ = assemble(b, "FULL")
    assert np.array_equal(np.nan_to_num(xa), np.nan_to_num(xb))  # 라벨을 바꿔도 Feature 동일


def test_training_and_inference_paths_produce_identical_tensors(use_root) -> None:  # type: ignore[no-untyped-def]
    from training.exercise_classification.data.manifest import load_manifest, load_sample

    m = load_manifest("test-v0.0.1")
    s = next(x for x in m["samples"] if x["label"] == "LATERAL_ARM_RAISE")
    sw = build_split(m, [s["sampleId"]], "validation", {})
    names = feature_names("FULL")
    x_raw, v = assemble(as_window_batch(sw), "FULL")
    norm = Normalizer.fit(x_raw, v, names)
    x_train = norm.apply(x_raw, v)
    prep = prepare_session(to_frame_arrays(load_sample(m, s)), "FULL", norm, {})
    # 추론 경로의 Window 중 학습에 쓰인 것(Transition 제외)과 같은 시작 시각의 값이 같다
    starts = [prep.windows.start_ms[i] for i in prep.accepted_index]
    for k, meta in enumerate(sw.meta):
        j = starts.index(meta["windowStartMs"])
        assert np.array_equal(prep.x[j], x_train[k])


def test_normalizer_refuses_non_train_fit() -> None:
    x = np.zeros((2, 3, 2))
    with pytest.raises(ValueError):
        Normalizer.fit(x, np.ones_like(x, dtype=bool), ["A", "B"], fitted_on="VALIDATION")
    n = Normalizer.fit(np.arange(12, dtype=float).reshape(2, 3, 2), np.ones((2, 3, 2), dtype=bool), ["A", "B_VALID"])
    assert n.mean[1] == 0.0 and n.std[1] == 1.0  # Mask Feature는 표준화하지 않음
    j = n.to_json()
    assert Normalizer.from_json(j) == n
    j["mean"][0] = 99
    with pytest.raises(ValueError):
        Normalizer.from_json(j)
