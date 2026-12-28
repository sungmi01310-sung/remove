from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings, get_settings
from app.main import create_app


@pytest.fixture(autouse=True)
def _isolate_settings(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    # 로컬 .env 파일이나 셸 환경변수의 영향을 받지 않도록 격리한다.
    for key in ("APP_ENV", "LOG_LEVEL", "AI_DOCS_ENABLED", "APP_VERSION", "AI_SERVICE_NAME"):
        monkeypatch.delenv(key, raising=False)
    monkeypatch.setitem(Settings.model_config, "env_file", None)
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


@pytest.fixture
def client() -> Iterator[TestClient]:
    with TestClient(create_app()) as test_client:  # lifespan 실행
        yield test_client
