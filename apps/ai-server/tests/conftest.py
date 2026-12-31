from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings, get_settings
from app.main import create_app

# 테스트 전용 값(실제 비밀 아님)
TEST_INTERNAL_TOKEN = "test-internal-token-0123456789abcdef"  # noqa: S105

_ENV_KEYS = (
    "APP_ENV",
    "AI_AGENT_ENABLED",
    "AI_AGENT_GATEWAY_URL",
    "AI_AGENT_GATEWAY_TOKEN",
    "AI_AGENT_CHECKPOINT_URL",
    "AI_AGENT_MAX_CONCURRENCY",
    "AI_AGENT_TIMEOUT_SECONDS",
    "LOG_LEVEL",
    "AI_DOCS_ENABLED",
    "APP_VERSION",
    "AI_SERVICE_NAME",
    "AI_INTERNAL_SERVICE_TOKEN",
    "AI_MAX_CONCURRENT_EXECUTIONS",
    "AI_DEVICE",
    "METRICS_ENABLED",
    "AI_CONCURRENCY_WAIT_SECONDS",
    "AI_INFERENCE_TIMEOUT_SECONDS",
    "AI_MAX_REQUEST_BYTES",
    "AI_PIPELINE_CHECK_ENABLED",
    "AI_POSE_ENGINE_ENABLED",
    "AI_POSE_MODEL_DIR",
    "AI_POSE_MODEL_VARIANT",
    "AI_POSE_MAX_IMAGE_PIXELS",
    "AI_POSTURE_ANALYSIS_ENABLED",
    "AI_EXERCISE_MOTION_ANALYSIS_ENABLED",
    "AI_GAIT_ANALYSIS_ENABLED",
    "OBJECT_STORAGE_ENDPOINT",
    "OBJECT_STORAGE_REGION",
    "OBJECT_STORAGE_BUCKET",
    "OBJECT_STORAGE_ACCESS_KEY",
    "OBJECT_STORAGE_SECRET_KEY",
    "AI_STORAGE_MAX_READ_BYTES",
    "AI_LLM_ENABLED",
    "AI_LLM_PROVIDER",
    "AI_LLM_BASE_URL",
    "AI_LLM_MODEL_ID",
    "AI_LLM_ALLOW_EXTERNAL_ENDPOINT",
)


@pytest.fixture(autouse=True)
def _isolate_settings(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    # 로컬 .env 파일이나 셸 환경변수의 영향을 받지 않도록 격리한다.
    for key in _ENV_KEYS:
        monkeypatch.delenv(key, raising=False)
    monkeypatch.setitem(Settings.model_config, "env_file", None)
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


@pytest.fixture
def client() -> Iterator[TestClient]:
    with TestClient(create_app()) as test_client:  # lifespan 실행
        yield test_client


@pytest.fixture
def internal_client(monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    monkeypatch.setenv("AI_INTERNAL_SERVICE_TOKEN", TEST_INTERNAL_TOKEN)
    get_settings.cache_clear()
    with TestClient(create_app()) as test_client:
        test_client.headers.update({"Authorization": f"Bearer {TEST_INTERNAL_TOKEN}"})
        yield test_client
