import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.core.config import Settings, get_settings
from app.main import create_app
from tests.conftest import TEST_INTERNAL_TOKEN

INTERNAL_PATHS = [
    ("GET", "/internal/v1/health/live"),
    ("GET", "/internal/v1/health/ready"),
    ("GET", "/internal/v1/capabilities"),
    ("POST", "/internal/v1/analysis/execute"),
    ("GET", "/internal/metrics"),
]


@pytest.mark.parametrize(("method", "path"), INTERNAL_PATHS)
def test_internal_routes_require_token(internal_client: TestClient, method: str, path: str) -> None:
    res = internal_client.request(method, path, headers={"Authorization": ""}, json={})
    assert res.status_code == 401
    assert res.json()["error"]["code"] == "UNAUTHORIZED"


@pytest.mark.parametrize(
    "header",
    [
        "Bearer wrong-token-wrong-token-wrong-token",
        f"Basic {TEST_INTERNAL_TOKEN}",
        TEST_INTERNAL_TOKEN,
        "Bearer ",
        f"Bearer {TEST_INTERNAL_TOKEN}x",
    ],
)
def test_wrong_tokens_are_rejected_without_echo(internal_client: TestClient, header: str) -> None:
    res = internal_client.get("/internal/v1/capabilities", headers={"Authorization": header})
    assert res.status_code == 401
    assert TEST_INTERNAL_TOKEN not in res.text


def test_valid_token_is_accepted(internal_client: TestClient) -> None:
    assert internal_client.get("/internal/v1/health/live").status_code == 200
    assert internal_client.get("/internal/v1/health/live").json() == {"status": "alive", "service": "remove-ai-server"}
    ready = internal_client.get("/internal/v1/health/ready").json()
    # 저장소 미설정이어도 PIPELINE_CHECK는 준비됨 — 저장소 상태는 별도로 표시
    assert ready == {
        "status": "ready",
        "service": "remove-ai-server",
        "pipelineCheckReady": True,
        "storage": {"status": "not_configured"},
        "loadedModels": 0,
    }


def test_internal_api_is_closed_when_token_not_configured(client: TestClient) -> None:
    res = client.get("/internal/v1/capabilities", headers={"Authorization": "Bearer anything-anything-anything-12"})
    assert res.status_code == 503


def test_public_health_needs_no_token(internal_client: TestClient) -> None:
    assert internal_client.get("/health/live", headers={"Authorization": ""}).status_code == 200


def test_production_requires_token(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("APP_ENV", "production")
    with pytest.raises(ValidationError) as exc:
        Settings()
    assert "AI_INTERNAL_SERVICE_TOKEN" in str(exc.value)


def test_short_token_is_rejected(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("AI_INTERNAL_SERVICE_TOKEN", "short")
    with pytest.raises(ValidationError):
        Settings()


def test_token_is_not_exposed_in_settings_repr(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("AI_INTERNAL_SERVICE_TOKEN", TEST_INTERNAL_TOKEN)
    assert TEST_INTERNAL_TOKEN not in repr(Settings())


def test_auth_failures_are_counted(internal_client: TestClient) -> None:
    internal_client.get("/internal/v1/capabilities", headers={"Authorization": "Bearer nope"})
    text = internal_client.get("/internal/metrics").text
    assert "remove_ai_internal_auth_failures_total 1.0" in text


def test_production_with_token_disables_docs(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("AI_INTERNAL_SERVICE_TOKEN", TEST_INTERNAL_TOKEN)
    get_settings.cache_clear()
    with TestClient(create_app()) as c:
        assert c.get("/docs").status_code == 404
