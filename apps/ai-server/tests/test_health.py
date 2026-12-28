from datetime import datetime

from fastapi.testclient import TestClient

from app.main import create_app
from app.schemas.health import LivenessResponse, ReadinessResponse


def test_live_returns_service_version_and_iso_timestamp(client: TestClient) -> None:
    res = client.get("/health/live")

    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert body["service"] == "remove-ai-server"
    assert body["version"] == "0.1.0"
    datetime.fromisoformat(body["timestamp"].replace("Z", "+00:00"))
    LivenessResponse.model_validate(body)


def test_ready_reports_models_not_initialized(client: TestClient) -> None:
    res = client.get("/health/ready")

    assert res.status_code == 200
    assert res.json() == {
        "status": "ready",
        "service": "remove-ai-server",
        "modelsInitialized": False,
        "phase": "development-bootstrap",
    }
    ReadinessResponse.model_validate(res.json())


def test_ready_is_503_before_lifespan_initialization() -> None:
    # lifespan을 실행하지 않은 클라이언트(초기화 미완료 상태)
    res = TestClient(create_app()).get("/health/ready")

    assert res.status_code == 503
    assert res.json()["status"] == "not_ready"
    assert res.json()["modelsInitialized"] is False


def test_openapi_and_docs_available_in_development(client: TestClient) -> None:
    assert client.get("/openapi.json").status_code == 200
    assert client.get("/docs").status_code == 200
