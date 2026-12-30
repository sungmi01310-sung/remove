"""STEP 12 보행 엔진 — Synthetic Landmark Sequence 시나리오(문서 92). 실제 사람 보행 검증이 아니다."""

from __future__ import annotations

import json

import numpy as np
import pytest

from app.analysis.gait.synthetic import SyntheticGaitConfig as C
from tests.gait_fixtures import accepted, req, run


def _timing_errors(r: dict, g, event_type: str, truth_type: str, side: str) -> list[float]:
    gt = [e["tMs"] for e in g.truth if e["eventType"] == truth_type and e["side"] == side]
    return [min((p["timestampMs"] - x for x in gt), key=abs) for p in accepted(r, event_type, side)]


def test_base_walk_detects_alternating_events_within_proxy_offset() -> None:
    r, g = run()
    assert r["qualityStatus"] == "VALID"
    assert r["directionSummary"]["status"] == "DIRECTION_CONFIRMED"
    st = r["stepSummary"]
    assert st["estimatedStepCount"] == st["observedContactCount"] > 10
    assert abs(st["leftObservedContactCount"] - st["rightObservedContactCount"]) <= 1
    # Proxy 정의상 실제 접지보다 약간 이르고(IC) 이탈보다 약간 늦다(FO) — 크기를 고정 범위로 확인
    for side in ("LEFT", "RIGHT"):
        ic = _timing_errors(r, g, "INITIAL_CONTACT_PROXY", "INITIAL_CONTACT", side)
        foe = _timing_errors(r, g, "FOOT_OFF_PROXY", "FOOT_OFF", side)
        assert ic and all(-120 <= e <= 0 for e in ic)
        assert foe and all(0 <= e <= 120 for e in foe)
    cad = r["cadenceSummary"]["value"]
    assert cad == pytest.approx(2 * 60 / 1.1, rel=0.03)  # Synthetic Stride 1.1 s → 109 steps/min
    assert r["strideSummary"]["bySide"]["LEFT"]["medianStrideTimeMs"] == pytest.approx(1100, abs=15)
    assert r["waveformSummary"]["knee"]["LEFT"]["cycleCount"] >= 3
    assert len(r["waveformSummary"]["knee"]["LEFT"]["median"]) == 101


def test_stationary_produces_no_events_and_null_step_count() -> None:  # 시나리오 02
    r, _ = run(C(stationary_spans_ms=((0, 9000),)))
    assert r["events"] == [] and r["stepSummary"]["estimatedStepCount"] is None
    assert r["qualityStatus"] == "INSUFFICIENT_DATA" and "STATIONARY" in r["qualityFlags"]


def test_constant_alternation_step_time() -> None:  # 시나리오 03
    r, _ = run()
    valid = [s for s in r["stepIntervals"] if s["valid"]]
    assert valid and all(s["durationMs"] == pytest.approx(550, abs=20) for s in valid)


def test_asymmetric_step_times_produce_signed_symmetry_index() -> None:
    r, _ = run(C(left_step_fraction=0.55))
    s = next(x for x in r["symmetrySummary"] if x["metric"] == "STEP_TIME_MS")
    assert s["left"] < s["right"]  # LEFT_STEP_TIME = R→L(0.45T) < RIGHT_STEP_TIME = L→R(0.55T)
    assert s["symmetryIndexPercent"] == pytest.approx(-20.0, abs=3.0)


def test_long_frame_gap_splits_segments() -> None:  # 시나리오 11
    r, _ = run(C(missing_spans_ms=((3000, 3800),)))
    valid = [s for s in r["walkingSegments"] if s["label"] == "VALID_WALKING_SEGMENT"]
    assert len(valid) == 2
    assert all(not (3000 < s["startMs"] < 3800 and s["endMs"] > 3800) for s in valid)
    assert all(s["walkingSegmentId"] in (0, 1) for s in r["stepIntervals"])
    assert not any(s["startMs"] < 3000 < s["endMs"] for s in r["stepIntervals"])


def test_mirrored_image_keeps_anatomical_sides() -> None:  # 시나리오 12
    a, _ = run()
    b, _ = run(C(mirror_x=True), req(direction="IMAGE_RIGHT_TO_LEFT", mirrored=True))
    ea = [(e["eventType"], e["bodySide"], e["timestampMs"]) for e in accepted(a)]
    eb = [(e["eventType"], e["bodySide"], e["timestampMs"]) for e in accepted(b)]
    assert ea == eb
    assert "MIRRORED_PREVIEW_NOT_USED_FOR_MEASUREMENT" in b["qualityFlags"]


def test_turn_splits_walking_and_limits_result() -> None:  # 시나리오 13
    r, _ = run(C(turn_at_s=4.0))
    assert r["directionSummary"]["status"] == "TURN_DETECTED"
    labels = [s["label"] for s in r["walkingSegments"]]
    assert "TURNING" in labels and "VALID_WALKING_SEGMENT" in labels
    assert r["qualityStatus"] == "LIMITED"
    assert all(e["timestampMs"] < 4300 for e in accepted(r))


def test_no_centimeter_metrics_returned() -> None:  # 시나리오 15
    r, _ = run()
    text = json.dumps(r)
    for banned in ('STEP_LENGTH_CM": ', 'WALKING_SPEED_MPS": '):
        assert banned not in text
    codes = {m["code"] for m in r["metrics"]}
    assert not codes & {"STEP_LENGTH_CM", "STRIDE_LENGTH_CM", "WALKING_SPEED_MPS"}
    reg = {m["code"]: m for m in r["metricRegistry"]}
    assert reg["STEP_LENGTH_CM"]["enabled"] is False and reg["WALKING_SPEED_MPS"]["enabled"] is False
    assert r["calibrationStatus"] == "UNCALIBRATED"
    assert r["displacementSummary"]["normalizedFootSeparationAtContact"]["unit"] == "BODY_SCALE_RATIO"


def test_low_observation_rate_not_rescued_by_resampling() -> None:  # 시나리오 16
    r, _ = run(C(fps=2.0))
    assert r["qualityStatus"] == "INSUFFICIENT_DATA"
    assert "LOW_OBSERVATION_RATE" in r["qualityFlags"] and r["events"] == []
    assert r["stepSummary"]["estimatedStepCount"] is None and r["cadenceSummary"]["value"] is None


def test_identical_input_reproduces_identical_numbers() -> None:  # 시나리오 19
    a, _ = run()
    b, _ = run()
    for k in ("processingTimeMs", "stageTimingsMs"):
        a.pop(k)
        b.pop(k)
    assert json.dumps(a, sort_keys=True) == json.dumps(b, sort_keys=True)


def test_insufficient_data_returns_null_not_zero() -> None:  # 시나리오 20
    r, _ = run(C(duration_s=1.5))
    assert r["qualityStatus"] == "INSUFFICIENT_DATA"
    assert r["stepSummary"]["estimatedStepCount"] is None
    assert r["cadenceSummary"]["value"] is None
    assert all(m["value"] is not None for m in r["metrics"])  # 값이 없는 Metric은 목록에 넣지 않음


@pytest.mark.parametrize(
    ("view", "direction", "mode", "flag"),
    [
        ("FRONT", "TOWARDS_CAMERA", "OVERGROUND", "UNSUPPORTED_CAPTURE_VIEW"),
        ("BACK", "AWAY_FROM_CAMERA", "OVERGROUND", "UNSUPPORTED_CAPTURE_VIEW"),
        ("LEFT_SIDE", "IMAGE_LEFT_TO_RIGHT", "TREADMILL", "UNSUPPORTED_WALKING_MODE"),
        ("LEFT_SIDE", "UNKNOWN", "OVERGROUND", "UNSUPPORTED_WALKING_DIRECTION"),
    ],
)
def test_unsupported_protocols(view: str, direction: str, mode: str, flag: str) -> None:
    r, _ = run(request=req(view, direction, mode))
    assert r["qualityStatus"] == "UNSUPPORTED_PROTOCOL" and flag in r["qualityFlags"] and r["events"] == []


def test_direction_mismatch_blocks_direction_dependent_metrics() -> None:
    r, _ = run(request=req(direction="IMAGE_RIGHT_TO_LEFT"))
    assert r["directionSummary"]["status"] == "DIRECTION_MISMATCH"
    assert r["qualityStatus"] == "INSUFFICIENT_DATA" and r["events"] == []


def test_one_foot_occluded_limits_comparison_but_keeps_other_metrics() -> None:
    r, _ = run(C(occlude_side="RIGHT", occlude_spans_ms=((0, 9000),)))
    assert "FOOT_OCCLUSION" in r["qualityFlags"] and "EVENT_SEQUENCE_MISMATCH" not in r["qualityFlags"]
    assert r["stepSummary"]["rightObservedContactCount"] == 0
    assert r["strideSummary"]["bySide"]["LEFT"]["medianStrideTimeMs"] is not None
    sym = next(x for x in r["symmetrySummary"] if x["metric"] == "STRIDE_TIME_MS")
    assert sym["status"] == "NOT_COMPARED"


def test_aspect_ratio_change_keeps_temporal_results() -> None:
    a, _ = run()
    b, _ = run(C(width=720, height=1280, torso_px=40))
    assert b["qualityStatus"] in ("VALID", "LIMITED")
    assert b["cadenceSummary"]["value"] == pytest.approx(a["cadenceSummary"]["value"], rel=0.03)


def test_noise_spikes_and_short_gaps_tolerated() -> None:
    for cfg in (
        C(noise_px=4.0),
        C(spike_rate=0.01),
        C(missing_spans_ms=((3000, 3080),)),
        C(stride_jitter=0.12),
        C(fps=15.0),
    ):
        r, _ = run(cfg)
        assert r["qualityStatus"] in ("VALID", "LIMITED")
        assert r["cadenceSummary"]["value"] == pytest.approx(109, rel=0.06)


def test_interpolated_only_peaks_not_accepted() -> None:
    r, _ = run()
    for e in accepted(r):
        assert e["supportingFrameIndices"], e  # 실제 관측 프레임 근거가 있어야 확정


def test_time_series_columns_aligned() -> None:
    r, g = run()
    ts = r["timeSeries"]
    n = g.frames.count
    for k, v in ts["frames"].items():
        assert len(v) == n, k
    for grid in ts["grids"]:
        assert all(len(grid[k]) == grid["length"] for k in grid if isinstance(grid[k], list))
    assert np.isfinite([x for x in ts["frames"]["leftHeelRelative"] if x is not None]).all()


# ── STEP 13 회귀: 프레임 부족(INSUFFICIENT_FRAMES)과 신체 기준점 없음(NO_BODY_REFERENCE) 구분 ──


def _truncated(n: int):  # type: ignore[no-untyped-def]
    from dataclasses import replace

    from app.analysis.gait.synthetic import generate

    f = generate(C()).frames
    return replace(
        f,
        relative_time_ms=f.relative_time_ms[:n],
        frame_index=f.frame_index[:n],
        segment_index=f.segment_index[:n],
        sequence_number=f.sequence_number[:n],
        frame_width=f.frame_width[:n],
        frame_height=f.frame_height[:n],
        detected=f.detected[:n],
        normalized=f.normalized[:n],
        world=f.world[:n],
    )


@pytest.mark.parametrize("n", [0, 1, 9])
def test_too_few_frames_reports_insufficient_frames_not_body_reference(n: int) -> None:
    from app.analysis.gait.engine import analyze_gait

    r = analyze_gait(_truncated(n), req(), input_artifact_hash="d" * 64)
    assert r["qualityStatus"] == "INSUFFICIENT_DATA"
    assert r["insufficientReasons"] == ["INSUFFICIENT_FRAMES"]
    assert "INSUFFICIENT_FRAMES" in r["qualityFlags"] and "MISSING_LANDMARKS" not in r["qualityFlags"]
    assert r["events"] == [] and r["stepSummary"]["estimatedStepCount"] is None


def test_minimum_frames_pass_the_frame_gate() -> None:
    from app.analysis.gait.engine import analyze_gait
    from app.analysis.gait.registry import DEFAULT_CONFIG

    r = analyze_gait(_truncated(DEFAULT_CONFIG.min_analysis_frames), req(), input_artifact_hash="d" * 64)
    # 프레임 게이트는 통과(다음 단계 기준 — 짧은 기록이라 보행 구간 부족으로 데이터 부족일 수 있으나 사유는 프레임 부족이 아님)
    assert "INSUFFICIENT_FRAMES" not in r["insufficientReasons"]
    assert "NO_BODY_REFERENCE" not in r["insufficientReasons"]


def test_enough_frames_without_hip_center_is_no_body_reference() -> None:
    import numpy as np

    from app.analysis.gait.constants import LEFT_HIP, RIGHT_HIP
    from app.analysis.gait.engine import analyze_gait

    f = _truncated(60)
    f.normalized[:, [LEFT_HIP, RIGHT_HIP], :] = np.nan  # 골반 Landmark 없음
    r = analyze_gait(f, req(), input_artifact_hash="d" * 64)
    assert r["qualityStatus"] == "NOT_ANALYZABLE"
    assert r["insufficientReasons"] == ["NO_BODY_REFERENCE"]
    assert "INSUFFICIENT_FRAMES" not in r["qualityFlags"]
