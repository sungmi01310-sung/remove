"""Exercise Analysis Registry — 운동별 분석 정의(엔지니어링 설정)와 설정 해시.

원칙
- 경계값(threshold)은 '동작 이벤트를 인식하기 위한 엔지니어링 설정'이다. 환자에게 적합한 운동 목표·임상 기준이 아니다.
  thresholdSource로 출처를 구분한다(DEMO_ENGINEERING_CONFIG | THERAPIST_DEFINED_CONFIG).
- 정의는 불변 버전으로 관리한다(DB exercise_analysis_definitions).
  분석 실행 시 정의 전체 스냅샷과 해시를 결과에 저장하고,
  설정을 바꾸면 새 버전을 만든다(기존 결과에 소급 적용하지 않음).
- configurationHash = SHA-256(canonical JSON). canonical 규칙은 TS(백엔드)와 같다:
  키 정렬, 구분자 ",", ":", 정수값 float은 정수로 표기(20.0 → 20). 계약 Fixture가 두 언어의 결과가 같음을 검증한다.

경계값 관계(측정 Metric의 절대값 공간):
    lowerEnter < lowerExit < upperExit < upperEnter
motionDirection = INCREASING → 시작 구간 = 하단 구간(lower), 목표 구간 = 상단 구간(upper)
motionDirection = DECREASING → 시작 구간 = 상단 구간, 목표 구간 = 하단 구간
"""

from __future__ import annotations

import hashlib
import json
import math
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any

from app.analysis.exercise.constants import (
    DEFINITION_SCHEMA_VERSION,
    EXERCISE_TYPES,
    LEFT_ANKLE,
    LEFT_ELBOW,
    LEFT_HIP,
    LEFT_KNEE,
    LEFT_SHOULDER,
    LEFT_WRIST,
    RIGHT_ANKLE,
    RIGHT_ELBOW,
    RIGHT_HIP,
    RIGHT_KNEE,
    RIGHT_SHOULDER,
    RIGHT_WRIST,
    AngleConvention,
    BodySide,
    CaptureView,
    ExerciseType,
    MotionDirection,
    SmoothingMethod,
    ThresholdSource,
)
from app.analysis.exercise.exceptions import ExerciseNotSupported, InvalidExerciseConfiguration

# 운동별 Primary Metric 정의: (A, B=꼭짓점, C) 관절 인덱스, 각도 규칙, 관절 이름
_METRIC_SPECS: dict[str, dict[str, Any]] = {
    "ELBOW_FLEXION_PROXY_DEG": {
        "joint": "ELBOW",
        "convention": "FLEXION_PROXY_180_MINUS_INTERIOR",
        "interior_metric": "ELBOW_INTERIOR_ANGLE_DEG",
        "landmarks": {
            "LEFT": (LEFT_SHOULDER, LEFT_ELBOW, LEFT_WRIST),
            "RIGHT": (RIGHT_SHOULDER, RIGHT_ELBOW, RIGHT_WRIST),
        },
    },
    "KNEE_FLEXION_PROXY_DEG": {
        "joint": "KNEE",
        "convention": "FLEXION_PROXY_180_MINUS_INTERIOR",
        "interior_metric": "KNEE_INTERIOR_ANGLE_DEG",
        "landmarks": {
            "LEFT": (LEFT_HIP, LEFT_KNEE, LEFT_ANKLE),
            "RIGHT": (RIGHT_HIP, RIGHT_KNEE, RIGHT_ANKLE),
        },
    },
    "SHOULDER_ELEVATION_PROXY_DEG": {
        "joint": "SHOULDER",
        "convention": "INTERIOR_ANGLE",
        "interior_metric": None,
        "landmarks": {
            "LEFT": (LEFT_HIP, LEFT_SHOULDER, LEFT_ELBOW),
            "RIGHT": (RIGHT_HIP, RIGHT_SHOULDER, RIGHT_ELBOW),
        },
    },
}

PRIMARY_METRIC_BY_EXERCISE: dict[str, str] = {
    "ELBOW_FLEXION_EXTENSION": "ELBOW_FLEXION_PROXY_DEG",
    "KNEE_FLEXION_EXTENSION": "KNEE_FLEXION_PROXY_DEG",
    "LATERAL_ARM_RAISE": "SHOULDER_ELEVATION_PROXY_DEG",
}


def metric_spec(metric: str) -> dict[str, Any]:
    spec = _METRIC_SPECS.get(metric)
    if spec is None:
        raise ExerciseNotSupported(f"unsupported metric: {metric}")
    return spec


@dataclass(frozen=True)
class SmoothingConfig:
    method: SmoothingMethod
    window_ms: float
    poly_order: int
    resample_interval_ms: float
    median_window: int
    ema_tau_ms: float
    fallback: SmoothingMethod


@dataclass(frozen=True)
class DtwConfig:
    feature_scale_deg: float
    window_ratio: float
    max_sequence_length: int
    resample_interval_ms: float


@dataclass(frozen=True)
class ReferenceCompatibilityRules:
    require_same_capture_view: bool
    require_same_body_side: bool
    require_same_exercise_version: bool


@dataclass(frozen=True)
class ExerciseAnalysisDefinition:
    exercise_type: ExerciseType
    analysis_definition_version: str
    supported_sides: tuple[BodySide, ...]
    supported_capture_views: dict[BodySide, tuple[CaptureView, ...]]
    primary_metric: str
    angle_convention: AngleConvention
    required_landmarks: dict[BodySide, tuple[int, int, int]]
    motion_direction: MotionDirection
    lower_enter_threshold: float
    lower_exit_threshold: float
    upper_exit_threshold: float
    upper_enter_threshold: float
    min_amplitude_deg: float
    min_dwell_ms: float
    min_rep_duration_ms: float
    max_rep_duration_ms: float
    max_frame_gap_ms: float
    min_observation_coverage: float
    min_visibility: float
    min_presence: float
    min_vector_length_ratio: float
    max_interpolation_gap_ms: float
    min_segment_duration_ms: float
    smoothing: SmoothingConfig
    dtw: DtwConfig
    reference_compatibility: ReferenceCompatibilityRules
    threshold_source: ThresholdSource
    schema_version: str = DEFINITION_SCHEMA_VERSION
    raw: dict[str, Any] = field(default_factory=dict, compare=False, repr=False)

    # ── 시작·목표 구간을 '증가 방향' 공간(s)으로 통일 ───────────────────────────
    @property
    def direction_sign(self) -> float:
        return 1.0 if self.motion_direction == "INCREASING" else -1.0

    def excursion_thresholds(self) -> tuple[float, float, float, float]:
        """s = sign·value 공간의 (startEnter, startExit, targetExit, targetEnter). 항상 증가 순서."""
        if self.motion_direction == "INCREASING":
            return (
                self.lower_enter_threshold,
                self.lower_exit_threshold,
                self.upper_exit_threshold,
                self.upper_enter_threshold,
            )
        return (
            -self.upper_enter_threshold,
            -self.upper_exit_threshold,
            -self.lower_exit_threshold,
            -self.lower_enter_threshold,
        )

    def to_snapshot(self) -> dict[str, Any]:
        return definition_to_snapshot(self)

    def configuration_hash(self) -> str:
        return configuration_hash(self.to_snapshot())


# ── canonical JSON / hash (TS와 같은 규칙) ─────────────────────────────────────


_MAX_SAFE_INT = 2**53 - 1


def _js_number(value: float | int) -> str:
    """ECMAScript Number::toString과 같은 표기(TS JSON.stringify와 같은 바이트를 만들기 위함).

    Python repr은 1e-05·1e+16처럼 지수 표기 기준이 JS와 달라 해시가 어긋난다. repr의 최단 자릿수를 그대로 쓰고
    소수점 위치 규칙만 JS에 맞춘다(정수 값 float은 정수로).
    """
    if isinstance(value, int):
        if abs(value) > _MAX_SAFE_INT:
            raise InvalidExerciseConfiguration("integer exceeds the JavaScript safe integer range")
        return str(value)
    if not math.isfinite(value):
        raise InvalidExerciseConfiguration("configuration values must be finite")
    if value.is_integer() and abs(value) > _MAX_SAFE_INT:
        # TS(Number.isSafeInteger)와 같은 규칙 — 정밀도를 잃는 큰 정수 값은 설정으로 허용하지 않는다
        raise InvalidExerciseConfiguration("number exceeds the JavaScript safe integer range")
    if value == 0:
        return "0"
    sign = "-" if value < 0 else ""
    dec = Decimal(repr(abs(value)))
    _, digits_t, exp = dec.as_tuple()
    digits = "".join(map(str, digits_t)).rstrip("0") or "0"
    k = len(digits)
    n = len(digits_t) + int(exp)  # 소수점 위치(10^(n−1) ≤ x < 10^n)
    if k <= n <= 21:
        out = digits + "0" * (n - k)
    elif 0 < n <= 21:
        out = digits[:n] + "." + digits[n:]
    elif -6 < n <= 0:
        out = "0." + "0" * (-n) + digits
    else:
        e = n - 1
        mant = digits if k == 1 else digits[0] + "." + digits[1:]
        out = f"{mant}e{'+' if e >= 0 else '-'}{abs(e)}"
    return sign + out


def _canon_write(value: Any, out: list[str]) -> None:
    if value is None:
        out.append("null")
    elif value is True:
        out.append("true")
    elif value is False:
        out.append("false")
    elif isinstance(value, str):
        out.append(json.dumps(value, ensure_ascii=False))
    elif isinstance(value, (int, float)):
        out.append(_js_number(value))
    elif isinstance(value, dict):
        out.append("{")
        for i, key in enumerate(sorted(value, key=str)):
            if not isinstance(key, str):
                raise InvalidExerciseConfiguration("configuration keys must be strings")
            if i:
                out.append(",")
            out.append(json.dumps(key, ensure_ascii=False))
            out.append(":")
            _canon_write(value[key], out)
        out.append("}")
    elif isinstance(value, (list, tuple)):
        out.append("[")
        for i, v in enumerate(value):
            if i:
                out.append(",")
            _canon_write(v, out)
        out.append("]")
    else:
        raise InvalidExerciseConfiguration(f"unsupported configuration value: {type(value).__name__}")


def canonical_json(value: Any) -> str:
    """정렬된 키, 공백 없음, JS 숫자 표기. TS canonicalJson(packages/shared-types)과 같은 문자열."""
    out: list[str] = []
    _canon_write(value, out)
    return "".join(out)


def configuration_hash(snapshot: dict[str, Any]) -> str:
    return hashlib.sha256(canonical_json(snapshot).encode("utf-8")).hexdigest()


# ── 스냅샷 ↔ 정의 ─────────────────────────────────────────────────────────────


def definition_to_snapshot(d: ExerciseAnalysisDefinition) -> dict[str, Any]:
    return {
        "schemaVersion": d.schema_version,
        "exerciseType": d.exercise_type,
        "analysisDefinitionVersion": d.analysis_definition_version,
        "supportedSides": list(d.supported_sides),
        "supportedCaptureViews": {k: list(v) for k, v in d.supported_capture_views.items()},
        "primaryMetric": d.primary_metric,
        "angleConvention": d.angle_convention,
        "requiredLandmarks": {k: list(v) for k, v in d.required_landmarks.items()},
        "motionDirection": d.motion_direction,
        "lowerEnterThreshold": d.lower_enter_threshold,
        "lowerExitThreshold": d.lower_exit_threshold,
        "upperExitThreshold": d.upper_exit_threshold,
        "upperEnterThreshold": d.upper_enter_threshold,
        "minAmplitudeDeg": d.min_amplitude_deg,
        "minDwellMs": d.min_dwell_ms,
        "minRepDurationMs": d.min_rep_duration_ms,
        "maxRepDurationMs": d.max_rep_duration_ms,
        "maxFrameGapMs": d.max_frame_gap_ms,
        "minObservationCoverage": d.min_observation_coverage,
        "minVisibility": d.min_visibility,
        "minPresence": d.min_presence,
        "minVectorLengthRatio": d.min_vector_length_ratio,
        "maxInterpolationGapMs": d.max_interpolation_gap_ms,
        "minSegmentDurationMs": d.min_segment_duration_ms,
        "smoothing": {
            "method": d.smoothing.method,
            "windowMs": d.smoothing.window_ms,
            "polyOrder": d.smoothing.poly_order,
            "resampleIntervalMs": d.smoothing.resample_interval_ms,
            "medianWindow": d.smoothing.median_window,
            "emaTauMs": d.smoothing.ema_tau_ms,
            "fallback": d.smoothing.fallback,
        },
        "dtw": {
            "featureScaleDeg": d.dtw.feature_scale_deg,
            "windowRatio": d.dtw.window_ratio,
            "maxSequenceLength": d.dtw.max_sequence_length,
            "resampleIntervalMs": d.dtw.resample_interval_ms,
        },
        "referenceCompatibilityRules": {
            "requireSameCaptureView": d.reference_compatibility.require_same_capture_view,
            "requireSameBodySide": d.reference_compatibility.require_same_body_side,
            "requireSameExerciseVersion": d.reference_compatibility.require_same_exercise_version,
        },
        "thresholdSource": d.threshold_source,
    }


def _num(src: dict[str, Any], key: str) -> float:
    v = src.get(key)
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(float(v)):
        raise InvalidExerciseConfiguration(f"{key} must be a finite number")
    return float(v)


def _int(src: dict[str, Any], key: str) -> int:
    v = src.get(key)
    if isinstance(v, bool) or not isinstance(v, int):
        raise InvalidExerciseConfiguration(f"{key} must be an integer")
    return v


def _str(src: dict[str, Any], key: str, allowed: tuple[str, ...]) -> str:
    v = src.get(key)
    if v not in allowed:
        raise InvalidExerciseConfiguration(f"{key} must be one of {allowed}")
    return str(v)


def _bool(src: dict[str, Any], key: str) -> bool:
    v = src.get(key)
    if not isinstance(v, bool):
        raise InvalidExerciseConfiguration(f"{key} must be boolean")
    return v


_SMOOTHING = ("SAVITZKY_GOLAY", "MEDIAN", "EMA", "NONE")

# 허용 키(알 수 없는 키는 거부 — 오타 난 설정이 해시에는 들어가고 분석에는 적용되지 않는 일을 막는다)
_TOP_KEYS = frozenset(
    {
        "schemaVersion", "analysisDefinitionVersion", "exerciseType", "primaryMetric", "angleConvention",
        "supportedSides", "supportedCaptureViews", "requiredLandmarks", "motionDirection",
        "lowerEnterThreshold", "lowerExitThreshold", "upperExitThreshold", "upperEnterThreshold",
        "minAmplitudeDeg", "minDwellMs", "minRepDurationMs", "maxRepDurationMs", "maxFrameGapMs",
        "minObservationCoverage", "minVisibility", "minPresence", "minVectorLengthRatio",
        "maxInterpolationGapMs", "minSegmentDurationMs", "smoothing", "dtw", "referenceCompatibilityRules",
        "thresholdSource",
    }
)  # fmt: skip
_SMOOTHING_KEYS = frozenset(
    {"method", "windowMs", "polyOrder", "resampleIntervalMs", "medianWindow", "emaTauMs", "fallback"}
)
_DTW_KEYS = frozenset({"featureScaleDeg", "windowRatio", "maxSequenceLength", "resampleIntervalMs"})
_RULE_KEYS = frozenset({"requireSameCaptureView", "requireSameBodySide", "requireSameExerciseVersion"})


def _exact_keys(obj: dict[str, Any], allowed: frozenset[str], where: str) -> None:
    extra = sorted(set(obj) - allowed)
    if extra:
        raise InvalidExerciseConfiguration(f"unknown keys in {where}: {', '.join(extra)}")


def definition_from_snapshot(snapshot: dict[str, Any]) -> ExerciseAnalysisDefinition:
    """DB 스냅샷 → 정의. 구조·값 범위·경계값 관계를 검증한다(위반 시 INVALID_EXERCISE_CONFIGURATION)."""
    if not isinstance(snapshot, dict):
        raise InvalidExerciseConfiguration("definition snapshot must be an object")
    _exact_keys(snapshot, _TOP_KEYS, "definition")
    if snapshot.get("schemaVersion") != DEFINITION_SCHEMA_VERSION:
        raise InvalidExerciseConfiguration("unsupported definition schema version")
    exercise_type = _str(snapshot, "exerciseType", EXERCISE_TYPES)
    primary = _str(snapshot, "primaryMetric", tuple(_METRIC_SPECS))
    if PRIMARY_METRIC_BY_EXERCISE[exercise_type] != primary:
        raise InvalidExerciseConfiguration("primaryMetric does not match exerciseType")
    spec = metric_spec(primary)
    convention = _str(snapshot, "angleConvention", ("FLEXION_PROXY_180_MINUS_INTERIOR", "INTERIOR_ANGLE"))
    if convention != spec["convention"]:
        raise InvalidExerciseConfiguration("angleConvention does not match primaryMetric")
    sides_raw = snapshot.get("supportedSides")
    if not isinstance(sides_raw, list) or not sides_raw or any(s not in ("LEFT", "RIGHT") for s in sides_raw):
        raise InvalidExerciseConfiguration("supportedSides must be a non-empty list of LEFT/RIGHT")
    sides: tuple[BodySide, ...] = tuple(sides_raw)  # type: ignore[arg-type]
    views_raw = snapshot.get("supportedCaptureViews")
    lm_raw = snapshot.get("requiredLandmarks")
    if not isinstance(views_raw, dict) or not isinstance(lm_raw, dict):
        raise InvalidExerciseConfiguration("supportedCaptureViews/requiredLandmarks must be objects")
    views: dict[BodySide, tuple[CaptureView, ...]] = {}
    landmarks: dict[BodySide, tuple[int, int, int]] = {}
    for side in sides:
        v = views_raw.get(side)
        if not isinstance(v, list) or not v or any(x not in ("FRONT", "LEFT_SIDE", "RIGHT_SIDE") for x in v):
            raise InvalidExerciseConfiguration(f"supportedCaptureViews.{side} invalid")
        views[side] = tuple(v)
        lm = lm_raw.get(side)
        if not isinstance(lm, list) or tuple(lm) != tuple(spec["landmarks"][side]):
            # 각도 정의와 Landmark가 어긋나면 다른 각도를 계산하게 된다 — 거부
            raise InvalidExerciseConfiguration(f"requiredLandmarks.{side} does not match metric definition")
        landmarks[side] = tuple(lm)  # type: ignore[assignment]
    smoothing_raw = snapshot.get("smoothing")
    dtw_raw = snapshot.get("dtw")
    rules_raw = snapshot.get("referenceCompatibilityRules")
    if not isinstance(smoothing_raw, dict) or not isinstance(dtw_raw, dict) or not isinstance(rules_raw, dict):
        raise InvalidExerciseConfiguration("smoothing/dtw/referenceCompatibilityRules must be objects")
    _exact_keys(smoothing_raw, _SMOOTHING_KEYS, "smoothing")
    _exact_keys(dtw_raw, _DTW_KEYS, "dtw")
    _exact_keys(rules_raw, _RULE_KEYS, "referenceCompatibilityRules")
    for side in set(views_raw) | set(lm_raw):
        if side not in sides:
            raise InvalidExerciseConfiguration("supportedCaptureViews/requiredLandmarks contain an unsupported side")
    d = ExerciseAnalysisDefinition(
        exercise_type=exercise_type,  # type: ignore[arg-type]
        analysis_definition_version=str(snapshot.get("analysisDefinitionVersion") or ""),
        supported_sides=sides,
        supported_capture_views=views,
        primary_metric=primary,
        angle_convention=convention,  # type: ignore[arg-type]
        required_landmarks=landmarks,
        motion_direction=_str(snapshot, "motionDirection", ("INCREASING", "DECREASING")),  # type: ignore[arg-type]
        lower_enter_threshold=_num(snapshot, "lowerEnterThreshold"),
        lower_exit_threshold=_num(snapshot, "lowerExitThreshold"),
        upper_exit_threshold=_num(snapshot, "upperExitThreshold"),
        upper_enter_threshold=_num(snapshot, "upperEnterThreshold"),
        min_amplitude_deg=_num(snapshot, "minAmplitudeDeg"),
        min_dwell_ms=_num(snapshot, "minDwellMs"),
        min_rep_duration_ms=_num(snapshot, "minRepDurationMs"),
        max_rep_duration_ms=_num(snapshot, "maxRepDurationMs"),
        max_frame_gap_ms=_num(snapshot, "maxFrameGapMs"),
        min_observation_coverage=_num(snapshot, "minObservationCoverage"),
        min_visibility=_num(snapshot, "minVisibility"),
        min_presence=_num(snapshot, "minPresence"),
        min_vector_length_ratio=_num(snapshot, "minVectorLengthRatio"),
        max_interpolation_gap_ms=_num(snapshot, "maxInterpolationGapMs"),
        min_segment_duration_ms=_num(snapshot, "minSegmentDurationMs"),
        smoothing=SmoothingConfig(
            method=_str(smoothing_raw, "method", _SMOOTHING),  # type: ignore[arg-type]
            window_ms=_num(smoothing_raw, "windowMs"),
            poly_order=_int(smoothing_raw, "polyOrder"),
            resample_interval_ms=_num(smoothing_raw, "resampleIntervalMs"),
            median_window=_int(smoothing_raw, "medianWindow"),
            ema_tau_ms=_num(smoothing_raw, "emaTauMs"),
            fallback=_str(smoothing_raw, "fallback", _SMOOTHING),  # type: ignore[arg-type]
        ),
        dtw=DtwConfig(
            feature_scale_deg=_num(dtw_raw, "featureScaleDeg"),
            window_ratio=_num(dtw_raw, "windowRatio"),
            max_sequence_length=_int(dtw_raw, "maxSequenceLength"),
            resample_interval_ms=_num(dtw_raw, "resampleIntervalMs"),
        ),
        reference_compatibility=ReferenceCompatibilityRules(
            require_same_capture_view=_bool(rules_raw, "requireSameCaptureView"),
            require_same_body_side=_bool(rules_raw, "requireSameBodySide"),
            require_same_exercise_version=_bool(rules_raw, "requireSameExerciseVersion"),
        ),
        threshold_source=_str(snapshot, "thresholdSource", ("DEMO_ENGINEERING_CONFIG", "THERAPIST_DEFINED_CONFIG")),  # type: ignore[arg-type]
        raw=dict(snapshot),
    )
    validate_definition(d)
    return d


def validate_definition(d: ExerciseAnalysisDefinition) -> None:
    """설정값 관계 검증(분석 작업 생성 단계와 엔진 실행 단계 모두에서 호출)."""
    if not d.analysis_definition_version or len(d.analysis_definition_version) > 40:
        raise InvalidExerciseConfiguration("analysisDefinitionVersion required")
    for name in ("lower_enter_threshold", "lower_exit_threshold", "upper_exit_threshold", "upper_enter_threshold"):
        v = getattr(d, name)
        if not 0.0 <= v <= 180.0:
            raise InvalidExerciseConfiguration(f"{name} must be within 0..180 degrees")
    if not (d.lower_enter_threshold < d.lower_exit_threshold < d.upper_exit_threshold < d.upper_enter_threshold):
        raise InvalidExerciseConfiguration("thresholds must satisfy lowerEnter < lowerExit < upperExit < upperEnter")
    span = d.upper_enter_threshold - d.lower_enter_threshold
    if not 0.0 < d.min_amplitude_deg <= span:
        raise InvalidExerciseConfiguration("minAmplitudeDeg must be within (0, upperEnter - lowerEnter]")
    if d.min_dwell_ms < 0 or d.min_dwell_ms > 5000:
        raise InvalidExerciseConfiguration("minDwellMs must be within 0..5000")
    if not 0 < d.min_rep_duration_ms < d.max_rep_duration_ms <= 120_000:
        raise InvalidExerciseConfiguration("minRepDurationMs < maxRepDurationMs <= 120000 required")
    if not 0 < d.max_frame_gap_ms <= 5000:
        raise InvalidExerciseConfiguration("maxFrameGapMs must be within (0, 5000]")
    if not 0.0 < d.min_observation_coverage <= 1.0:
        raise InvalidExerciseConfiguration("minObservationCoverage must be within (0, 1]")
    for name in ("min_visibility", "min_presence"):
        if not 0.0 <= getattr(d, name) <= 1.0:
            raise InvalidExerciseConfiguration(f"{name} must be within 0..1")
    if not 0.0 < d.min_vector_length_ratio < 0.5:
        raise InvalidExerciseConfiguration("minVectorLengthRatio must be within (0, 0.5)")
    if not 0 <= d.max_interpolation_gap_ms < d.max_frame_gap_ms:
        raise InvalidExerciseConfiguration("maxInterpolationGapMs must be < maxFrameGapMs")
    if d.min_segment_duration_ms < 0:
        raise InvalidExerciseConfiguration("minSegmentDurationMs must be >= 0")
    s = d.smoothing
    if s.method == "SAVITZKY_GOLAY" or s.fallback == "SAVITZKY_GOLAY":
        if not 0 < s.poly_order <= 5 or s.window_ms <= 0 or s.resample_interval_ms <= 0:
            raise InvalidExerciseConfiguration("invalid Savitzky-Golay configuration")
    if s.fallback == "SAVITZKY_GOLAY":
        raise InvalidExerciseConfiguration("fallback must not be SAVITZKY_GOLAY")
    if s.median_window < 1 or s.median_window % 2 == 0 or s.median_window > 31:
        raise InvalidExerciseConfiguration("medianWindow must be an odd integer within 1..31")
    if s.ema_tau_ms <= 0:
        raise InvalidExerciseConfiguration("emaTauMs must be > 0")
    t = d.dtw
    if t.feature_scale_deg <= 0 or not 0.0 <= t.window_ratio <= 1.0:
        raise InvalidExerciseConfiguration("invalid DTW feature scale / window ratio")
    if not 2 <= t.max_sequence_length <= 2000 or t.resample_interval_ms <= 0:
        raise InvalidExerciseConfiguration("invalid DTW sequence limit / resample interval")
    for side in d.supported_sides:
        if side not in d.supported_capture_views or side not in d.required_landmarks:
            raise InvalidExerciseConfiguration(f"side {side} lacks views or landmarks")


# ── 기본 DEMO 정의(시드·테스트 공통 원본) ─────────────────────────────────────
# 숫자는 '동작 이벤트 인식용 엔지니어링 설정'이며 임상 기준·운동 목표가 아니다.

_COMMON: dict[str, Any] = {
    "schemaVersion": DEFINITION_SCHEMA_VERSION,
    "analysisDefinitionVersion": "1.0.0",
    "supportedSides": ["LEFT", "RIGHT"],
    "minDwellMs": 200,
    "minRepDurationMs": 800,
    "maxRepDurationMs": 15000,
    "maxFrameGapMs": 500,
    "minObservationCoverage": 0.7,
    "minVisibility": 0.5,
    "minPresence": 0.5,
    "minVectorLengthRatio": 0.02,
    "maxInterpolationGapMs": 250,
    "minSegmentDurationMs": 1000,
    "smoothing": {
        "method": "SAVITZKY_GOLAY",
        "windowMs": 300,
        "polyOrder": 2,
        "resampleIntervalMs": 33,
        "medianWindow": 5,
        "emaTauMs": 120,
        "fallback": "MEDIAN",
    },
    "dtw": {"featureScaleDeg": 90, "windowRatio": 0.25, "maxSequenceLength": 600, "resampleIntervalMs": 50},
    "referenceCompatibilityRules": {
        "requireSameCaptureView": True,
        "requireSameBodySide": False,
        "requireSameExerciseVersion": False,
    },
    "thresholdSource": "DEMO_ENGINEERING_CONFIG",
}

DEMO_DEFINITION_SNAPSHOTS: dict[str, dict[str, Any]] = {
    # 측면 촬영(측정하는 쪽이 카메라를 향함). 시작=팔을 편 구간(굽힘 추정값 낮음) → 굽힌 구간 → 복귀
    "ELBOW_FLEXION_EXTENSION": {
        **_COMMON,
        "exerciseType": "ELBOW_FLEXION_EXTENSION",
        "primaryMetric": "ELBOW_FLEXION_PROXY_DEG",
        "angleConvention": "FLEXION_PROXY_180_MINUS_INTERIOR",
        "supportedCaptureViews": {"LEFT": ["LEFT_SIDE"], "RIGHT": ["RIGHT_SIDE"]},
        "requiredLandmarks": {
            "LEFT": [LEFT_SHOULDER, LEFT_ELBOW, LEFT_WRIST],
            "RIGHT": [RIGHT_SHOULDER, RIGHT_ELBOW, RIGHT_WRIST],
        },
        "motionDirection": "INCREASING",
        "lowerEnterThreshold": 30,
        "lowerExitThreshold": 40,
        "upperExitThreshold": 80,
        "upperEnterThreshold": 90,
        "minAmplitudeDeg": 45,
    },
    # 앉은 자세 무릎 펴기(기존 DEMO_KNEE_MOTION): 시작=굽힌 구간(굽힘 추정값 높음) → 편 구간 → 복귀
    "KNEE_FLEXION_EXTENSION": {
        **_COMMON,
        "exerciseType": "KNEE_FLEXION_EXTENSION",
        "primaryMetric": "KNEE_FLEXION_PROXY_DEG",
        "angleConvention": "FLEXION_PROXY_180_MINUS_INTERIOR",
        "supportedCaptureViews": {"LEFT": ["LEFT_SIDE"], "RIGHT": ["RIGHT_SIDE"]},
        "requiredLandmarks": {
            "LEFT": [LEFT_HIP, LEFT_KNEE, LEFT_ANKLE],
            "RIGHT": [RIGHT_HIP, RIGHT_KNEE, RIGHT_ANKLE],
        },
        "motionDirection": "DECREASING",
        "lowerEnterThreshold": 25,
        "lowerExitThreshold": 35,
        "upperExitThreshold": 60,
        "upperEnterThreshold": 70,
        "minAmplitudeDeg": 35,
    },
    # 정면 촬영. 시작=팔을 내린 구간 → 옆으로 든 구간 → 복귀
    "LATERAL_ARM_RAISE": {
        **_COMMON,
        "exerciseType": "LATERAL_ARM_RAISE",
        "primaryMetric": "SHOULDER_ELEVATION_PROXY_DEG",
        "angleConvention": "INTERIOR_ANGLE",
        "supportedCaptureViews": {"LEFT": ["FRONT"], "RIGHT": ["FRONT"]},
        "requiredLandmarks": {
            "LEFT": [LEFT_HIP, LEFT_SHOULDER, LEFT_ELBOW],
            "RIGHT": [RIGHT_HIP, RIGHT_SHOULDER, RIGHT_ELBOW],
        },
        "motionDirection": "INCREASING",
        "lowerEnterThreshold": 30,
        "lowerExitThreshold": 40,
        "upperExitThreshold": 70,
        "upperEnterThreshold": 80,
        "minAmplitudeDeg": 35,
    },
}


def demo_definition(exercise_type: str) -> ExerciseAnalysisDefinition:
    snap = DEMO_DEFINITION_SNAPSHOTS.get(exercise_type)
    if snap is None:
        raise ExerciseNotSupported(f"unsupported exercise type: {exercise_type}")
    return definition_from_snapshot(json.loads(json.dumps(snap)))


def capture_view_supported(d: ExerciseAnalysisDefinition, side: BodySide, view: str) -> bool:
    return side in d.supported_sides and view in d.supported_capture_views.get(side, ())
