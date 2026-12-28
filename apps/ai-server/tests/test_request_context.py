import json
import logging

import pytest
from fastapi.testclient import TestClient

from app.core.logging import JsonFormatter, redact
from app.core.middleware import resolve_request_id


def test_valid_request_id_is_propagated(client: TestClient) -> None:
    res = client.get("/health/live", headers={"X-Request-Id": "nest-req-12345"})
    assert res.headers["x-request-id"] == "nest-req-12345"


@pytest.mark.parametrize("bad", [None, "", "short", "has space!!", "<script>alert(1)</script>", "x" * 200])
def test_invalid_request_id_is_regenerated(bad: str | None) -> None:
    rid = resolve_request_id(bad)
    assert rid != bad
    assert len(rid) == 36


def test_access_log_is_structured_without_query_string(client: TestClient, caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.INFO, logger="app.access")
    client.get("/health/live?token=abc", headers={"X-Request-Id": "log-req-0001"})

    records = [r for r in caplog.records if r.name == "app.access" and getattr(r, "requestId", None) == "log-req-0001"]
    assert len(records) == 1
    line = json.loads(JsonFormatter("remove-ai-server").format(records[0]))
    assert line["method"] == "GET"
    assert line["path"] == "/health/live"
    assert line["statusCode"] == 200
    assert isinstance(line["durationMs"], float)
    assert line["service"] == "remove-ai-server"
    assert "token=abc" not in json.dumps(line)


def test_redact_masks_sensitive_keys() -> None:
    assert redact({"password": "x", "nested": {"Authorization": "Bearer y", "ok": 1}}) == {
        "password": "[REDACTED]",
        "nested": {"Authorization": "[REDACTED]", "ok": 1},
    }


def test_formatter_drops_unknown_extra_and_masks_sensitive() -> None:
    record = logging.makeLogRecord(
        {"msg": "x", "levelname": "INFO", "levelno": 20, "api_key": "k", "transcript": "환자 발화", "taskId": "t1"}
    )
    line = json.loads(JsonFormatter("svc").format(record))
    assert line["api_key"] == "[REDACTED]"
    assert "transcript" not in line  # 허용 목록 외 필드는 기록하지 않음
    assert line["taskId"] == "t1"
