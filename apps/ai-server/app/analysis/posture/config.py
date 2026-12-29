"""자세 분석 설정(엔지니어링 기준 — 의료적 정상 범위·판정 기준이 아님).

모든 기준값은 한 곳(PostureConfig)에서 관리하고
버전(quality_config_version)과 해시(configuration_hash)를 결과에 기록한다.
같은 입력 + 같은 algorithm_version + 같은 설정 → 같은 결과(결정적 계산).
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import asdict, dataclass

ALGORITHM_VERSION = "1.0.0"
METRIC_DEFINITION_VERSION = "1.0.0"
CAPTURE_PROTOCOL_VERSION = "1.0"
POSTURE_RESULT_SCHEMA_VERSION = "1.0"
SUPPORTED_ALGORITHM_VERSIONS = frozenset({ALGORITHM_VERSION})


@dataclass(frozen=True)
class PostureConfig:
    quality_config_version: str = "1.0.0"
    # 관절 사용 가능 기준(STEP 08 품질 정책과 같은 0.5)
    min_visibility: float = 0.5
    min_presence: float = 0.5
    # 기준 길이(어깨중심-엉덩이중심 등)가 영상 짧은 변의 이 비율보다 짧으면 측정 불가
    min_reference_length_ratio: float = 0.05
    # 정면: 좌우 점 사이 수평 거리가 영상 너비의 이 비율보다 짧으면(측면에 가까움) 좌우 기울기 측정 불가
    min_baseline_width_ratio: float = 0.02
    # 정면 촬영 검증: 어깨 너비 / 몸통 길이 중앙값이 이 값보다 작으면 측면 촬영 의심(CAPTURE_PROTOCOL_MISMATCH)
    front_min_shoulder_trunk_ratio: float = 0.3
    # 정적 자세 구간: 준비 구간 제외 후 분석 구간 사용(기록이 짧으면 준비 구간을 적용하지 않음)
    warmup_ms: float = 2000.0
    analysis_window_ms: float = 5000.0
    min_window_ms: float = 3000.0
    # 시간 간격: 중앙 간격의 이 배수를 넘으면 FRAME_GAP
    gap_factor: float = 3.0
    # Metric 품질: 유효 표본 수·비율
    min_valid_samples: int = 20
    min_coverage_ratio: float = 0.7
    min_limited_samples: int = 5
    # 변동이 큰 측정(정적 자세 기준): IQR이 이 값을 넘으면 UNSTABLE_MEASUREMENT
    unstable_iqr_deg: float = 5.0
    unstable_iqr_ratio: float = 0.05
    # MAD 이상치 표시(수치 검증용 초기값)
    outlier_threshold: float = 3.5
    outlier_min_samples: int = 10
    # 입력 상한(압축 해제 크기·프레임 수)
    max_frames: int = 6000
    max_chunk_uncompressed_bytes: int = 4 * 1024 * 1024
    max_total_uncompressed_bytes: int = 64 * 1024 * 1024
    # 결과에 담는 프레임별 시계열 최대 길이(초과 시 균등 간격으로 줄이고 표시)
    max_series_points: int = 600

    def as_dict(self) -> dict[str, object]:
        return asdict(self)

    def configuration_hash(self) -> str:
        payload = {
            "algorithmVersion": ALGORITHM_VERSION,
            "metricDefinitionVersion": METRIC_DEFINITION_VERSION,
            "config": self.as_dict(),
        }
        return hashlib.sha256(json.dumps(payload, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


DEFAULT_CONFIG = PostureConfig()
