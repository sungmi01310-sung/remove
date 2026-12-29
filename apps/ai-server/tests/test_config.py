import pytest
from pydantic import ValidationError

from app.core.config import Settings
from app.main import create_app
from tests.conftest import TEST_INTERNAL_TOKEN


def test_defaults_without_any_env() -> None:
    settings = Settings()
    assert settings.service_name == "remove-ai-server"
    assert settings.environment == "development"
    assert settings.show_docs is True


def test_env_overrides(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("AI_INTERNAL_SERVICE_TOKEN", TEST_INTERNAL_TOKEN)  # STEP 07: production 필수
    monkeypatch.setenv("LOG_LEVEL", "WARNING")
    settings = Settings()
    assert settings.environment == "production"
    assert settings.log_level == "WARNING"
    assert settings.show_docs is False  # production 기본: 문서 비공개


def test_invalid_value_raises_meaningful_error(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("APP_ENV", "staging")
    with pytest.raises(ValidationError) as excinfo:
        Settings()
    assert "APP_ENV" in str(excinfo.value)


def test_docs_disabled_in_production(monkeypatch: pytest.MonkeyPatch) -> None:
    from fastapi.testclient import TestClient

    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("AI_INTERNAL_SERVICE_TOKEN", TEST_INTERNAL_TOKEN)  # STEP 07: production 필수
    with TestClient(create_app(Settings())) as client:
        assert client.get("/docs").status_code == 404
        assert client.get("/openapi.json").status_code == 404
        assert client.get("/health/live").status_code == 200
