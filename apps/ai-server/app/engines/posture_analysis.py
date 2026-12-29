"""POSTURE_ANALYSIS 엔진 — STEP 08 좌표 기반 정적 자세 기하 측정(STEP 09).

학습 모델을 실행하지 않는다(engine kind = GEOMETRY_ALGORITHM, model_name 없음). 좌표를 만든 Pose 모델 정보는
결과 provenance에 그대로 보존한다(landmark_source는 원본 출처 유지 — 브라우저 추론이면 CLIENT_MODEL).

수명주기: validate_input(지원 알고리즘 버전·촬영 방향) → preprocess(gzip 해제 상한·JSON 파싱·배열화)
→ execute(analyzer.analyze) → postprocess(EngineOutput.posture). 같은 입력·버전·설정이면 같은 결과.
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass

from app.analysis.posture.analyzer import AnalysisMeta, analyze
from app.analysis.posture.config import ALGORITHM_VERSION, DEFAULT_CONFIG, SUPPORTED_ALGORITHM_VERSIONS, PostureConfig
from app.core.config import Settings
from app.engines.base import AnalysisEngine, EngineInfo, EngineInputError, EngineMetric, EngineOutput
from app.preprocessing.landmark_reader import FrameArrays, gunzip_limited, parse_batches
from app.schemas.posture import PostureAnalysisInput

ENGINE_INFO = EngineInfo(
    analysis_type="POSTURE_ANALYSIS",
    engine_name="remove-posture-geometry",
    engine_version=ALGORITHM_VERSION,
    kind="GEOMETRY_ALGORITHM",
    result_source="PATIENT_DATA",
    requires_storage=True,
)


@dataclass(frozen=True)
class PostureJob:
    input: PostureAnalysisInput
    # [(sequenceNumber, gzip bytes)] — 저장소에서 크기·SHA-256 검증을 마친 바이트
    chunks: list[tuple[int, bytes]]


def manifest_hash(inp: PostureAnalysisInput) -> str:
    """입력 chunk 목록(순번·키·크기·SHA-256)의 해시 — 결과 재현성 추적용."""
    lines = sorted(f"{c.sequence_number}:{c.key}:{c.size_bytes}:{c.sha256}" for c in inp.chunks)
    return hashlib.sha256("\n".join(lines).encode()).hexdigest()


@dataclass
class _Prepared:
    job: PostureJob
    frames: FrameArrays


class PostureAnalysisEngine(AnalysisEngine):
    info = ENGINE_INFO

    def __init__(self, settings: Settings, config: PostureConfig = DEFAULT_CONFIG) -> None:
        self._settings = settings
        self._cfg = config

    def health_check(self) -> tuple[bool, str | None]:
        if not self._settings.posture_analysis_enabled:
            return False, "DISABLED_BY_CONFIG"
        return True, None

    def validate_input(self, payload: object, file_bytes: bytes | None) -> PostureJob:
        if not isinstance(payload, PostureJob):
            raise EngineInputError("POSTURE_ANALYSIS requires posture_input")
        if payload.input.algorithm_version not in SUPPORTED_ALGORITHM_VERSIONS:
            raise EngineInputError("unsupported algorithm version")
        if len(payload.chunks) != len(payload.input.chunks):
            raise EngineInputError("chunk count mismatch")
        return payload

    def preprocess(self, validated: PostureJob) -> _Prepared:
        total = 0
        payloads: list[tuple[int, bytes]] = []
        for seq, gz in validated.chunks:
            raw = gunzip_limited(gz, self._cfg.max_chunk_uncompressed_bytes)
            total += len(raw)
            if total > self._cfg.max_total_uncompressed_bytes:
                raise EngineInputError("decompressed input exceeds size limit")
            payloads.append((seq, raw))
        return _Prepared(validated, parse_batches(payloads, self._cfg.max_frames))

    def execute(self, processed: _Prepared) -> dict[str, object]:
        inp = processed.job.input
        meta = AnalysisMeta(
            motion_session_id=str(inp.motion_session_id),
            capture_view=inp.capture_view,
            facing_direction=inp.facing_direction,
            camera_mirrored=inp.camera_mirrored,
            capture_protocol_version=inp.capture_protocol_version,
            landmark_source=inp.landmark_source,
            pose_model_name=inp.pose_model.name,
            pose_model_variant=inp.pose_model.variant,
            pose_model_version=inp.pose_model.version,
            pose_model_checksum=inp.pose_model.checksum,
            coordinate_schema_version=inp.coordinate_schema_version,
            input_manifest_hash=manifest_hash(inp),
        )
        return analyze(processed.frames, meta, self._cfg)

    def postprocess(self, raw: dict[str, object]) -> EngineOutput:
        quality = raw["quality"]
        assert isinstance(quality, dict)  # noqa: S101 - analyzer 계약
        metrics = raw["metrics"]
        assert isinstance(metrics, list)  # noqa: S101
        available = sum(1 for m in metrics if m["value"] is not None)
        return EngineOutput(
            metrics=[
                EngineMetric("POSTURE_METRICS_WITH_VALUE", float(available), "count"),
                EngineMetric("POSTURE_ANALYZED_FRAMES", float(quality["analysis_window_frames"]), "count"),
            ],
            quality_flags=["NOT_A_DIAGNOSIS", *quality["quality_flags"]],
            warnings=[],
            posture=raw,
        )
