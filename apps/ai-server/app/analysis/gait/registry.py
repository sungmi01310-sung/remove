"""보행 알고리즘 설정(버전·해시)과 Metric Registry(문서 88·90).

- 모든 임계값은 **기술 검증용 엔지니어링 설정**이며 의료 기준이 아니다. 결과에 algorithmConfigHash로 기록한다.
- 해시는 STEP 10 canonical JSON(TS와 같은 규칙)으로 계산한다 — 같은 설정 → 같은 해시.
- Metric Registry: 각 Metric의 단위·좌표계·Landmark·정의·지원 촬영 방향·활성 여부.
  실제 거리(cm·m/s)는 공간 보정이 없으므로 비활성(enabled=False)으로 등록만 한다.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any

from app.analysis.exercise.registry import SmoothingConfig, configuration_hash
from app.analysis.gait.constants import ALGORITHM_VERSION, COORDINATE_SYSTEM


@dataclass(frozen=True)
class GaitConfig:
    algorithm_version: str = ALGORITHM_VERSION
    # Landmark 사용 조건(STEP 08 품질 정책과 동일)
    min_visibility: float = 0.5
    min_presence: float = 0.5
    # 시계열
    max_frame_gap_ms: float = 500.0  # 이보다 긴 기록 간격 → 구간 분리
    max_interpolation_gap_ms: float = 120.0  # 이 이하의 짧은 결측만 선형 보간
    min_observed_fps: float = 12.0  # 실제 관측 Timestamp 기준(재표본화 FPS 아님)
    # 분석에 필요한 최소 프레임 수(Timestamp 유효 프레임). STEP 12 1.0.0의 기준값 10을 그대로 명시한 것(약화 아님)
    min_analysis_frames: int = 10
    resample_interval_ms: float = 10.0  # 필터·Peak 검출용 균일 격자(관측 정보가 늘어나지 않음)
    min_segment_duration_ms: float = 2000.0  # 유효 보행 구간 최소 길이
    # Smoothing(STEP 10 모듈 재사용) — 기본 SG, 짧은 구간은 MEDIAN
    smoothing_method: str = "SAVITZKY_GOLAY"
    smoothing_window_ms: float = 150.0
    smoothing_poly_order: int = 2
    smoothing_median_window: int = 5
    smoothing_fallback: str = "MEDIAN"
    # 몸통 기준 길이(torsoScale) 안정성: (Q3−Q1)/median 이 값 초과 → TORSO_SCALE_UNSTABLE
    max_torso_scale_relative_iqr: float = 0.25
    min_torso_scale_px: float = 20.0
    # 진행 방향·보행 구간(몸통 길이/초)
    speed_window_ms: float = 500.0
    min_walking_speed: float = 0.25
    min_total_displacement: float = 1.0  # 전체 이동량(몸통 길이 배수) 미만이면 STATIONARY
    min_direction_consistency: float = 0.8
    turn_min_duration_ms: float = 300.0
    # 주기 분석(한 발 Signal의 반복 = Stride 주파수 후보)
    min_stride_frequency_hz: float = 0.4
    max_stride_frequency_hz: float = 2.5
    harmonic_power_ratio: float = 0.5  # f/2 성분이 f 성분의 이 비율 이상이면 f/2를 기본 주기로
    min_periodicity_autocorr: float = 0.3
    # 이벤트 후보
    min_peak_prominence: float = 0.12  # BODY_SCALE_RATIO
    min_event_interval_ms: float = 250.0  # 같은 발·같은 이벤트 최소 간격
    peak_support_ms: float = 60.0  # 이 시간 안에 실제 관측 프레임이 있어야 확정(보간만으로 만든 Peak 금지)
    velocity_window_ms: float = 80.0
    # 시간 Metric 유효 범위(측정 오류 걸러내기 — 의료 기준 아님)
    min_step_time_ms: float = 250.0
    max_step_time_ms: float = 1500.0
    min_stride_time_ms: float = 500.0
    max_stride_time_ms: float = 3000.0
    stride_missed_event_ratio: float = 1.6  # 중앙값 대비 이 배수 초과 → POSSIBLE_MISSED_EVENT
    min_step_intervals: int = 3
    min_cycles_for_variability: int = 4
    min_per_side_for_symmetry: int = 2
    symmetry_min_denominator: float = 1e-6
    # 시간 정규화
    normalized_points: int = 101
    max_waveform_gap_ms: float = 120.0
    # Butterworth(필터 비교 실험 전용 — 엔진 기본 경로에서는 쓰지 않음)
    butterworth_cutoff_hz: float = 6.0
    butterworth_order: int = 4
    coordinate_system: str = COORDINATE_SYSTEM
    disabled_metrics: tuple[str, ...] = field(default=("STEP_LENGTH_CM", "STRIDE_LENGTH_CM", "WALKING_SPEED_MPS"))

    def smoothing(self) -> SmoothingConfig:
        return SmoothingConfig(
            method=self.smoothing_method,  # type: ignore[arg-type]
            window_ms=self.smoothing_window_ms,
            poly_order=self.smoothing_poly_order,
            resample_interval_ms=self.resample_interval_ms,
            median_window=self.smoothing_median_window,
            ema_tau_ms=100.0,
            fallback=self.smoothing_fallback,  # type: ignore[arg-type]
        )

    def to_snapshot(self) -> dict[str, Any]:
        d = asdict(self)
        d["disabled_metrics"] = list(self.disabled_metrics)
        return {k: d[k] for k in sorted(d)}

    def config_hash(self) -> str:
        return configuration_hash(self.to_snapshot())


DEFAULT_CONFIG = GaitConfig()


@dataclass(frozen=True)
class MetricSpec:
    code: str
    unit: str
    kind: str  # TEMPORAL | COUNT | ANGLE | DISPLACEMENT | RATIO
    coordinate_system: str | None
    landmarks: tuple[str, ...]
    definition: str
    supported_views: tuple[str, ...]
    enabled: bool = True
    limitations: tuple[str, ...] = ()


_SIDE = ("LEFT_SIDE", "RIGHT_SIDE")
_EVENT_LIMITS = ("EVENTS_ARE_KINEMATIC_PROXIES", "UNVALIDATED_EVENT_ESTIMATION")

METRICS: tuple[MetricSpec, ...] = (
    MetricSpec(
        "ESTIMATED_STEP_COUNT",
        "COUNT",
        "COUNT",
        None,
        ("HEEL", "HIP"),
        "관측 구간에서 확정한 INITIAL_CONTACT_PROXY 수(녹화 밖·시작 전 걸음은 추정하지 않음)",
        _SIDE,
        limitations=_EVENT_LIMITS,
    ),
    MetricSpec(
        "STEP_TIME_MS",
        "MILLISECOND",
        "TEMPORAL",
        None,
        ("HEEL", "HIP"),
        "반대쪽 발의 연속 INITIAL_CONTACT_PROXY 사이 시간(같은 구간·순서 일치·공백 없음)",
        _SIDE,
        limitations=_EVENT_LIMITS,
    ),
    MetricSpec(
        "STRIDE_TIME_MS",
        "MILLISECOND",
        "TEMPORAL",
        None,
        ("HEEL", "HIP"),
        "같은 발의 연속 INITIAL_CONTACT_PROXY 사이 시간",
        _SIDE,
        limitations=_EVENT_LIMITS,
    ),
    MetricSpec(
        "CADENCE_STEPS_PER_MIN",
        "STEPS_PER_MINUTE",
        "TEMPORAL",
        None,
        ("HEEL", "HIP"),
        "60 × 유효 Step Interval 수 / 유효 Step Interval 총 시간(초) — 관측 공백은 분모에서 제외",
        _SIDE,
        limitations=_EVENT_LIMITS,
    ),
    MetricSpec(
        "STANCE_PROXY_PERCENT",
        "PERCENT",
        "RATIO",
        None,
        ("HEEL", "FOOT_INDEX", "HIP"),
        "100 × (FO − IC1) / (IC2 − IC1), IC1 < FO < IC2 같은 구간에서만",
        _SIDE,
        limitations=(*_EVENT_LIMITS, "NOT_WEIGHT_BEARING_MEASUREMENT"),
    ),
    MetricSpec(
        "SWING_PROXY_PERCENT",
        "PERCENT",
        "RATIO",
        None,
        ("HEEL", "FOOT_INDEX", "HIP"),
        "100 × (IC2 − FO) / (IC2 − IC1)",
        _SIDE,
        limitations=(*_EVENT_LIMITS, "NOT_WEIGHT_BEARING_MEASUREMENT"),
    ),
    MetricSpec(
        "KNEE_FLEXION_PROXY_DEG",
        "DEGREE",
        "ANGLE",
        COORDINATE_SYSTEM,
        ("HIP", "KNEE", "ANKLE"),
        "180° − 내부각(Hip−Knee−Ankle), 영상 투영 2D 각도",
        _SIDE,
        limitations=("PROJECTED_2D_ANGLE", "NOT_GONIOMETER_MEASUREMENT"),
    ),
    MetricSpec(
        "ANKLE_INCLUDED_ANGLE_DEG",
        "DEGREE",
        "ANGLE",
        COORDINATE_SYSTEM,
        ("KNEE", "ANKLE", "FOOT_INDEX"),
        "내부각(Knee−Ankle−Foot Index). 실제 발목 배측굴곡(Dorsiflexion)과 같지 않음",
        _SIDE,
        limitations=("PROJECTED_2D_ANGLE", "NOT_ANKLE_DORSIFLEXION"),
    ),
    MetricSpec(
        "TRUNK_THIGH_INCLUDED_ANGLE_DEG",
        "DEGREE",
        "ANGLE",
        COORDINATE_SYSTEM,
        ("SHOULDER", "HIP", "KNEE"),
        "내부각(Shoulder−Hip−Knee). 해부학적 고관절 굴곡을 직접 의미하지 않음",
        _SIDE,
        limitations=("PROJECTED_2D_ANGLE", "NOT_ANATOMICAL_HIP_FLEXION"),
    ),
    MetricSpec(
        "SIDE_TRUNK_LEAN_DEG",
        "DEGREE",
        "ANGLE",
        COORDINATE_SYSTEM,
        ("SHOULDER_CENTER", "HIP_CENTER"),
        "몸통 벡터(골반 중심→어깨 중심)와 수직축의 부호 각도(진행 방향 +)",
        _SIDE,
        limitations=("PROJECTED_2D_ANGLE", "CAMERA_ROLL_UNVERIFIED"),
    ),
    MetricSpec(
        "NORMALIZED_FOOT_SEPARATION",
        "BODY_SCALE_RATIO",
        "DISPLACEMENT",
        COORDINATE_SYSTEM,
        ("HEEL", "HIP_CENTER"),
        "Initial Contact 시점의 좌우 발뒤꿈치 전후 거리 / torsoScale(영상 투영 차이 — 해부학적 Step Length 아님)",
        _SIDE,
        limitations=("UNCALIBRATED_DISTANCE", "PERSPECTIVE_UNVERIFIED"),
    ),
    MetricSpec(
        "IMAGE_PLANE_DISPLACEMENT_PX",
        "PIXEL",
        "DISPLACEMENT",
        COORDINATE_SYSTEM,
        ("HIP_CENTER",),
        "유효 보행 구간 골반 중심의 영상 진행축 이동량(픽셀)",
        _SIDE,
        limitations=("UNCALIBRATED_DISTANCE",),
    ),
    MetricSpec("STEP_LENGTH_CM", "CENTIMETER", "DISPLACEMENT", None, (), "공간 보정 필요 — 비활성", (), enabled=False),
    MetricSpec(
        "STRIDE_LENGTH_CM", "CENTIMETER", "DISPLACEMENT", None, (), "공간 보정 필요 — 비활성", (), enabled=False
    ),
    MetricSpec(
        "WALKING_SPEED_MPS", "METER_PER_SECOND", "TEMPORAL", None, (), "공간 보정 필요 — 비활성", (), enabled=False
    ),
)
METRIC_BY_CODE = {m.code: m for m in METRICS}


def metric_registry_view() -> list[dict[str, Any]]:
    return [
        {
            "code": m.code,
            "unit": m.unit,
            "kind": m.kind,
            "coordinateSystem": m.coordinate_system,
            "landmarks": list(m.landmarks),
            "definition": m.definition,
            "supportedViews": list(m.supported_views),
            "enabled": m.enabled,
            "limitations": list(m.limitations),
        }
        for m in METRICS
    ]
