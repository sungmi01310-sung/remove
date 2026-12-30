"""GAIT_ANALYSIS 엔진 — STEP 08 좌표 기반 보행 분석(STEP 12, 문서 86).

학습 모델을 실행하지 않는다(engine kind = GEOMETRY_ALGORITHM). 좌표를 만든 Pose 모델 정보는 결과 provenance에 보존한다.
STEP 11 운동 분류 모델과 연결하지 않는다(보행은 지원 클래스가 아니며 그 모델은 실제 사람 동작으로 검증되지 않음).

수명주기: validate_input(알고리즘 버전·chunk 수) → preprocess(gzip 해제 상한·JSON 파싱·배열화)
→ execute(engine.analyze_gait) → postprocess(EngineOutput.gait).
"""

from __future__ import annotations

import time
from dataclasses import dataclass

from app.analysis.gait.constants import ALGORITHM_VERSION, ENGINE_NAME, SUPPORTED_ALGORITHM_VERSIONS
from app.analysis.gait.engine import GaitRequest, analyze_gait
from app.analysis.posture.config import DEFAULT_CONFIG as _LIMITS
from app.core.config import Settings
from app.engines.base import AnalysisEngine, EngineInfo, EngineInputError, EngineMetric, EngineOutput
from app.engines.posture_analysis import manifest_hash
from app.preprocessing.landmark_reader import FrameArrays, gunzip_limited, parse_batches
from app.schemas.gait import GaitAnalysisInput

ENGINE_INFO = EngineInfo(
    analysis_type="GAIT_ANALYSIS",
    engine_name=ENGINE_NAME,
    engine_version=ALGORITHM_VERSION,
    kind="GEOMETRY_ALGORITHM",
    result_source="PATIENT_DATA",
    requires_storage=True,
)


@dataclass(frozen=True)
class GaitJob:
    input: GaitAnalysisInput
    chunks: list[tuple[int, bytes]]  # 저장소에서 크기·SHA-256 검증을 마친 gzip 바이트


@dataclass
class _Prepared:
    job: GaitJob
    frames: FrameArrays
    parse_ms: float


def to_request(inp: GaitAnalysisInput) -> GaitRequest:
    return GaitRequest(
        motion_session_id=str(inp.motion_session_id),
        capture_view=inp.capture_view,
        walking_direction=inp.walking_direction,
        walking_mode=inp.walking_mode,
        camera_mirrored=inp.camera_mirrored,
        landmark_source=inp.landmark_source,
        capture_protocol_version=inp.capture_protocol_version,
        coordinate_schema_version=inp.coordinate_schema_version,
        pose_model=inp.pose_model.model_dump(by_alias=False),
        algorithm_version=inp.algorithm_version,
    )


class GaitAnalysisEngine(AnalysisEngine):
    info = ENGINE_INFO

    def __init__(self, settings: Settings) -> None:
        self._settings = settings

    def health_check(self) -> tuple[bool, str | None]:
        if not self._settings.gait_analysis_enabled:
            return False, "DISABLED_BY_CONFIG"
        return True, None

    def validate_input(self, payload: object, file_bytes: bytes | None) -> GaitJob:
        if not isinstance(payload, GaitJob):
            raise EngineInputError("GAIT_ANALYSIS requires gait_input")
        if payload.input.algorithm_version not in SUPPORTED_ALGORITHM_VERSIONS:
            raise EngineInputError("unsupported algorithm version")
        if len(payload.chunks) != len(payload.input.chunks):
            raise EngineInputError("chunk count mismatch")
        return payload

    def preprocess(self, validated: GaitJob) -> _Prepared:
        t0 = time.perf_counter()
        total = 0
        payloads: list[tuple[int, bytes]] = []
        for seq, gz in validated.chunks:
            raw = gunzip_limited(gz, _LIMITS.max_chunk_uncompressed_bytes)
            total += len(raw)
            if total > _LIMITS.max_total_uncompressed_bytes:
                raise EngineInputError("decompressed input exceeds size limit")
            payloads.append((seq, raw))
        frames = parse_batches(payloads, _LIMITS.max_frames)
        return _Prepared(validated, frames, round((time.perf_counter() - t0) * 1000.0, 3))

    def execute(self, processed: _Prepared) -> dict[str, object]:
        inp = processed.job.input
        return analyze_gait(
            processed.frames,
            to_request(inp),
            input_artifact_hash=manifest_hash(inp),  # type: ignore[arg-type]
            parse_ms=processed.parse_ms,
        )

    def postprocess(self, raw: dict[str, object]) -> EngineOutput:
        metrics = []
        for m in raw["metrics"]:  # type: ignore[attr-defined]
            unit = {"count": "count", "ms": "ms"}.get(m["unit"])
            if unit:  # 파이프라인 공통 Metric 단위(count·ms)만 — cadence 등은 gait 결과 원문에 있다
                metrics.append(EngineMetric(m["code"], float(m["value"]), unit))
        flags = raw["qualityFlags"]
        assert isinstance(flags, list)  # noqa: S101 - engine 계약
        return EngineOutput(
            metrics=metrics,
            quality_flags=sorted({"NOT_A_DIAGNOSIS", *flags}),
            warnings=[],
            gait=raw,
        )
