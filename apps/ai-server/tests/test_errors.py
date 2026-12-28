import pytest
from fastapi.testclient import TestClient

from app.core.exceptions import AppError
from app.main import create_app


def test_unknown_endpoint_returns_error_envelope(client: TestClient) -> None:
    res = client.get("/does-not-exist", headers={"X-Request-Id": "test-req-0001"})

    assert res.status_code == 404
    assert res.json() == {
        "success": False,
        "error": {"code": "NOT_FOUND", "message": "요청한 리소스를 찾을 수 없습니다."},
        "requestId": "test-req-0001",
    }


def test_method_not_allowed(client: TestClient) -> None:
    res = client.post("/health/live")
    assert res.status_code == 405
    assert res.json()["error"]["code"] == "METHOD_NOT_ALLOWED"


@pytest.fixture
def app_with_test_routes():
    from pydantic import BaseModel, Field

    app = create_app()

    class Payload(BaseModel):
        count: int = Field(ge=1)

    @app.post("/__test__/validate")
    async def _validate(payload: Payload) -> dict[str, int]:
        return {"count": payload.count}

    @app.get("/__test__/boom")
    async def _boom() -> None:
        raise RuntimeError("internal secret detail")

    @app.get("/__test__/app-error")
    async def _app_error() -> None:
        raise AppError("SERVICE_UNAVAILABLE", status_code=503)

    return app


def test_validation_error_hides_input(app_with_test_routes) -> None:
    with TestClient(app_with_test_routes) as client:
        res = client.post("/__test__/validate", json={"count": 0, "secret": "leak-me"})

    assert res.status_code == 400
    body = res.json()
    assert body["error"]["code"] == "VALIDATION_ERROR"
    assert body["error"]["details"] == [{"field": "count", "reason": "greater_than_equal"}]
    assert "leak-me" not in res.text


def test_unhandled_exception_returns_generic_500(app_with_test_routes) -> None:
    with TestClient(app_with_test_routes, raise_server_exceptions=False) as client:
        res = client.get("/__test__/boom")

    assert res.status_code == 500
    assert res.json()["error"] == {"code": "INTERNAL_SERVER_ERROR", "message": "서버 내부 오류가 발생했습니다."}
    assert "internal secret detail" not in res.text


def test_app_error_uses_given_code(app_with_test_routes) -> None:
    with TestClient(app_with_test_routes) as client:
        res = client.get("/__test__/app-error")
    assert res.status_code == 503
    assert res.json()["error"]["code"] == "SERVICE_UNAVAILABLE"
