"""환경변수 기반 설정 (pydantic-settings).

- 형식이 잘못된 값은 기동 시 ValidationError로 실패하며, 오류 메시지에는 값이 아닌 변수명이 표시된다.
- STEP 07: 내부 서비스 인증 Token(AI_INTERNAL_SERVICE_TOKEN)은 production에서 필수이며 32자 이상이어야 한다.
  Token 값은 SecretStr로 보관하여 repr·로그에 노출되지 않는다.
- PIPELINE_CHECK 엔진과 장애 시뮬레이션 옵션은 production에서 항상 비활성이다.
"""

from functools import lru_cache
from typing import Literal, Self
from urllib.parse import urlparse

from pydantic import Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

from app import __version__

MIN_INTERNAL_TOKEN_LENGTH = 32
# STEP 15: 기본 허용 LLM 엔드포인트 호스트(로컬·compose 내부). 그 외는 명시적 허용이 필요하다.
LOCAL_LLM_HOSTS = frozenset({"localhost", "127.0.0.1", "::1", "ollama", "host.docker.internal"})


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    # ── 기본 ───────────────────────────────────
    service_name: str = Field(default="remove-ai-server", alias="AI_SERVICE_NAME")
    app_version: str = Field(default=__version__, alias="APP_VERSION")
    environment: Literal["development", "test", "production"] = Field(default="development", alias="APP_ENV")
    log_level: Literal["DEBUG", "INFO", "WARNING", "ERROR"] = Field(default="INFO", alias="LOG_LEVEL")
    # None이면 production에서 비활성, 그 외 활성
    docs_enabled: bool | None = Field(default=None, alias="AI_DOCS_ENABLED")

    # ── 내부 서비스 인증 (STEP 07) ─────────────
    internal_service_token: SecretStr | None = Field(default=None, alias="AI_INTERNAL_SERVICE_TOKEN")

    # ── 추론 실행 제한 ─────────────────────────
    max_concurrent_executions: int = Field(default=2, ge=1, le=64, alias="AI_MAX_CONCURRENT_EXECUTIONS")
    # STEP 07은 CPU 전용(GPU 필수 아님). 다른 장치는 해당 엔진이 구현되는 단계에서 허용한다.
    device: Literal["cpu"] = Field(default="cpu", alias="AI_DEVICE")
    metrics_enabled: bool = Field(default=True, alias="METRICS_ENABLED")
    # 동시 실행 슬롯을 기다리는 최대 시간. 초과하면 503(재시도 가능)으로 응답한다.
    # STEP 20 모델 메모리 관리. 상한 0 = 제한 없음, 해제 대기 0 = 자동으로 내리지 않음
    model_memory_budget_mb: int = Field(default=0, ge=0, le=1_048_576, alias="AI_MODEL_MEMORY_BUDGET_MB")
    model_idle_unload_seconds: float = Field(default=900.0, ge=0, le=86400, alias="AI_MODEL_IDLE_UNLOAD_SECONDS")
    concurrency_wait_seconds: float = Field(default=2.0, ge=0, le=60, alias="AI_CONCURRENCY_WAIT_SECONDS")
    inference_timeout_seconds: float = Field(default=30.0, gt=0, le=600, alias="AI_INFERENCE_TIMEOUT_SECONDS")
    max_request_bytes: int = Field(default=256 * 1024, ge=1024, le=16 * 1024 * 1024, alias="AI_MAX_REQUEST_BYTES")
    # PIPELINE_CHECK 엔진(개발·테스트 전용). production에서는 값과 관계없이 비활성.
    pipeline_check_enabled: bool = Field(default=True, alias="AI_PIPELINE_CHECK_ENABLED")
    # STEP 08 서버 측 MediaPipe Pose(IMAGE 모드) — 허가된 테스트 이미지 진단용. 기본 비활성, production 비활성.
    pose_engine_enabled: bool = Field(default=False, alias="AI_POSE_ENGINE_ENABLED")
    # 모델 파일 위치(scripts/setup-pose-models.mjs가 내려받음). 상대 경로는 apps/ai-server 기준.
    pose_model_dir: str = Field(default="models/pose", alias="AI_POSE_MODEL_DIR")
    pose_model_variant: Literal["LITE", "FULL", "HEAVY"] = Field(default="FULL", alias="AI_POSE_MODEL_VARIANT")
    # STEP 09 자세 기하 측정 엔진(학습 모델 없음, 환자 좌표 분석). 기본 활성
    posture_analysis_enabled: bool = Field(default=True, alias="AI_POSTURE_ANALYSIS_ENABLED")
    # STEP 10 운동 동작 분석 엔진(관절 각도·반복·DTW, 학습 모델 없음). 기본 활성
    exercise_motion_analysis_enabled: bool = Field(default=True, alias="AI_EXERCISE_MOTION_ANALYSIS_ENABLED")
    # STEP 11 운동 종류 분류(학습된 PyTorch 모델). 모델 ID를 지정하지 않으면 MODEL_UNAVAILABLE(기본).
    # EXPERIMENTAL(Synthetic 전용) 모델은 개발·테스트에서만 명시적으로 허용(production 불가).
    # STEP 12 보행 분석(GEOMETRY_ALGORITHM, 학습 모델 아님)
    gait_analysis_enabled: bool = Field(default=True, alias="AI_GAIT_ANALYSIS_ENABLED")
    exercise_classification_enabled: bool = Field(default=True, alias="AI_EXERCISE_CLASSIFICATION_ENABLED")
    exercise_classification_model_id: str | None = Field(default=None, alias="AI_EXERCISE_CLASSIFICATION_MODEL_ID")
    exercise_classification_model_dir: str = Field(
        default="models/exercise_classification", alias="AI_EXERCISE_CLASSIFICATION_MODEL_DIR"
    )
    exercise_classification_allow_experimental: bool = Field(
        default=False, alias="AI_EXERCISE_CLASSIFICATION_ALLOW_EXPERIMENTAL"
    )
    exercise_classification_device: Literal["cpu", "cuda"] = Field(
        default="cpu", alias="AI_EXERCISE_CLASSIFICATION_DEVICE"
    )
    # STEP 20: ONNXRUNTIME은 패키지에 model.onnx가 있을 때만 쓸 수 있고 PyTorch를 불러오지 않는다
    exercise_classification_runtime: Literal["PYTORCH", "ONNXRUNTIME"] = Field(
        default="PYTORCH", alias="AI_EXERCISE_CLASSIFICATION_RUNTIME"
    )
    exercise_classification_threads: int = Field(default=2, ge=1, le=16, alias="AI_EXERCISE_CLASSIFICATION_THREADS")
    # ── STEP 14 상담 음성 전사(faster-whisper, 로컬 추론) ─
    stt_enabled: bool = Field(default=True, alias="AI_STT_ENABLED")
    stt_model_id: Literal["whisper-tiny", "whisper-base", "whisper-small"] = Field(
        default="whisper-small", alias="AI_STT_MODEL_ID"
    )
    stt_models_dir: str = Field(default="models/stt", alias="AI_STT_MODELS_DIR")
    stt_device: Literal["cpu", "cuda"] = Field(default="cpu", alias="AI_STT_DEVICE")
    stt_compute_type: Literal["int8", "int8_float32", "float32", "float16", "int8_float16"] = Field(
        default="int8", alias="AI_STT_COMPUTE_TYPE"
    )
    stt_cpu_threads: int = Field(default=2, ge=1, le=32, alias="AI_STT_CPU_THREADS")
    stt_max_concurrency: int = Field(default=1, ge=1, le=8, alias="AI_STT_MAX_CONCURRENCY")
    stt_inference_timeout_seconds: float = Field(default=900.0, gt=0, le=3600, alias="AI_STT_TIMEOUT_SECONDS")
    stt_max_audio_bytes: int = Field(default=50 * 1024 * 1024, ge=1024, alias="AI_STT_MAX_AUDIO_BYTES")
    stt_max_duration_seconds: float = Field(default=900.0, gt=0, le=3600, alias="AI_STT_MAX_DURATION_SECONDS")
    # ── STEP 15 LLM 치료 일지 초안(로컬 Ollama 우선) ─
    # 기본 비활성. 엔드포인트는 서버 설정으로만 정하며 요청으로 바꿀 수 없다.
    # 외부(비로컬) 엔드포인트는 AI_LLM_ALLOW_EXTERNAL_ENDPOINT=true(사용자 승인·Provider 설정 후)일 때만 허용한다.
    llm_enabled: bool = Field(default=False, alias="AI_LLM_ENABLED")
    llm_provider: Literal["ollama", "mock"] = Field(default="ollama", alias="AI_LLM_PROVIDER")
    llm_base_url: str = Field(default="http://127.0.0.1:11435", alias="AI_LLM_BASE_URL")
    llm_allow_external_endpoint: bool = Field(default=False, alias="AI_LLM_ALLOW_EXTERNAL_ENDPOINT")
    llm_model_id: str = Field(default="qwen3-4b-instruct-q4km", alias="AI_LLM_MODEL_ID")
    llm_timeout_seconds: float = Field(default=1800.0, gt=0, le=7200, alias="AI_LLM_TIMEOUT_SECONDS")
    llm_max_concurrency: int = Field(default=1, ge=1, le=4, alias="AI_LLM_MAX_CONCURRENCY")
    llm_num_ctx: int = Field(default=8192, ge=2048, le=32768, alias="AI_LLM_NUM_CTX")
    llm_max_output_tokens: int = Field(default=2048, ge=256, le=8192, alias="AI_LLM_MAX_OUTPUT_TOKENS")
    llm_max_chunks: int = Field(default=8, ge=1, le=32, alias="AI_LLM_MAX_CHUNKS")
    # 구조화 출력 실패 재시도 상한(무한 재시도 금지 — 최대 2)
    llm_max_schema_retries: int = Field(default=2, ge=0, le=2, alias="AI_LLM_MAX_SCHEMA_RETRIES")
    llm_temperature: float = Field(default=0.0, ge=0.0, le=1.0, alias="AI_LLM_TEMPERATURE")
    llm_seed: int = Field(default=42, ge=0, alias="AI_LLM_SEED")
    llm_keep_alive: str = Field(default="10m", pattern=r"^\d+[smh]$", alias="AI_LLM_KEEP_ALIVE")
    # ── STEP 16 Knowledge AI(RAG, 로컬 임베딩·리랭커) ─ 기본 비활성, 외부 임베딩 API 없음
    rag_enabled: bool = Field(default=False, alias="AI_RAG_ENABLED")
    rag_models_dir: str = Field(default="models/rag", alias="AI_RAG_MODELS_DIR")
    rag_embedding_model_id: str = Field(default="multilingual-e5-small", alias="AI_RAG_EMBEDDING_MODEL_ID")
    rag_reranker_enabled: bool = Field(default=True, alias="AI_RAG_RERANKER_ENABLED")
    rag_reranker_model_id: str = Field(default="mmarco-mminilmv2-l12", alias="AI_RAG_RERANKER_MODEL_ID")
    rag_threads: int = Field(default=2, ge=1, le=16, alias="AI_RAG_THREADS")
    rag_embedding_batch_size: int = Field(default=8, ge=1, le=32, alias="AI_RAG_EMBEDDING_BATCH_SIZE")
    rag_model_timeout_seconds: float = Field(default=120.0, gt=0, le=600, alias="AI_RAG_MODEL_TIMEOUT_SECONDS")
    rag_query_wait_seconds: float = Field(default=10.0, ge=0, le=60, alias="AI_RAG_QUERY_WAIT_SECONDS")
    rag_process_timeout_seconds: float = Field(default=120.0, gt=0, le=600, alias="AI_RAG_PROCESS_TIMEOUT_SECONDS")
    rag_parser_timeout_seconds: float = Field(default=60.0, gt=0, le=600, alias="AI_RAG_PARSER_TIMEOUT_SECONDS")
    rag_parser_max_memory_bytes: int = Field(
        default=768 * 1024 * 1024, ge=64 * 1024 * 1024, alias="AI_RAG_PARSER_MAX_MEMORY_BYTES"
    )
    rag_max_document_bytes: int = Field(default=20 * 1024 * 1024, ge=1024, alias="AI_RAG_MAX_DOCUMENT_BYTES")
    rag_max_pages: int = Field(default=200, ge=1, le=2000, alias="AI_RAG_MAX_PAGES")
    rag_max_characters: int = Field(default=1_000_000, ge=1000, alias="AI_RAG_MAX_CHARACTERS")
    rag_max_sources: int = Field(default=5, ge=1, le=10, alias="AI_RAG_MAX_SOURCES")
    rag_num_ctx: int = Field(default=4096, ge=2048, le=32768, alias="AI_RAG_NUM_CTX")
    rag_max_output_tokens: int = Field(default=768, ge=128, le=4096, alias="AI_RAG_MAX_OUTPUT_TOKENS")
    rag_max_schema_retries: int = Field(default=1, ge=0, le=2, alias="AI_RAG_MAX_SCHEMA_RETRIES")
    # ── STEP 17 AI Copilot(LangGraph) ─ 기본 비활성. LLM은 위 AI_LLM_* 설정을 그대로 쓴다
    agent_enabled: bool = Field(default=False, alias="AI_AGENT_ENABLED")
    # NestJS API 주소와, 그 내부 API 전용 Token(AI_INTERNAL_SERVICE_TOKEN과 다른 값)
    agent_gateway_url: str = Field(default="http://127.0.0.1:14000", alias="AI_AGENT_GATEWAY_URL")
    agent_gateway_token: SecretStr | None = Field(default=None, alias="AI_AGENT_GATEWAY_TOKEN")
    # Checkpoint 전용 최소 권한 Role의 접속 문자열(agent_checkpoint schema만 접근)
    agent_checkpoint_url: SecretStr | None = Field(default=None, alias="AI_AGENT_CHECKPOINT_URL")
    agent_max_concurrency: int = Field(default=2, ge=1, le=8, alias="AI_AGENT_MAX_CONCURRENCY")
    # 실행 한 번(다음 검토 대기까지)의 전체 제한 시간. 검토를 기다리는 시간은 들어가지 않는다
    agent_timeout_seconds: float = Field(default=900.0, gt=0, le=7200, alias="AI_AGENT_TIMEOUT_SECONDS")
    max_pose_image_pixels: int = Field(default=4096 * 4096, ge=64 * 64, alias="AI_POSE_MAX_IMAGE_PIXELS")

    # ── Object Storage (S3 호환: MinIO/RustFS) ─
    storage_endpoint: str | None = Field(default=None, alias="OBJECT_STORAGE_ENDPOINT")
    storage_region: str = Field(default="us-east-1", alias="OBJECT_STORAGE_REGION")
    storage_bucket: str = Field(default="remove-private", alias="OBJECT_STORAGE_BUCKET")
    storage_access_key: SecretStr | None = Field(default=None, alias="OBJECT_STORAGE_ACCESS_KEY")
    storage_secret_key: SecretStr | None = Field(default=None, alias="OBJECT_STORAGE_SECRET_KEY")
    # STEP 14: 상담 음성(최대 50 MiB)을 읽을 수 있도록 기본 상한을 64 MiB로 조정(용도별 상한은 각 엔진이 다시 확인)
    storage_max_read_bytes: int = Field(default=64 * 1024 * 1024, ge=1, alias="AI_STORAGE_MAX_READ_BYTES")

    @model_validator(mode="after")
    def _production_requirements(self) -> Self:
        token = self.internal_service_token.get_secret_value() if self.internal_service_token else ""
        if token and len(token) < MIN_INTERNAL_TOKEN_LENGTH:
            raise ValueError(f"AI_INTERNAL_SERVICE_TOKEN must be at least {MIN_INTERNAL_TOKEN_LENGTH} characters")
        if self.environment == "production" and not token:
            raise ValueError("AI_INTERNAL_SERVICE_TOKEN is required in production")
        if self.environment == "production" and self.llm_provider == "mock":
            raise ValueError("AI_LLM_PROVIDER=mock is not allowed in production")
        if self.agent_enabled:
            gateway = self.agent_gateway_token.get_secret_value() if self.agent_gateway_token else ""
            if len(gateway) < MIN_INTERNAL_TOKEN_LENGTH:
                raise ValueError(f"AI_AGENT_GATEWAY_TOKEN must be at least {MIN_INTERNAL_TOKEN_LENGTH} characters")
            if gateway == token:
                raise ValueError("AI_AGENT_GATEWAY_TOKEN must differ from AI_INTERNAL_SERVICE_TOKEN")
            if not self.agent_checkpoint_url:
                raise ValueError("AI_AGENT_CHECKPOINT_URL is required when AI_AGENT_ENABLED=true")
            url = urlparse(self.agent_gateway_url)
            if url.scheme not in ("http", "https") or not url.hostname or url.username or url.password:
                raise ValueError("AI_AGENT_GATEWAY_URL must be an http(s) URL without credentials")
        parsed = urlparse(self.llm_base_url)
        if parsed.scheme not in ("http", "https") or not parsed.hostname or parsed.username or parsed.password:
            raise ValueError("AI_LLM_BASE_URL must be an http(s) URL without credentials")
        if parsed.hostname not in LOCAL_LLM_HOSTS and not self.llm_allow_external_endpoint:
            raise ValueError("AI_LLM_BASE_URL must be a local endpoint unless AI_LLM_ALLOW_EXTERNAL_ENDPOINT=true")
        return self

    @property
    def show_docs(self) -> bool:
        if self.docs_enabled is not None:
            return self.docs_enabled
        return self.environment != "production"

    @property
    def pipeline_check_available(self) -> bool:
        return self.pipeline_check_enabled and self.environment != "production"

    @property
    def pose_engine_available(self) -> bool:
        return self.pose_engine_enabled and self.environment != "production"

    @property
    def failure_simulation_allowed(self) -> bool:
        """장애 시뮬레이션(지연·일시 오류)은 개발·테스트 환경에서만 허용한다."""
        return self.environment != "production"

    @property
    def storage_configured(self) -> bool:
        return bool(self.storage_endpoint and self.storage_access_key and self.storage_secret_key)


@lru_cache
def get_settings() -> Settings:
    return Settings()
