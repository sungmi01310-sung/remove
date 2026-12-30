"""Gait Analysis Engine — 저장된 STEP 08 좌표 → 보행 분석 결과(문서 86).

흐름: 프로토콜 확인 → Timestamp 검증 → 하체 좌표 변환(신체 상대·진행 방향 부호·torsoScale) → 관측률 확인
→ 관측 구간 분리(STEP 10 segment_series) → 진행 방향 검증 → 구간별 Signal(제한적 보간·균일 격자·Smoothing)
→ 보행 구간 검출 → 주기 추정(Autocorrelation·FFT) → 이벤트 후보(Peak) → 후보 검증 → 발별 상태 머신
→ Step·Stride·Cadence·Stance/Swing Proxy → 관절 각도 통계 → 시간 정규화 Waveform → 좌우 비교 → 변동성 → 품질 판정.

- MediaPipe를 다시 실행하지 않는다. 학습 모델이 아니다(GEOMETRY_ALGORITHM). STEP 11 분류 모델과 연결하지 않는다.
- 같은 입력 + 같은 알고리즘 버전 + 같은 설정 → 같은 분석 수치(processingTimeMs·stageTimingsMs 제외).
- 측정 불가 = null + 사유. 점수·정상 판정·진단 필드는 없다.
"""

from __future__ import annotations

import time
from collections import Counter
from dataclasses import dataclass
from typing import Any

import numpy as np

from app.analysis.exercise.dtw import DtwInputError, dtw
from app.analysis.exercise.time_series import segment_series, validate_timestamps
from app.analysis.gait.constants import (
    ALGORITHM_VERSION,
    COMMON_LIMITATIONS,
    COORDINATE_SYSTEM,
    DIRECTION_SIGN,
    ENGINE_NAME,
    LOWER_BODY_LANDMARKS,
    RESULT_SCHEMA_VERSION,
    SIDES,
)
from app.analysis.gait.direction import detect_direction
from app.analysis.gait.event_detection import ENGINE_METHOD, Candidate, detect_candidates
from app.analysis.gait.joint_kinematics import cycle_angle_stats
from app.analysis.gait.landmarks import TORSO_SCALE_POLICY, GaitFrames, extract_gait_frames
from app.analysis.gait.periodicity import PeriodEstimate, autocorr_period, combined_period, fft_period
from app.analysis.gait.quality import check_protocol, decide_overall, subject_jump_count
from app.analysis.gait.registry import DEFAULT_CONFIG, METRIC_BY_CODE, GaitConfig, metric_registry_view
from app.analysis.gait.signals import GridSignal, build_grid_signal
from app.analysis.gait.state_machine import StateTransition, run_side_machine
from app.analysis.gait.symmetry import compare
from app.analysis.gait.temporal_metrics import (
    Cycle,
    Ev,
    build_cycles,
    cadence,
    step_intervals,
    stride_possible_missed,
    variability,
)
from app.analysis.gait.temporal_normalization import aggregate, normalize_cycle
from app.analysis.gait.walking_segments import Span, detect_walking_segments
from app.preprocessing.frame_validation import REASON_NAMES
from app.preprocessing.landmark_reader import FrameArrays

MAX_TRANSITIONS = 4000
DTW_FEATURE_SCALE_DEG = 10.0
DTW_WINDOW_RATIO = 0.1


@dataclass(frozen=True)
class GaitRequest:
    motion_session_id: str
    capture_view: str
    walking_direction: str
    walking_mode: str
    camera_mirrored: bool | None
    landmark_source: str
    capture_protocol_version: str
    coordinate_schema_version: str
    pose_model: dict[str, Any]
    algorithm_version: str = ALGORITHM_VERSION


def _f(x: Any) -> float | None:
    if x is None:
        return None
    v = float(x)
    return v if np.isfinite(v) else None


def _list(a: np.ndarray, nd: int = 4) -> list[float | None]:
    return [None if not np.isfinite(v) else round(float(v), nd) for v in a]


@dataclass
class _SegWork:
    seg_id: int
    started_by: str
    frame_idx: np.ndarray
    t: np.ndarray
    hip: GridSignal
    heel: dict[str, GridSignal]
    toe: dict[str, GridSignal]
    spans: list[Span]
    valid_walk: np.ndarray
    periods: list[PeriodEstimate]
    period_ms: float | None


def _empty_result(base: dict[str, Any], status: str, reasons: list[str]) -> dict[str, Any]:
    return {
        **base,
        "qualityStatus": status,
        "insufficientReasons": reasons,
        "walkingSegments": [],
        "directionSummary": None,
        "periodicitySummary": [],
        "eventSummary": _event_summary([], [], {}),
        "events": [],
        "stepSummary": _step_summary([], [], determined=False),
        "stepIntervals": [],
        "cadenceSummary": {
            "unit": "STEPS_PER_MINUTE",
            "value": None,
            "validStepIntervalCount": 0,
            "totalValidStepIntervalDurationMs": None,
            "meanStepTimeMs": None,
            "minimumRequiredIntervals": DEFAULT_CONFIG.min_step_intervals,
            "unavailableReason": reasons[0] if reasons else status,
        },
        "strideSummary": {"cycles": [], "bySide": {}},
        "stanceSwingProxySummary": {"bySide": {}, "unavailableReason": reasons[0] if reasons else status},
        "jointAngleSummary": {"metrics": [], "bySide": {}},
        "symmetrySummary": [],
        "variabilitySummary": {},
        "waveformSummary": {"points": DEFAULT_CONFIG.normalized_points, "knee": {}, "leftRightDtw": None},
        "displacementSummary": None,
        "metrics": [],
        "stateTransitions": [],
        "timeSeries": None,
    }


def _event_summary(cands: list[Candidate], accepted: list[Ev], mismatch: dict[str, int]) -> dict[str, Any]:
    rej = Counter(c.rejection_reason for c in cands if not c.accepted)
    by = {
        side: {
            "initialContactProxyCount": sum(
                1 for e in accepted if e.side == side and e.event_type == "INITIAL_CONTACT_PROXY"
            ),
            "footOffProxyCount": sum(1 for e in accepted if e.side == side and e.event_type == "FOOT_OFF_PROXY"),
        }
        for side in SIDES
    }
    return {
        "detectionMethod": ENGINE_METHOD,
        "candidateCount": len(cands),
        "acceptedCount": len(accepted),
        "rejectedCount": len(cands) - sum(1 for c in cands if c.accepted),
        "rejectionReasons": {str(k): v for k, v in sorted(rej.items(), key=lambda kv: str(kv[0]))},
        "sequenceMismatchCount": int(sum(mismatch.values())),
        "bySide": by,
        "eventDefinition": {
            "INITIAL_CONTACT_PROXY": "LOCAL_MAX_HEEL_FORWARD_RELATIVE_TO_HIP_CENTER",
            "FOOT_OFF_PROXY": "LOCAL_MIN_FOOT_INDEX_FORWARD_RELATIVE_TO_HIP_CENTER",
        },
        "reference": "Zeni et al. 2008, doi:10.1016/j.gaitpost.2007.07.007 (adapted: MediaPipe 2D hipCenter proxy)",
    }


def _step_summary(accepted: list[Ev], cands: list[Candidate], *, determined: bool) -> dict[str, Any]:
    ics = [e for e in accepted if e.event_type == "INITIAL_CONTACT_PROXY"]
    left = sum(1 for e in ics if e.side == "LEFT")
    right = sum(1 for e in ics if e.side == "RIGHT")
    incomplete = sum(1 for c in cands if c.accepted and any(f.startswith("MISSING_") for f in c.flags))
    return {
        "observedContactCount": len(ics),
        "leftObservedContactCount": left,
        "rightObservedContactCount": right,
        "estimatedStepCount": len(ics) if determined else None,
        "incompleteEventCount": incomplete,
        "rejectedEventCount": sum(1 for c in cands if not c.accepted),
        "status": "DETERMINED" if determined else "UNDETERMINED",
        "countingRule": "ONE_ACCEPTED_INITIAL_CONTACT_PROXY_PER_STEP_OBSERVED_ONLY",
    }


def analyze_gait(
    frames: FrameArrays,
    req: GaitRequest,
    *,
    input_artifact_hash: str,
    parse_ms: float = 0.0,
    cfg: GaitConfig = DEFAULT_CONFIG,
    method: str = ENGINE_METHOD,
    include_time_series: bool = True,
) -> dict[str, Any]:
    t_start = time.perf_counter()
    timings: dict[str, float] = {"parseMs": parse_ms}

    def lap(name: str, since: float) -> float:
        now = time.perf_counter()
        timings[name] = round((now - since) * 1000.0, 3)
        return now

    protocol = check_protocol(req.capture_view, req.walking_direction, req.walking_mode, req.camera_mirrored)
    flags: set[str] = {
        "CAMERA_ROLL_UNVERIFIED",
        "PERSPECTIVE_UNVERIFIED",
        "UNCALIBRATED_DISTANCE",
        "UNVALIDATED_EVENT_ESTIMATION",
    }
    flags.update(protocol["flags"])
    t0 = time.perf_counter()
    ts = validate_timestamps(frames.relative_time_ms)
    if ts.dropped_count:
        flags.add("TIMESTAMP_ISSUES")
    sign = DIRECTION_SIGN.get(req.walking_direction)
    gf = extract_gait_frames(frames, ts.keep, cfg, sign or 1)
    t0 = lap("landmarkTransformMs", t0)
    obs = _observation_summary(frames, ts, gf)
    base: dict[str, Any] = {
        "schemaVersion": RESULT_SCHEMA_VERSION,
        "algorithmVersion": ALGORITHM_VERSION,
        "algorithmConfigHash": cfg.config_hash(),
        "engineName": ENGINE_NAME,
        "engineType": "GEOMETRY_ALGORITHM",
        "analysisSource": "SERVER_GEOMETRY",
        "motionSessionId": req.motion_session_id,
        "inputSource": req.landmark_source,
        "inputPoseModelProvenance": {
            "poseModelName": req.pose_model.get("name"),
            "poseModelVariant": req.pose_model.get("variant"),
            "poseModelVersion": req.pose_model.get("version"),
            "poseModelChecksum": req.pose_model.get("checksum"),
            "sdkVersion": req.pose_model.get("sdk_version"),
            "coordinateSchemaVersion": req.coordinate_schema_version,
        },
        "inputArtifactHash": input_artifact_hash,
        "coordinateSystem": COORDINATE_SYSTEM,
        "captureProtocol": {**protocol, "captureProtocolVersion": req.capture_protocol_version},
        "calibrationStatus": "UNCALIBRATED",
        "torsoScalePolicy": TORSO_SCALE_POLICY,
        "measurementLimitations": list(COMMON_LIMITATIONS),
        "metricRegistry": metric_registry_view(),
        "observationSummary": obs,
    }

    def finish(result: dict[str, Any]) -> dict[str, Any]:
        result["qualityFlags"] = sorted(flags)
        timings["totalMs"] = round((time.perf_counter() - t_start) * 1000.0, 3)
        result["processingTimeMs"] = timings["totalMs"]
        result["stageTimingsMs"] = timings
        if not include_time_series:
            result["timeSeries"] = None
        return result

    if not protocol["supported"]:
        return finish(_empty_result(base, "UNSUPPORTED_PROTOCOL", ["UNSUPPORTED_PROTOCOL"]))
    # 프레임 부족과 신체 기준점 없음을 구분한다(STEP 13 수정):
    # - Timestamp 유효 프레임 < minAnalysisFrames → INSUFFICIENT_DATA / INSUFFICIENT_FRAMES(데이터 양 문제)
    # - 프레임은 충분하지만 골반 중심·몸통 기준을 minAnalysisFrames 이상 얻지 못함 → NOT_ANALYZABLE / NO_BODY_REFERENCE
    if int(ts.keep.sum()) < cfg.min_analysis_frames:
        flags.add("INSUFFICIENT_FRAMES")
        return finish(_empty_result(base, "INSUFFICIENT_DATA", ["INSUFFICIENT_FRAMES"]))
    if gf.representative_scale_px is None or int(gf.hip_center_valid.sum()) < cfg.min_analysis_frames:
        flags.add("MISSING_LANDMARKS")
        return finish(_empty_result(base, "NOT_ANALYZABLE", ["NO_BODY_REFERENCE"]))
    if gf.torso_scale_relative_iqr is not None and gf.torso_scale_relative_iqr > cfg.max_torso_scale_relative_iqr:
        flags.add("TORSO_SCALE_UNSTABLE")
    jumps = subject_jump_count(frames, ts.keep, cfg.max_frame_gap_ms)
    if jumps:
        flags.add("MULTIPLE_PERSON_SUSPECTED")
    insufficient: list[str] = []
    if obs["observedFps"] is None or obs["observedFps"] < cfg.min_observed_fps:
        # 재표본화로 FPS를 올려도 새 관측 정보가 생기지 않는다 — 이벤트 검출 중단
        flags.add("LOW_OBSERVATION_RATE")
        insufficient.append("LOW_OBSERVATION_RATE")
        return finish(_empty_result(base, "INSUFFICIENT_DATA", insufficient))

    # ── 관측 구간 분리(STEP 10 재사용: 골반 중심 x 기준) ──
    hip_x = gf.hip_center[:, 0]
    seg_rep = segment_series(
        gf.t,
        hip_x,
        gf.hip_center_valid,
        ts.keep,
        frames.segment_index,
        frames.frame_width,
        frames.frame_height,
        max_frame_gap_ms=cfg.max_frame_gap_ms,
        max_interpolation_gap_ms=cfg.max_interpolation_gap_ms,
        min_segment_duration_ms=cfg.min_segment_duration_ms,
    )
    if seg_rep.gap_count:
        flags.add("EXCESSIVE_FRAME_GAP")
    obs["segmentCount"] = len(seg_rep.segments)
    obs["segmentBreaks"] = seg_rep.break_counts
    t0 = lap("segmentationMs", t0)
    direction = detect_direction(gf.t, np.where(ts.keep, hip_x, np.nan), gf.representative_scale_px, sign, cfg)
    t0 = lap("directionMs", t0)
    dstatus = direction["status"]
    if dstatus == "TURN_DETECTED":
        flags.add("TURN_DETECTED")
    if dstatus in ("STATIONARY", "DIRECTION_UNCERTAIN", "DIRECTION_MISMATCH"):
        flags.add(
            {
                "STATIONARY": "STATIONARY",
                "DIRECTION_UNCERTAIN": "DIRECTION_UNCERTAIN",
                "DIRECTION_MISMATCH": "DIRECTION_MISMATCH",
            }[dstatus]
        )
        insufficient.append(dstatus)

    scale = gf.representative_scale_px
    smoothing = cfg.smoothing()
    works: list[_SegWork] = []
    for s in seg_rep.segments:
        idx = s.frame_idx
        tt = s.t
        hip_grid = build_grid_signal(
            tt,
            hip_x[idx],
            gf.hip_center_valid[idx],
            max_interp_ms=cfg.max_interpolation_gap_ms,
            interval_ms=cfg.resample_interval_ms,
            support_ms=cfg.peak_support_ms,
            smoothing=smoothing,
        )
        heel: dict[str, GridSignal] = {}
        toe: dict[str, GridSignal] = {}
        for side in SIDES:
            sd = gf.sides[side]
            heel[side] = build_grid_signal(
                tt,
                sd.heel_rel[idx],
                sd.heel_valid[idx],
                max_interp_ms=cfg.max_interpolation_gap_ms,
                interval_ms=cfg.resample_interval_ms,
                support_ms=cfg.peak_support_ms,
                smoothing=smoothing,
            )
            toe[side] = build_grid_signal(
                tt,
                sd.toe_rel[idx],
                sd.toe_valid[idx],
                max_interp_ms=cfg.max_interpolation_gap_ms,
                interval_ms=cfg.resample_interval_ms,
                support_ms=cfg.peak_support_ms,
                smoothing=smoothing,
            )
        spans, valid_walk = detect_walking_segments(
            s.segment_id, hip_grid.t, hip_grid.smooth, heel["LEFT"].smooth, heel["RIGHT"].smooth, scale, sign or 1, cfg
        )
        if s.started_by != "START":
            for sp in spans:
                if sp.start_index == 0 and sp.label == "VALID_WALKING_SEGMENT":
                    sp.evidence = (sp.evidence or "") + ";STARTS_AFTER_" + s.started_by
        periods: list[PeriodEstimate] = []
        for side in SIDES:
            sig = np.where(valid_walk, heel[side].smooth, np.nan)
            periods.append(autocorr_period(sig, cfg.resample_interval_ms, cfg))
            periods.append(fft_period(sig, cfg.resample_interval_ms, cfg))
        works.append(
            _SegWork(
                s.segment_id,
                s.started_by,
                idx,
                tt,
                hip_grid,
                heel,
                toe,
                spans,
                valid_walk,
                periods,
                combined_period(periods),
            )
        )
    t0 = lap("signalPreprocessingMs", t0)
    all_spans = [sp for w in works for sp in w.spans]
    valid_spans = [sp for sp in all_spans if sp.label == "VALID_WALKING_SEGMENT"]
    if any(sp.reason == "SHORT_WALKING_SEGMENT" for sp in all_spans):
        flags.add("SHORT_WALKING_SEGMENT")
    if not valid_spans and not insufficient:
        flags.add("NO_VALID_WALKING_SEGMENT")
        insufficient.append("NO_VALID_WALKING_SEGMENT")
    # 한쪽 발 가림: 유효 보행 구간에서 실제 관측 비율
    foot_cov: dict[str, float | None] = {}
    for side in SIDES:
        tot = obsd = 0
        for w in works:
            tot += int(w.valid_walk.sum())
            obsd += int((w.valid_walk & w.heel[side].support).sum())
        foot_cov[side] = obsd / tot if tot else None
        if tot and obsd / tot < 0.6:
            flags.add("FOOT_OCCLUSION")
    obs["footObservationCoverageInValidWalking"] = foot_cov

    span_ids: dict[tuple[int, int], int] = {}
    for k, sp in enumerate(valid_spans):
        span_ids[(sp.segment_id, sp.start_index)] = k

    def walk_id(w: _SegWork, gi: int) -> int | None:
        for sp in w.spans:
            if sp.label == "VALID_WALKING_SEGMENT" and sp.start_index <= gi < sp.end_index:
                return span_ids[(sp.segment_id, sp.start_index)]
        return None

    cands: list[Candidate] = []
    transitions: list[StateTransition] = []
    mismatch: dict[str, int] = {}
    accepted: list[Ev] = []
    if not insufficient:
        for w in works:
            min_dist = max(cfg.min_event_interval_ms, 0.5 * w.period_ms) if w.period_ms else cfg.min_event_interval_ms
            for side in SIDES:
                for et, grid in (("INITIAL_CONTACT_PROXY", w.heel[side]), ("FOOT_OFF_PROXY", w.toe[side])):
                    found = detect_candidates(
                        grid,
                        event_type=et,  # type: ignore[arg-type]
                        side=side,
                        segment_id=w.seg_id,
                        method=method,
                        cfg=cfg,
                        min_distance_ms=min_dist,
                        valid_walking=w.valid_walk if method == "D_FULL" else None,
                        frame_t=w.t,
                        frame_idx=w.frame_idx,
                    )
                    for c in found:
                        wid = walk_id(w, c.grid_index)
                        c.segment_id = wid if wid is not None else -1 - w.seg_id
                    cands.extend(found)
        t0 = lap("eventDetectionMs", t0)
        if method == "D_FULL":
            for side in SIDES:
                res = run_side_machine([c for c in cands if c.side == side], cfg.min_event_interval_ms)
                transitions.extend(res.transitions)
                mismatch[side] = res.sequence_mismatch_count
            if sum(mismatch.values()):
                flags.add("EVENT_SEQUENCE_MISMATCH")
        t0 = lap("stateMachineMs", t0)
        ordered = sorted([c for c in cands if c.accepted], key=lambda c: (c.t_ms, c.side, c.event_type))
        counters: Counter[str] = Counter()
        for c in ordered:
            key = f"{c.side[0]}-{'IC' if c.event_type == 'INITIAL_CONTACT_PROXY' else 'FO'}"
            counters[key] += 1
            accepted.append(Ev(f"{key}-{counters[key]:03d}", c.event_type, c.side, c.segment_id, c.t_ms))
        id_of = {(c.side, c.event_type, c.t_ms): e.event_id for c, e in zip(ordered, accepted, strict=True)}
    else:
        id_of = {}

    # ── 시간 Metric ──
    walk_segments = [(k, sp.start_ms, sp.end_ms, "START") for k, sp in enumerate(valid_spans)]
    period_hint = None
    ps = [w.period_ms for w in works if w.period_ms]
    if ps:
        period_hint = float(np.median(ps))
    intervals = step_intervals(accepted, cfg)
    both_sides = {e.side for e in accepted if e.event_type == "INITIAL_CONTACT_PROXY"} == {"LEFT", "RIGHT"}
    if both_sides and any(s.reason == "SAME_SIDE_CONSECUTIVE_CONTACT" for s in intervals):
        # 한쪽 발이 전혀 관측되지 않은 경우는 순서 불일치가 아니라 가림(FOOT_OCCLUSION)이다
        flags.add("EVENT_SEQUENCE_MISMATCH")
    cad = cadence(intervals, cfg)
    cycles = build_cycles(accepted, walk_segments, cfg, period_hint)
    stride_possible_missed(cycles, cfg)
    if any("POSSIBLE_MISSED_EVENT" in c.flags for c in cycles):
        flags.add("POSSIBLE_MISSED_EVENT")
    complete = [c for c in cycles if c.status == "COMPLETE"]
    stride_valid = [c for c in cycles if c.stride_time_valid]
    if not insufficient and len(stride_valid) < 2:
        flags.add("INSUFFICIENT_GAIT_CYCLES")
    t0 = lap("temporalMetricsMs", t0)

    # ── 관절 각도·Waveform(실제 관측 프레임만) ──
    angle_summary, waves, knee_ranges = _joint_angles(gf, stride_valid, cfg)
    dtw_res = _left_right_dtw(waves)
    t0 = lap("jointAngleWaveformMs", t0)

    # ── 좌우 비교·변동성 ──
    step_l = [s.duration_ms for s in intervals if s.valid and s.side == "LEFT"]
    step_r = [s.duration_ms for s in intervals if s.valid and s.side == "RIGHT"]
    stride_l = [c.duration_ms for c in stride_valid if c.side == "LEFT" and c.duration_ms]
    stride_r = [c.duration_ms for c in stride_valid if c.side == "RIGHT" and c.duration_ms]
    stance_l = [c.stance_ms for c in complete if c.side == "LEFT" and c.stance_ms is not None]
    stance_r = [c.stance_ms for c in complete if c.side == "RIGHT" and c.stance_ms is not None]
    swing_l = [c.swing_ms for c in complete if c.side == "LEFT" and c.swing_ms is not None]
    swing_r = [c.swing_ms for c in complete if c.side == "RIGHT" and c.swing_ms is not None]
    symmetry = [
        compare("STEP_TIME_MS", "MILLISECOND", step_l, step_r, cfg),
        compare("STRIDE_TIME_MS", "MILLISECOND", stride_l, stride_r, cfg),
        compare("STANCE_PROXY_DURATION_MS", "MILLISECOND", stance_l, stance_r, cfg),  # type: ignore[arg-type]
        compare("SWING_PROXY_DURATION_MS", "MILLISECOND", swing_l, swing_r, cfg),  # type: ignore[arg-type]
        compare("KNEE_FLEXION_PROXY_RANGE_DEG", "DEGREE", knee_ranges["LEFT"], knee_ranges["RIGHT"], cfg),
    ]
    var = {
        "stepTime": variability(step_l + step_r, cfg, "MILLISECOND"),
        "strideTimeLeft": variability(stride_l, cfg, "MILLISECOND"),
        "strideTimeRight": variability(stride_r, cfg, "MILLISECOND"),
        "strideTimeAll": variability(stride_l + stride_r, cfg, "MILLISECOND"),
        "interpretation": "MEASUREMENT_VARIABILITY_ONLY_NOT_STABILITY_OR_FALL_RISK",
    }
    disp = _displacements(works, valid_spans, accepted, scale)
    t0 = lap("symmetryVariabilityMs", t0)

    determined = not insufficient
    status = decide_overall(
        protocol_supported=True,
        analyzable=True,
        insufficient_reasons=insufficient,
        flags=flags,
        complete_cycles=len(complete),
    )
    events_out = [_event_dict(c, id_of) for c in sorted(cands, key=lambda c: (c.t_ms, c.side, c.event_type))]
    result: dict[str, Any] = {
        **base,
        "qualityStatus": status,
        "insufficientReasons": insufficient,
        "walkingSegments": [sp.to_dict() for sp in all_spans],
        "directionSummary": direction,
        "periodicitySummary": [
            {
                "segmentId": w.seg_id,
                "estimates": [
                    {
                        "method": p.method,
                        "signal": f"{side}_HEEL_RELATIVE",
                        "stridePeriodMs": _f(p.stride_period_ms),
                        "strideFrequencyHz": _f(p.stride_frequency_hz),
                        "stepPeriodAssumingAlternationMs": _f(p.stride_period_ms / 2) if p.stride_period_ms else None,
                        "strength": _f(p.strength),
                        "harmonicCorrected": p.harmonic_corrected,
                        "frequencyResolutionHz": _f(p.frequency_resolution_hz),
                        "nyquistHz": _f(p.nyquist_hz),
                        "sampleCount": p.sample_count,
                        "reason": p.reason,
                    }
                    for p, side in zip(w.periods, ("LEFT", "LEFT", "RIGHT", "RIGHT"), strict=True)
                ],
                "selectedStridePeriodMs": _f(w.period_ms),
                "usage": "AUXILIARY_PEAK_DISTANCE_ONLY",
            }
            for w in works
        ],
        "eventSummary": _event_summary(cands, accepted, mismatch),
        "events": events_out,
        "stepSummary": _step_summary(accepted, cands, determined=determined),
        "stepIntervals": [
            {
                "name": s.name,
                "side": s.side,
                "walkingSegmentId": s.segment_id,
                "startEventId": s.start_event_id,
                "endEventId": s.end_event_id,
                "startMs": s.start_ms,
                "endMs": s.end_ms,
                "durationMs": s.duration_ms,
                "valid": s.valid,
                "reason": s.reason,
            }
            for s in intervals
        ],
        "cadenceSummary": cad,
        "strideSummary": {
            "cycles": [_cycle_dict(c) for c in cycles],
            "bySide": {
                side: {
                    "strideTimeValidCount": sum(1 for c in stride_valid if c.side == side),
                    "completeCycleCount": sum(1 for c in complete if c.side == side),
                    "medianStrideTimeMs": _f(np.median([c.duration_ms for c in stride_valid if c.side == side]))
                    if any(c.side == side for c in stride_valid)
                    else None,
                }
                for side in SIDES
            },
        },
        "stanceSwingProxySummary": _stance_summary(complete),
        "jointAngleSummary": angle_summary,
        "symmetrySummary": symmetry,
        "variabilitySummary": var,
        "waveformSummary": {
            "points": cfg.normalized_points,
            "xUnit": "PERCENT_GAIT_CYCLE",
            "basis": "OBSERVED_FRAMES_ONLY_RESAMPLED_FOR_DISPLAY",
            "knee": waves,
            "leftRightDtw": dtw_res,
        },
        "displacementSummary": disp,
        "stateTransitions": [
            {
                "tMs": tr.t_ms,
                "side": tr.side,
                "walkingSegmentId": tr.segment_id,
                "fromState": tr.from_state,
                "toState": tr.to_state,
                "reason": tr.reason,
            }
            for tr in transitions[:MAX_TRANSITIONS]
        ],
    }
    result["metrics"] = _metrics(result)
    result["timeSeries"] = _time_series(frames, gf, works, cycles, accepted) if include_time_series else None
    lap("resultAssemblyMs", t0)
    return finish(result)


def _observation_summary(frames: FrameArrays, ts: Any, gf: GaitFrames) -> dict[str, Any]:
    keep = ts.keep
    det = keep & frames.detected
    t = frames.relative_time_ms[det]
    iv = np.diff(t) if t.size > 1 else np.empty(0)
    med = float(np.median(iv)) if iv.size else None
    reasons = gf.usab.reason[:, list(LOWER_BODY_LANDMARKS)]
    counts = Counter(REASON_NAMES[int(r)] for r in reasons[keep].ravel() if int(r) != 0)
    return {
        "totalFrames": int(frames.count),
        "timestampValidFrames": int(keep.sum()),
        "duplicateTimestampFrames": ts.duplicate_count,
        "reversedTimestampFrames": ts.reversed_count,
        "nonFiniteTimestampFrames": ts.non_finite_count,
        "poseDetectedFrames": int(det.sum()),
        "hipCenterValidFrames": int(gf.hip_center_valid.sum()),
        "singleHipFallbackFrames": gf.single_hip_frames,
        "heelValidFrames": {s: int(gf.sides[s].heel_valid.sum()) for s in SIDES},
        "toeValidFrames": {s: int(gf.sides[s].toe_valid.sum()) for s in SIDES},
        "lowerBodyInvalidReasons": dict(sorted(counts.items())),
        "recordingDurationMs": _f(t[-1] - t[0]) if t.size > 1 else None,
        "medianIntervalMs": med,
        "maxIntervalMs": _f(iv.max()) if iv.size else None,
        "observedFps": _f(1000.0 / med) if med else None,
        "representativeTorsoScalePx": _f(gf.representative_scale_px),
        "torsoScaleRelativeIqr": _f(gf.torso_scale_relative_iqr),
        "segmentCount": 0,
        "segmentBreaks": {},
        "footObservationCoverageInValidWalking": {s: None for s in SIDES},
    }


def _event_dict(c: Candidate, id_of: dict[tuple[str, str, float], str]) -> dict[str, Any]:
    return {
        "eventId": id_of.get((c.side, c.event_type, c.t_ms)) if c.accepted else None,
        "eventType": c.event_type,
        "bodySide": c.side,
        "walkingSegmentId": c.segment_id if c.segment_id >= 0 else None,
        "timestampMs": round(c.t_ms, 3),
        "supportingFrameIndices": c.supporting_frames[:20],
        "candidatePeakValue": _f(c.value),
        "prominence": _f(c.prominence),
        "peakWidthMs": _f(c.width_ms),
        "detectionMethod": ENGINE_METHOD,
        "qualityStatus": "ACCEPTED_PROXY" if c.accepted else "REJECTED",
        "qualityFlags": sorted(set(c.flags)),
        "accepted": c.accepted,
        "rejectionReason": c.rejection_reason,
        "unit": "BODY_SCALE_RATIO",
    }


def _cycle_dict(c: Cycle) -> dict[str, Any]:
    return {
        "cycleId": c.cycle_id,
        "bodySide": c.side,
        "walkingSegmentId": c.segment_id,
        "startContactEventId": c.start_contact_event_id,
        "endContactEventId": c.end_contact_event_id,
        "footOffEventId": c.foot_off_event_id,
        "startTimeMs": round(c.start_ms, 3),
        "endTimeMs": round(c.end_ms, 3),
        "durationMs": _f(c.duration_ms),
        "cycleStatus": c.status,
        "strideTimeValid": c.stride_time_valid,
        "stanceProxyMs": _f(c.stance_ms),
        "swingProxyMs": _f(c.swing_ms),
        "stanceProxyPercent": _f(c.stance_percent),
        "swingProxyPercent": _f(c.swing_percent),
        "qualityFlags": sorted(set(c.flags)),
    }


def _stance_summary(complete: list[Cycle]) -> dict[str, Any]:
    by: dict[str, Any] = {}
    for side in SIDES:
        cs = [c for c in complete if c.side == side and c.stance_percent is not None]
        by[side] = {
            "cycleCount": len(cs),
            "medianStanceProxyPercent": _f(np.median([c.stance_percent for c in cs])) if cs else None,
            "medianSwingProxyPercent": _f(np.median([c.swing_percent for c in cs])) if cs else None,
            "medianStanceProxyMs": _f(np.median([c.stance_ms for c in cs])) if cs else None,
            "medianSwingProxyMs": _f(np.median([c.swing_ms for c in cs])) if cs else None,
        }
    any_cycle = any(v["cycleCount"] for v in by.values())
    return {
        "bySide": by,
        "naming": "STANCE_PROXY_SWING_PROXY_NOT_WEIGHT_BEARING",
        "unavailableReason": None if any_cycle else "NO_COMPLETE_CYCLE_WITH_FOOT_OFF",
    }


def _joint_angles(
    gf: GaitFrames, cycles: list[Cycle], cfg: GaitConfig
) -> tuple[dict[str, Any], dict[str, Any], dict[str, list[float]]]:
    t = gf.t
    keep = gf.keep
    metrics = {
        "KNEE_FLEXION_PROXY_DEG": lambda s: gf.sides[s].knee_flexion,
        "ANKLE_INCLUDED_ANGLE_DEG": lambda s: gf.sides[s].ankle_included,
        "TRUNK_THIGH_INCLUDED_ANGLE_DEG": lambda s: gf.sides[s].trunk_thigh,
    }
    by: dict[str, Any] = {}
    knee_ranges: dict[str, list[float]] = {"LEFT": [], "RIGHT": []}
    waves_out: dict[str, Any] = {}
    for side in SIDES:
        side_cycles = [c for c in cycles if c.side == side]
        per_metric: dict[str, Any] = {}
        for code, getter in metrics.items():
            a = np.where(keep, getter(side), np.nan)
            stats = [{"cycleId": c.cycle_id, **cycle_angle_stats(t, a, c.start_ms, c.end_ms)} for c in side_cycles]
            ranges = [s["observedRange"] for s in stats if s["observedRange"] is not None]
            if code == "KNEE_FLEXION_PROXY_DEG":
                knee_ranges[side] = ranges
            per_metric[code] = {
                "unit": "DEGREE",
                "cycles": stats,
                "medianObservedRange": _f(np.median(ranges)) if ranges else None,
                "medianOfCycleMedians": _f(np.median([s["median"] for s in stats if s["median"] is not None]))
                if any(s["median"] is not None for s in stats)
                else None,
            }
        lean = np.where(keep, gf.trunk_lean, np.nan)
        per_metric["SIDE_TRUNK_LEAN_DEG"] = {
            "unit": "DEGREE",
            "cycles": [
                {"cycleId": c.cycle_id, **cycle_angle_stats(t, lean, c.start_ms, c.end_ms)} for c in side_cycles
            ],
        }
        by[side] = per_metric
        knee = np.where(keep, gf.sides[side].knee_flexion, np.nan)
        waves = []
        for c in side_cycles:
            m = (
                np.isfinite(knee)
                & (t >= c.start_ms - cfg.max_waveform_gap_ms)
                & (t <= c.end_ms + cfg.max_waveform_gap_ms)
            )
            w, _ = normalize_cycle(t[m], knee[m], c.start_ms, c.end_ms, cfg.normalized_points, cfg.max_waveform_gap_ms)
            waves.append(w)
        agg = aggregate(waves)
        waves_out[side] = {
            **agg,
            "metric": "KNEE_FLEXION_PROXY_DEG",
            "unit": "DEGREE",
            "cycleDurationsMs": [c.duration_ms for c in side_cycles],
        }

    return (
        {
            "metrics": [
                {
                    "code": k,
                    "unit": METRIC_BY_CODE[k].unit,
                    "definition": METRIC_BY_CODE[k].definition,
                    "limitations": list(METRIC_BY_CODE[k].limitations),
                }
                for k in (
                    "KNEE_FLEXION_PROXY_DEG",
                    "ANKLE_INCLUDED_ANGLE_DEG",
                    "TRUNK_THIGH_INCLUDED_ANGLE_DEG",
                    "SIDE_TRUNK_LEAN_DEG",
                )
            ],
            "bySide": by,
            "basis": "OBSERVED_FRAMES_ONLY",
        },
        waves_out,
        knee_ranges,
    )


def _left_right_dtw(waves: dict[str, Any]) -> dict[str, Any] | None:
    left, right = waves.get("LEFT", {}).get("median"), waves.get("RIGHT", {}).get("median")
    if not left or not right or any(v is None for v in left) or any(v is None for v in right):
        return {
            "status": "COMPARISON_NOT_AVAILABLE",
            "reason": "INCOMPLETE_MEDIAN_WAVEFORM",
            "normalizedDistance": None,
        }
    try:
        r = dtw(
            np.asarray(left),
            np.asarray(right),
            feature_scale=DTW_FEATURE_SCALE_DEG,
            window_ratio=DTW_WINDOW_RATIO,
            max_length=1000,
        )
    except DtwInputError as e:
        return {"status": "COMPARISON_NOT_AVAILABLE", "reason": e.code, "normalizedDistance": None}
    if r is None:
        return {"status": "COMPARISON_NOT_AVAILABLE", "reason": "NO_ALLOWED_PATH", "normalizedDistance": None}
    return {
        "status": "COMPARED",
        "reason": None,
        "normalizedDistance": r.normalized_distance,
        "featureScaleDeg": DTW_FEATURE_SCALE_DEG,
        "windowRatio": DTW_WINDOW_RATIO,
        "interpretation": "SHAPE_DIFFERENCE_ON_NORMALIZED_TIME_NOT_A_SCORE",
    }


def _displacements(works: list[_SegWork], spans: list[Span], accepted: list[Ev], scale: float) -> dict[str, Any]:
    disp_px = 0.0
    for w in works:
        for sp in w.spans:
            if sp.label != "VALID_WALKING_SEGMENT":
                continue
            x = w.hip.smooth[sp.start_index : sp.end_index]
            x = x[np.isfinite(x)]
            if x.size:
                disp_px += float(abs(x[-1] - x[0]))
    seps: list[float] = []
    for e in accepted:
        if e.event_type != "INITIAL_CONTACT_PROXY":
            continue
        for w in works:
            g = w.heel["LEFT"]
            if g.t.size == 0 or not (g.t[0] <= e.t_ms <= g.t[-1]):
                continue
            i = int(round((e.t_ms - g.t[0]) / (g.t[1] - g.t[0]))) if g.t.size > 1 else 0
            lv, rv = w.heel["LEFT"].smooth[i], w.heel["RIGHT"].smooth[i]
            if np.isfinite(lv) and np.isfinite(rv):
                seps.append(abs(float(lv - rv)))
    return {
        "imagePlaneDisplacementPx": disp_px if spans else None,
        "normalizedFootSeparationAtContact": {
            "unit": "BODY_SCALE_RATIO",
            "count": len(seps),
            "median": _f(np.median(seps)) if seps else None,
            "note": "PROJECTED_IMAGE_DIFFERENCE_NOT_ANATOMICAL_STEP_LENGTH",
        },
        "representativeTorsoScalePx": scale,
        "disabledMetrics": ["STEP_LENGTH_CM", "STRIDE_LENGTH_CM", "WALKING_SPEED_MPS"],
    }


def _metrics(r: dict[str, Any]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []

    def add(code: str, value: float | None, unit: str) -> None:
        if value is not None:
            out.append({"code": code, "value": float(value), "unit": unit})

    add("ESTIMATED_STEP_COUNT", r["stepSummary"]["estimatedStepCount"], "count")
    add("CADENCE_STEPS_PER_MIN", r["cadenceSummary"]["value"], "steps_per_min")
    add(
        "MEAN_STEP_TIME_MS",
        r["cadenceSummary"]["meanStepTimeMs"] if r["cadenceSummary"]["value"] is not None else None,
        "ms",
    )
    for side in SIDES:
        add(f"{side}_MEDIAN_STRIDE_TIME_MS", r["strideSummary"]["bySide"].get(side, {}).get("medianStrideTimeMs"), "ms")
    return out


def _time_series(
    frames: FrameArrays, gf: GaitFrames, works: list[_SegWork], cycles: list[Cycle], accepted: list[Ev]
) -> dict[str, Any]:
    n = frames.count
    cols: dict[str, Any] = {
        "frameIndex": [int(x) for x in frames.frame_index],
        "timestampMs": [_f(x) for x in frames.relative_time_ms],
        "timestampValid": [bool(x) for x in gf.keep],
        "poseDetected": [bool(x) for x in frames.detected],
        "hipCenterValid": [bool(x) for x in gf.hip_center_valid],
        "trunkLeanDeg": _list(gf.trunk_lean, 3),
    }
    for side in SIDES:
        sd = gf.sides[side]
        p = side.lower()
        cols[f"{p}HeelRelative"] = _list(np.where(sd.heel_valid, sd.heel_rel, np.nan))
        cols[f"{p}ToeRelative"] = _list(np.where(sd.toe_valid, sd.toe_rel, np.nan))
        cols[f"{p}AnkleRelative"] = _list(np.where(sd.ankle_valid, sd.ankle_rel, np.nan))
        cols[f"{p}FootVertical"] = _list(np.where(sd.heel_valid, sd.foot_vertical, np.nan))
        cols[f"{p}KneeFlexionDeg"] = _list(sd.knee_flexion, 3)
        cols[f"{p}AnkleIncludedDeg"] = _list(sd.ankle_included, 3)
    seg_id: list[int | None] = [None] * n
    for w in works:
        for i in w.frame_idx.tolist():
            seg_id[i] = w.seg_id
    cols["segmentId"] = seg_id
    grids = []
    for w in works:
        g: dict[str, Any] = {
            "segmentId": w.seg_id,
            "startMs": float(w.hip.t[0]) if w.hip.t.size else None,
            "intervalMs": DEFAULT_CONFIG.resample_interval_ms,
            "length": int(w.hip.t.size),
            "validWalking": [bool(x) for x in w.valid_walk],
        }
        for side in SIDES:
            p = side.lower()
            g[f"{p}HeelRaw"] = _list(w.heel[side].raw)
            g[f"{p}HeelSmoothed"] = _list(w.heel[side].smooth)
            g[f"{p}HeelSupport"] = [bool(x) for x in w.heel[side].support]
            g[f"{p}ToeRaw"] = _list(w.toe[side].raw)
            g[f"{p}ToeSmoothed"] = _list(w.toe[side].smooth)
        grids.append(g)
    return {
        "frames": cols,
        "grids": grids,
        "acceptedEventIds": [e.event_id for e in accepted],
        "units": {"relative": "BODY_SCALE_RATIO", "angle": "DEGREE", "time": "MILLISECOND"},
    }
