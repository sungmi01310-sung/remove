"""Exercise Motion Analysis Engine — 저장된 STEP 08 좌표 → 운동 동작 분석 결과(문서 65).

흐름:
    정의 스냅샷 검증(구조·경계값 관계·해시 재계산) → Reference 체크섬·호환성 → Timestamp 검증 → 관절 각도(벡터화)
    → 촬영 프로토콜 확인 → 구간 분리·제한적 보간 → Smoothing → 각속도 → 반복 FSM → 반복 구간 → 범위·템포·일관성
    → DTW 비교 → 품질 판정 → 시계열 열 배열.

- MediaPipe 모델을 다시 실행하지 않는다(STEP 08 좌표 재사용). 학습 모델이 아니다(GEOMETRY_ALGORITHM).
- 같은 입력 + 같은 알고리즘 버전 + 같은 정의 → 같은 분석 수치(실행 시간 필드 제외).
"""

from __future__ import annotations

import time
from collections import Counter
from typing import Any

import numpy as np

from app.analysis.exercise.angular_velocity import segment_velocity, velocity_summary
from app.analysis.exercise.consistency import consistency_summary
from app.analysis.exercise.constants import (
    ALGORITHM_VERSION,
    ANGLE_REASON_DROPPED_TIMESTAMP,
    ANGLE_REASON_NAMES,
    ANGLE_REASON_OK,
    COMMON_LIMITATIONS,
    COORDINATE_SYSTEM,
    ENGINE_NAME,
    MEASUREMENT_KIND,
    RESULT_SCHEMA_VERSION,
    VELOCITY_UNIT,
)
from app.analysis.exercise.exceptions import ExerciseAnalysisError, InvalidExerciseConfiguration
from app.analysis.exercise.joint_angles import compute_joint_angles, metric_metadata
from app.analysis.exercise.movement_range import movement_range
from app.analysis.exercise.quality import capture_protocol_check, decide_quality
from app.analysis.exercise.reference_motion import (
    ReferenceMotion,
    compare_repetitions,
    compatibility,
    verify_reference,
)
from app.analysis.exercise.registry import (
    ExerciseAnalysisDefinition,
    configuration_hash,
    definition_from_snapshot,
)
from app.analysis.exercise.repetition_counter import count_repetitions
from app.analysis.exercise.segmentation import build_repetitions
from app.analysis.exercise.smoothing import smooth_segment
from app.analysis.exercise.tempo import tempo_summary
from app.analysis.exercise.time_series import Segment, segment_series, validate_timestamps
from app.preprocessing.frame_validation import landmark_usability
from app.preprocessing.landmark_reader import FrameArrays
from app.schemas.exercise_motion import ExerciseMotionAnalysisInput

MAX_STATE_TRANSITIONS = 2000
DETERMINED_STATUSES = frozenset({"VALID", "LIMITED"})


def _f(x: float | None) -> float | None:
    if x is None:
        return None
    v = float(x)
    return v if np.isfinite(v) else None


def load_definition(inp: ExerciseMotionAnalysisInput) -> ExerciseAnalysisDefinition:
    snap = inp.definition
    d = definition_from_snapshot(snap.config)
    if configuration_hash(snap.config) != snap.configuration_hash:
        raise InvalidExerciseConfiguration("definition configuration hash mismatch")
    if d.exercise_type != inp.exercise_type:
        raise InvalidExerciseConfiguration("definition exerciseType does not match request")
    if d.analysis_definition_version != snap.definition_version:
        raise InvalidExerciseConfiguration("definition version mismatch")
    return d


def load_reference(inp: ExerciseMotionAnalysisInput) -> ReferenceMotion | None:
    r = inp.reference
    if r is None:
        return None
    ref = ReferenceMotion(
        reference_id=str(r.reference_id),
        reference_version=r.reference_version,
        exercise_type=r.exercise_type,
        exercise_definition_version=r.exercise_definition_version,
        body_side=r.body_side,
        capture_view=r.capture_view,
        coordinate_system=r.coordinate_system,
        angle_convention=r.angle_convention,
        angle_metric=r.angle_metric,
        sampling_interval_ms=r.sampling_interval_ms,
        samples=tuple(r.samples),
        smoothing_config=dict(r.smoothing_config),
        algorithm_version=r.algorithm_version,
        source=r.source,
        checksum=r.checksum,
        approval_status=r.approval_status,
    )
    verify_reference(ref)  # 불일치 → ARTIFACT_CHECKSUM_MISMATCH(실행 실패)
    return ref


def analyze_exercise_motion(
    frames: FrameArrays,
    inp: ExerciseMotionAnalysisInput,
    *,
    input_artifact_hash: str,
    parse_ms: float = 0.0,
) -> dict[str, Any]:
    t_start = time.perf_counter()
    timings: dict[str, float] = {"parseMs": parse_ms}

    def lap(name: str, since: float) -> float:
        now = time.perf_counter()
        timings[name] = round((now - since) * 1000.0, 3)
        return now

    if inp.algorithm_version != ALGORITHM_VERSION:
        raise ExerciseAnalysisError("INVALID_EXERCISE_CONFIGURATION", "unsupported algorithm version")
    d = load_definition(inp)
    ref = load_reference(inp)
    side = inp.analyzed_body_side
    view = inp.capture_view

    # ── Timestamp·관절 각도 ──
    t0 = time.perf_counter()
    ts = validate_timestamps(frames.relative_time_ms)
    angles = compute_joint_angles(frames, d, side)
    reason = angles.reason.copy()
    reason[~ts.keep & (reason == ANGLE_REASON_OK)] = ANGLE_REASON_DROPPED_TIMESTAMP
    valid = ts.keep & (reason == ANGLE_REASON_OK)
    t0 = lap("jointAngleMs", t0)

    usab = landmark_usability(frames, d)
    protocol = capture_protocol_check(frames, usab, ts.keep, d, side, view, inp.camera_mirrored)

    # ── 구간 분리·보간 ──
    seg_report = segment_series(
        frames.relative_time_ms,
        angles.primary,
        valid,
        ts.keep,
        frames.segment_index,
        frames.frame_width,
        frames.frame_height,
        max_frame_gap_ms=d.max_frame_gap_ms,
        max_interpolation_gap_ms=d.max_interpolation_gap_ms,
        min_segment_duration_ms=d.min_segment_duration_ms,
    )
    segments = seg_report.segments
    by_id: dict[int, Segment] = {s.segment_id: s for s in segments}
    t0 = lap("timeSeriesMs", t0)

    # ── Smoothing·각속도(구간 단위) ──
    smoothed: dict[int, np.ndarray] = {}
    velocity: dict[int, np.ndarray] = {}
    raw_velocity: dict[int, np.ndarray] = {}
    seg_meta: list[dict[str, Any]] = []
    methods: Counter[str] = Counter()
    for s in segments:
        outcome = smooth_segment(s.t, s.raw, d.smoothing)
        smoothed[s.segment_id] = outcome.values
        methods[outcome.method] += 1
        velocity[s.segment_id] = segment_velocity(s.t, outcome.values)
        raw_velocity[s.segment_id] = segment_velocity(s.t, s.raw, s.observed)
        seg_meta.append(
            {
                "segmentId": s.segment_id,
                "startedBy": s.started_by,
                "startMs": s.start_ms,
                "endMs": s.end_ms,
                "frameCount": int(s.t.size),
                "interpolatedFrames": int(s.interpolated.sum()),
                "analyzable": s.analyzable,
                "smoothingMethod": outcome.method,
                "fallbackReason": outcome.fallback_reason,
                "flags": list(s.flags),
            }
        )
    t0 = lap("smoothingMs", t0)

    # ── 관측 요약 ──
    kept_t = frames.relative_time_ms[ts.keep]
    timestamp_valid = int(ts.keep.sum())
    valid_frames = int(valid.sum())
    coverage = (valid_frames / timestamp_valid) if timestamp_valid else None
    invalid_reasons = Counter(ANGLE_REASON_NAMES[int(r)] for r in reason if int(r) != ANGLE_REASON_OK)
    analyzable = [s for s in segments if s.analyzable]
    med = seg_report.median_interval_ms
    observation = {
        "totalFrames": frames.count,
        "timestampValidFrames": timestamp_valid,
        "duplicateTimestampFrames": ts.duplicate_count,
        "reversedTimestampFrames": ts.reversed_count,
        "nonFiniteTimestampFrames": ts.non_finite_count,
        "validAngleFrames": valid_frames,
        "interpolatedFrames": seg_report.interpolated_frames,
        "invalidReasons": dict(sorted(invalid_reasons.items())),
        "observationCoverage": _f(coverage),
        "recordingDurationMs": _f(float(kept_t[-1] - kept_t[0])) if kept_t.size > 1 else None,
        "analyzedDurationMs": float(sum(s.duration_ms for s in analyzable)) if analyzable else None,
        "medianIntervalMs": _f(med),
        "maxIntervalMs": _f(seg_report.max_interval_ms),
        "observedFps": _f(1000.0 / med) if med and med > 0 else None,
        "segmentCount": len(segments),
        "analyzableSegmentCount": len(analyzable),
        "segmentBreaks": dict(seg_report.break_counts),
    }

    flags: set[str] = set(protocol["flags"])
    if ts.duplicate_count or ts.reversed_count:
        flags.add("DUPLICATE_OR_REVERSED_TIMESTAMP")
    for k, v in seg_report.break_counts.items():
        if v:
            flags.add(k)
    if any(not s.analyzable for s in segments):
        flags.add("SHORT_SEGMENT")
    if seg_report.interpolated_frames:
        flags.add("INTERPOLATED_FRAME")
    if invalid_reasons.get("LOW_VISIBILITY"):
        flags.add("LOW_VISIBILITY")
    if invalid_reasons.get("MISSING_LANDMARKS"):
        flags.add("MISSING_LANDMARKS")
    if coverage is not None and coverage < d.min_observation_coverage:
        flags.add("INSUFFICIENT_OBSERVATION")

    pre_status = decide_quality(
        protocol_supported=protocol["supported"],
        valid_frames=valid_frames,
        observation_coverage=coverage,
        analyzable_segments=len(analyzable),
        min_observation_coverage=d.min_observation_coverage,
        flags=flags,
    )

    # ── 반복 인식 ──
    repetitions: list[dict[str, Any]] = []
    transitions: list[Any] = []
    if pre_status in DETERMINED_STATUSES:
        counting = count_repetitions(d, segments, smoothed)
        transitions = counting.transitions
        repetitions = build_repetitions(counting.candidates, by_id, smoothed, velocity)
    if any(r["status"] == "INTERRUPTED" for r in repetitions):
        flags.add("INTERRUPTED_REPETITION")
    t0 = lap("repetitionMs", t0)

    status = decide_quality(
        protocol_supported=protocol["supported"],
        valid_frames=valid_frames,
        observation_coverage=coverage,
        analyzable_segments=len(analyzable),
        min_observation_coverage=d.min_observation_coverage,
        flags=flags,
    )
    determined = status in DETERMINED_STATUSES
    counts = Counter(r["status"] for r in repetitions)
    rep_summary = {
        "countStatus": "DETERMINED" if determined else "NOT_DETERMINABLE",
        "repetitionCount": counts.get("COMPLETED", 0) if determined else None,
        "completed": counts.get("COMPLETED", 0),
        "partial": counts.get("PARTIAL", 0),
        "interrupted": counts.get("INTERRUPTED", 0),
        "rejected": counts.get("REJECTED_BY_ANALYSIS_RULE", 0),
        "notDeterminableReason": None if determined else status,
    }

    # ── 범위·각속도(전체 구간의 실제 관측 위치) ──
    if segments:
        sm_obs = np.concatenate([smoothed[s.segment_id][s.observed] for s in segments])
        raw_obs = np.concatenate([s.raw[s.observed] for s in segments])
        v_all = np.concatenate([velocity[s.segment_id] for s in segments])
        rv_all = np.concatenate([raw_velocity[s.segment_id] for s in segments])
    else:
        sm_obs = raw_obs = v_all = rv_all = np.empty(0)
    observed_ms = observation["analyzedDurationMs"] if analyzable else _f(sum(s.duration_ms for s in segments))
    ranges = {
        "smoothed": movement_range(sm_obs, metric=d.primary_metric, basis="SMOOTHED", observed_duration_ms=observed_ms),
        "raw": movement_range(raw_obs, metric=d.primary_metric, basis="RAW_OBSERVED", observed_duration_ms=observed_ms),
    }

    # 시작 구간(정지 자세) 각도 — 분석 구간의 실제 관측 중 s ≤ startEnter
    se = d.excursion_thresholds()[0]
    rest = [smoothed[s.segment_id][s.observed & (d.direction_sign * smoothed[s.segment_id] <= se)] for s in analyzable]
    rest_angles = np.concatenate(rest) if rest else np.empty(0)

    # ── Reference / DTW ──
    t0 = time.perf_counter()
    comparison = _reference_comparison(d, ref, inp, repetitions, by_id, smoothed, determined, flags)
    lap("dtwMs", t0)

    series = _time_series(
        frames,
        ts.keep,
        valid,
        angles.primary,
        reason,
        segments,
        smoothed,
        velocity,
        raw_velocity,
        seg_meta,
        transitions,
    )
    limitations = sorted(
        set(COMMON_LIMITATIONS)
        | {"REPETITION_THRESHOLDS_ARE_ENGINEERING_SETTINGS", "NOT_A_DIAGNOSIS"}
        | ({"NOT_CLINICAL_SHOULDER_ABDUCTION_ANGLE"} if d.primary_metric == "SHOULDER_ELEVATION_PROXY_DEG" else set())
    )
    pm = inp.pose_model
    timings["totalAnalysisMs"] = round((time.perf_counter() - t_start) * 1000.0, 3)
    return {
        "schemaVersion": RESULT_SCHEMA_VERSION,
        "algorithmVersion": ALGORITHM_VERSION,
        "engineType": "GEOMETRY_ALGORITHM",
        "engineName": ENGINE_NAME,
        "motionSessionId": str(inp.motion_session_id),
        "exerciseType": inp.exercise_type,
        "exerciseVersionId": str(inp.definition.exercise_version_id),
        "exerciseVersion": inp.definition.exercise_version,
        "definitionId": str(inp.definition.definition_id),
        "definitionVersion": inp.definition.definition_version,
        "definitionHash": inp.definition.configuration_hash,
        "thresholdSource": d.threshold_source,
        "definitionSnapshot": dict(inp.definition.config),
        "inputArtifactHash": input_artifact_hash,
        "inputSource": inp.landmark_source,
        "analysisSource": "SERVER_GEOMETRY",
        "inputModelProvenance": {
            "poseModelName": pm.name,
            "poseModelVariant": pm.variant,
            "poseModelVersion": pm.version,
            "poseModelChecksum": pm.checksum,
            "sdkVersion": pm.sdk_version,
            "coordinateSchemaVersion": inp.coordinate_schema_version,
        },
        "coordinateSystem": COORDINATE_SYSTEM,
        "measurementKind": MEASUREMENT_KIND,
        "captureProtocol": {
            "captureView": view,
            "facingDirection": inp.facing_direction,
            "cameraMirrored": inp.camera_mirrored,
            "captureProtocolVersion": inp.capture_protocol_version,
            "supported": protocol["supported"],
            "flags": sorted(protocol["flags"]),
            "shoulderTrunkRatio": _f(protocol["shoulderTrunkRatio"]),
            "selectedSideVisibilityMedian": _f(protocol["selectedSideVisibilityMedian"]),
            "oppositeSideVisibilityMedian": _f(protocol["oppositeSideVisibilityMedian"]),
            "subjectJumpCount": protocol["subjectJumpCount"],
        },
        "analyzedBodySide": side,
        "qualityStatus": status,
        "qualityFlags": sorted(flags),
        "observationSummary": observation,
        "jointAngleSummary": {
            "primaryMetric": d.primary_metric,
            "metrics": metric_metadata(d, side),
            "smoothingMethod": d.smoothing.method,
            "smoothingMethodsUsed": dict(sorted(methods.items())),
            "motionDirection": d.motion_direction,
        },
        "movementRangeSummary": ranges,
        "angularVelocitySummary": {
            "unit": VELOCITY_UNIT,
            "smoothed": velocity_summary(v_all),
            "raw": velocity_summary(rv_all),
        },
        "repetitionSummary": rep_summary,
        "repetitions": repetitions,
        "tempoSummary": tempo_summary(repetitions),
        "consistencySummary": consistency_summary(repetitions, rest_angles),
        "referenceComparison": comparison,
        "timeSeries": series,
        "limitations": limitations,
        "processingTimeMs": timings["totalAnalysisMs"],
        "stageTimingsMs": timings,
    }


def _reference_comparison(
    d: ExerciseAnalysisDefinition,
    ref: ReferenceMotion | None,
    inp: ExerciseMotionAnalysisInput,
    repetitions: list[dict[str, Any]],
    segments: dict[int, Segment],
    smoothed: dict[int, np.ndarray],
    determined: bool,
    flags: set[str],
) -> dict[str, Any]:
    base: dict[str, Any] = {
        "featureScaleDeg": d.dtw.feature_scale_deg,
        "warpWindowRatio": d.dtw.window_ratio,
        "maxSequenceLength": d.dtw.max_sequence_length,
        "medianNormalizedDistance": None,
        "minNormalizedDistance": None,
        "maxNormalizedDistance": None,
        "comparedRepetitionCount": 0,
        "referenceDurationMs": None,
        "referenceAngleRange": None,
        "repetitions": [],
        "alignment": None,
        "reference": None,
    }
    if ref is None:
        flags.add("REFERENCE_NOT_AVAILABLE")
        return {**base, "status": "COMPARISON_NOT_AVAILABLE", "reasons": ["REFERENCE_NOT_AVAILABLE"]}
    info = {
        "referenceId": ref.reference_id,
        "referenceVersion": ref.reference_version,
        "source": ref.source,
        "checksum": ref.checksum,
        "approvalStatus": ref.approval_status,
        "captureView": ref.capture_view,
        "bodySide": ref.body_side,
        "angleMetric": ref.angle_metric,
    }
    base["reference"] = info
    reasons = compatibility(
        ref,
        d,
        body_side=inp.analyzed_body_side,
        capture_view=inp.capture_view,
        exercise_version_id=str(inp.definition.exercise_version_id),
        reference_exercise_version_id=str(inp.reference.exercise_version_id)
        if inp.reference and inp.reference.exercise_version_id
        else None,
    )
    if reasons:
        flags.add("REFERENCE_INCOMPATIBLE")
        return {**base, "status": "REFERENCE_INCOMPATIBLE", "reasons": reasons}
    if not determined:
        return {**base, "status": "COMPARISON_NOT_AVAILABLE", "reasons": ["INSUFFICIENT_DATA"]}
    rep_series: dict[int, tuple[np.ndarray, np.ndarray]] = {}
    for r in repetitions:
        if r["status"] != "COMPLETED":
            continue
        s = segments[r["segmentId"]]
        m = (s.t >= r["startedAtMs"]) & (s.t <= r["endedAtMs"])
        rep_series[r["repetitionIndex"]] = (s.t[m], smoothed[s.segment_id][m])
    res = compare_repetitions(ref, d, repetitions, rep_series)
    return {**base, **res, "reference": info}


def _time_series(
    frames: FrameArrays,
    keep: np.ndarray,
    valid: np.ndarray,
    primary: np.ndarray,
    reason: np.ndarray,
    segments: list[Segment],
    smoothed: dict[int, np.ndarray],
    velocity: dict[int, np.ndarray],
    raw_velocity: dict[int, np.ndarray],
    seg_meta: list[dict[str, Any]],
    transitions: list[Any],
) -> dict[str, Any]:
    n = frames.count
    seg_id: list[int | None] = [None] * n
    interp_angle: list[float | None] = [None] * n
    sm: list[float | None] = [None] * n
    vel: list[float | None] = [None] * n
    rvel: list[float | None] = [None] * n
    interp_flag = [False] * n
    for s in segments:
        y, v, rv = smoothed[s.segment_id], velocity[s.segment_id], raw_velocity[s.segment_id]
        for k, i in enumerate(s.frame_idx.tolist()):
            seg_id[i] = s.segment_id
            sm[i] = _f(y[k])
            vel[i] = _f(v[k])
            rvel[i] = _f(rv[k])
            if s.interpolated[k]:
                interp_flag[i] = True
                interp_angle[i] = _f(s.raw[k])
    trs = [
        {
            "tMs": tr.t_ms,
            "segmentId": tr.segment_id,
            "fromState": tr.from_state,
            "toState": tr.to_state,
            "reason": tr.reason,
        }
        for tr in transitions[:MAX_STATE_TRANSITIONS]
    ]
    return {
        "frameIndex": [int(x) for x in frames.frame_index],
        "timestampMs": [_f(x) for x in frames.relative_time_ms],
        "segmentId": seg_id,
        "rawAngle": [_f(primary[i]) if valid[i] else None for i in range(n)],
        "interpolatedAngle": interp_angle,
        "smoothedAngle": sm,
        "angularVelocity": vel,
        "rawAngularVelocity": rvel,
        "valid": [bool(valid[i]) for i in range(n)],
        "interpolated": interp_flag,
        "invalidReason": [
            None if int(reason[i]) == ANGLE_REASON_OK else ANGLE_REASON_NAMES[int(reason[i])] for i in range(n)
        ],
        "segments": seg_meta,
        "stateTransitions": trs,
        "stateTransitionsTruncated": len(transitions) > MAX_STATE_TRANSITIONS,
    }
