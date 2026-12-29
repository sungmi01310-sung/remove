"""PIPELINE_CHECK 엔진 — 비동기 파이프라인 연결 검증용 (개발·테스트 전용).

학습된 AI 모델이 아니다. 합성(synthetic) 좌표에 대해 결정적 기하 연산(NumPy)을 수행하고,
입력 파일이 있으면 바이트 수를 기록한다(크기·SHA-256 검증은 storage 계층에서 완료).
- 결과 source는 항상 SYNTHETIC_TEST이며 환자 분석 결과로 저장·표시되지 않는다.
- modelName/modelVersion은 None, confidence 점수는 생성하지 않는다.
- production에서는 사용할 수 없다.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from app.core.config import Settings
from app.engines.base import AnalysisEngine, EngineInfo, EngineInputError, EngineMetric, EngineOutput
from app.schemas.internal import PipelineCheckInput
from app.utils.geometry import GeometryError, as_point, distance, joint_angle, path_length

ENGINE_INFO = EngineInfo(
    analysis_type="PIPELINE_CHECK",
    engine_name="numpy-geometry-check",
    engine_version="1.0.0",
    kind="NUMERIC_CHECK",
    result_source="SYNTHETIC_TEST",
    requires_storage=False,
)


@dataclass
class _Validated:
    points: list[tuple[float, ...]]
    file_bytes: bytes | None


@dataclass
class _Raw:
    points: np.ndarray | None
    angles: list[float]
    first_distance: float | None
    path: float | None
    file_size: int | None


class PipelineCheckEngine(AnalysisEngine):
    info = ENGINE_INFO

    def __init__(self, settings: Settings) -> None:
        self._settings = settings

    def health_check(self) -> tuple[bool, str | None]:
        if self._settings.environment == "production":
            return False, "DISABLED_IN_PRODUCTION"
        if not self._settings.pipeline_check_enabled:
            return False, "DISABLED_BY_CONFIG"
        return True, None

    def validate_input(self, payload: object, file_bytes: bytes | None) -> _Validated:
        data = payload if isinstance(payload, PipelineCheckInput) else None
        points = [tuple(p) for p in (data.points if data else [])]
        if not points and file_bytes is None:
            raise EngineInputError("PIPELINE_CHECK requires input.points or an input file")
        if points:
            dims = {len(p) for p in points}
            if len(dims) != 1:
                raise EngineInputError("all points must have the same dimension")
            try:
                for p in points:
                    as_point(p)
            except GeometryError as exc:
                raise EngineInputError(str(exc)) from exc
        return _Validated(points=points, file_bytes=file_bytes)

    def preprocess(self, validated: _Validated) -> _Validated:
        return validated

    def execute(self, processed: _Validated) -> _Raw:
        pts = processed.points
        angles: list[float] = []
        first_distance: float | None = None
        path: float | None = None
        try:
            if len(pts) >= 2:
                first_distance = distance(pts[0], pts[1])
                path = path_length(pts)
            angles = [joint_angle(pts[i - 1], pts[i], pts[i + 1]) for i in range(1, len(pts) - 1)]
        except GeometryError as exc:
            raise EngineInputError(str(exc)) from exc
        return _Raw(
            points=np.asarray(pts, dtype=np.float64) if pts else None,
            angles=angles,
            first_distance=first_distance,
            path=path,
            file_size=len(processed.file_bytes) if processed.file_bytes is not None else None,
        )

    def postprocess(self, raw: _Raw) -> EngineOutput:
        metrics: list[EngineMetric] = []
        flags = ["SYNTHETIC_INPUT", "NOT_A_CLINICAL_RESULT"]
        warnings: list[str] = []
        if raw.points is not None:
            metrics.append(EngineMetric("SAMPLE_POINT_COUNT", float(raw.points.shape[0]), "count"))
            if raw.angles:
                # 첫 번째 세 점 A-B-C 에서 B의 각도(벡터 BA·BC 사이 각) — 예: [1,0],[0,0],[0,1] → 90°
                metrics.append(EngineMetric("ANGLE_BETWEEN_VECTORS", round(raw.angles[0], 6), "deg"))
                if len(raw.angles) > 1:
                    metrics.append(EngineMetric("SAMPLE_ANGLE_MIN", round(min(raw.angles), 6), "deg"))
                    metrics.append(EngineMetric("SAMPLE_ANGLE_MAX", round(max(raw.angles), 6), "deg"))
                    metrics.append(
                        EngineMetric("SAMPLE_ANGLE_MEAN", round(sum(raw.angles) / len(raw.angles), 6), "deg")
                    )
            else:
                warnings.append("ANGLE_REQUIRES_THREE_POINTS")
            if raw.first_distance is not None:
                metrics.append(
                    EngineMetric("FIRST_SEGMENT_DISTANCE", round(raw.first_distance, 6), "normalized_coordinate")
                )
            if raw.path is not None:
                metrics.append(EngineMetric("SAMPLE_PATH_LENGTH", round(raw.path, 6), "normalized_coordinate"))
        if raw.file_size is not None:
            metrics.append(EngineMetric("INPUT_FILE_BYTES", float(raw.file_size), "bytes"))
            flags.append("INPUT_FILE_CHECKSUM_VERIFIED")
        return EngineOutput(metrics=metrics, quality_flags=flags, warnings=warnings)
