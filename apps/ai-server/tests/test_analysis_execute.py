import asyncio
import hashlib
import io
import uuid

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings, get_settings
from app.main import create_app
from app.schemas.internal import AnalysisExecuteResponse, InputFileRef
from app.services.storage import StorageReader
from tests.conftest import TEST_INTERNAL_TOKEN

ORG = str(uuid.uuid4())


def body(**overrides):
    base = {
        "schemaVersion": "1.0",
        "requestId": "req-test-0001",
        "jobId": str(uuid.uuid4()),
        "attemptId": str(uuid.uuid4()),
        "attemptNumber": 1,
        "organizationId": ORG,
        "analysisType": "PIPELINE_CHECK",
        "input": {"points": [[1, 0], [0, 0], [0, 1]]},
    }
    base.update(overrides)
    return base


def make_client(monkeypatch: pytest.MonkeyPatch, **env: str) -> TestClient:
    monkeypatch.setenv("AI_INTERNAL_SERVICE_TOKEN", TEST_INTERNAL_TOKEN)
    for k, v in env.items():
        monkeypatch.setenv(k, v)
    get_settings.cache_clear()
    c = TestClient(create_app())
    c.headers.update({"Authorization": f"Bearer {TEST_INTERNAL_TOKEN}"})
    return c


def test_pipeline_check_returns_deterministic_numeric_result(internal_client: TestClient) -> None:
    req = body()
    res = internal_client.post("/internal/v1/analysis/execute", json=req, headers={"X-Request-Id": "req-pipeline-01"})
    assert res.status_code == 200
    assert res.headers["x-request-id"] == "req-pipeline-01"
    data = res.json()
    AnalysisExecuteResponse.model_validate(data)
    assert data["jobId"] == req["jobId"]
    assert data["attemptId"] == req["attemptId"]
    assert data["status"] == "COMPLETED"
    assert data["source"] == "SYNTHETIC_TEST"
    assert data["requestId"] == "req-test-0001"
    # 학습 모델을 실행하지 않았으므로 모델 정보는 null, confidence 필드는 존재하지 않는다.
    assert data["engine"] == {
        "name": "numpy-geometry-check",
        "version": "1.0.0",
        "kind": "NUMERIC_CHECK",
        "modelName": None,
        "modelVersion": None,
        "device": "cpu",
    }
    assert "confidence" not in res.text.lower()
    metrics = {m["code"]: m for m in data["metrics"]}
    assert metrics["ANGLE_BETWEEN_VECTORS"] == {
        "code": "ANGLE_BETWEEN_VECTORS",
        "value": pytest.approx(90.0),
        "unit": "deg",
    }
    assert metrics["SAMPLE_POINT_COUNT"]["value"] == 3
    assert metrics["FIRST_SEGMENT_DISTANCE"]["value"] == pytest.approx(1.0)
    assert metrics["SAMPLE_PATH_LENGTH"]["value"] == pytest.approx(2.0)
    assert "SAMPLE_ANGLE_MEAN" not in metrics  # 세 점이면 각도는 하나
    assert "NOT_A_CLINICAL_RESULT" in data["qualityFlags"]
    assert data["execution"]["durationMs"] >= 0
    assert res.headers["server-timing"].startswith("app;dur=")

    again = internal_client.post("/internal/v1/analysis/execute", json=req).json()
    assert again["metrics"] == data["metrics"]


def test_two_points_warns_that_angle_needs_three(internal_client: TestClient) -> None:
    res = internal_client.post("/internal/v1/analysis/execute", json=body(input={"points": [[0, 0], [1, 1]]}))
    assert res.status_code == 200
    assert res.json()["warnings"] == ["ANGLE_REQUIRES_THREE_POINTS"]


@pytest.mark.parametrize(
    "points",
    [
        [[0, 0], [0, 0], [1, 1]],  # 길이 0 벡터 → 각도 정의 불가
    ],
)
def test_degenerate_geometry_is_input_invalid(internal_client: TestClient, points) -> None:
    res = internal_client.post("/internal/v1/analysis/execute", json=body(input={"points": points}))
    assert res.status_code == 422
    assert res.json()["error"] == {
        "code": "INPUT_INVALID",
        "message": "분석 입력 값이 올바르지 않습니다.",
        "retryable": False,
    }


def test_empty_input_is_rejected(internal_client: TestClient) -> None:
    res = internal_client.post("/internal/v1/analysis/execute", json=body(input={"points": []}))
    assert res.status_code == 422
    assert res.json()["error"]["code"] == "INPUT_INVALID"


@pytest.mark.parametrize(
    "patch",
    [
        {"patientName": "홍길동"},
        {"accessToken": "x"},
        {"analysisType": "UNKNOWN"},
        {"attemptNumber": 0},
        {"jobId": "not-a-uuid"},
        {"input": {"points": [[float("nan"), 0]]}},
        {"input": {"points": [[100, 0], [0, 0]]}},
        {"input": {"points": [[0, 0]] * 65}},
        {"input": {"points": "1,0"}},
        {"requestId": "bad id!"},
        {"schemaVersion": None},
        {"schemaVersion": "2.0"},
    ],
)
def test_contract_violations_are_validation_errors(internal_client: TestClient, patch) -> None:
    res = internal_client.post(
        "/internal/v1/analysis/execute",
        content=__import__("json").dumps(body(**patch), allow_nan=True),
        headers={"content-type": "application/json"},
    )
    assert res.status_code == 400
    assert res.json()["error"]["code"] == "VALIDATION_ERROR"
    assert "홍길동" not in res.text


# STEP 10에서 MOTION_ANALYSIS가 구현되어 미구현 목록에서 REPORT_GENERATION으로 대체(동작 검증은 test_exercise_engine.py)
# STEP 12에서 GAIT_ANALYSIS, STEP 14에서 TRANSCRIPTION이 구현되어 목록에서 제외
# (TRANSCRIPTION 동작 검증은 test_stt_*.py — 입력 없는 요청 거부는 아래 테스트)
# STEP 15에서 NOTE_GENERATION이 등록됨(기본 비활성 — DISABLED_BY_CONFIG도 ENGINE_UNAVAILABLE로 응답)
@pytest.mark.parametrize("analysis_type", ["REPORT_GENERATION", "KNOWLEDGE_INDEXING", "NOTE_GENERATION"])
def test_unimplemented_engines_are_unavailable(internal_client: TestClient, analysis_type: str) -> None:
    res = internal_client.post("/internal/v1/analysis/execute", json=body(analysisType=analysis_type))
    assert res.status_code == 422
    assert res.json()["error"]["code"] == "ENGINE_UNAVAILABLE"
    assert res.json()["error"]["retryable"] is False


def test_transcription_without_input_is_rejected(internal_client: TestClient) -> None:
    """STEP 14: 음성 참조·전사 입력이 없는 TRANSCRIPTION 요청은 결과를 만들지 않는다
    (모델 미설치면 ENGINE_UNAVAILABLE)."""
    res = internal_client.post("/internal/v1/analysis/execute", json=body(analysisType="TRANSCRIPTION"))
    assert res.status_code == 422
    assert res.json()["error"]["code"] in ("INPUT_INVALID", "ENGINE_UNAVAILABLE")
    assert res.json()["error"]["retryable"] is False


def test_capabilities_report_implemented_engines_by_default(internal_client: TestClient) -> None:
    data = internal_client.get("/internal/v1/capabilities").json()
    assert data["schemaVersion"] == "1.0"
    assert data["device"] == "cpu"
    by_type = {e["type"]: e for e in data["capabilities"]}
    assert by_type["PIPELINE_CHECK"]["available"] is True
    assert by_type["PIPELINE_CHECK"]["engineVersion"] == "1.0.0"
    # STEP 08 POSE_ESTIMATION은 엔진이 등록돼 있지만 기본 비활성(AI_POSE_ENGINE_ENABLED=false)
    assert by_type["POSE_ESTIMATION"]["available"] is False
    assert by_type["POSE_ESTIMATION"]["unavailableReason"] == "DISABLED_BY_CONFIG"
    # STEP 09 POSTURE_ANALYSIS(기하 알고리즘)는 기본 활성
    assert by_type["POSTURE_ANALYSIS"]["available"] is True
    assert by_type["POSTURE_ANALYSIS"]["engineKind"] == "GEOMETRY_ALGORITHM"
    # STEP 10 MOTION_ANALYSIS(운동 동작 기하 분석)도 기본 활성
    assert by_type["MOTION_ANALYSIS"]["available"] is True
    assert by_type["MOTION_ANALYSIS"]["engineKind"] == "GEOMETRY_ALGORITHM"
    assert by_type["MOTION_ANALYSIS"]["engineName"] == "exercise-motion-analysis"
    assert by_type["MOTION_ANALYSIS"]["requiresStorage"] is True
    # STEP 11 EXERCISE_CLASSIFICATION(학습 모델): 엔진은 등록, 모델 미지정이면 사용 불가(랜덤 가중치 대체 없음)
    assert by_type["EXERCISE_CLASSIFICATION"]["available"] is False
    assert by_type["EXERCISE_CLASSIFICATION"]["unavailableReason"] == "MODEL_NOT_CONFIGURED"
    assert by_type["EXERCISE_CLASSIFICATION"]["engineKind"] == "AI_MODEL"
    assert by_type["EXERCISE_CLASSIFICATION"]["engineName"] == "exercise-classification"
    # STEP 12 GAIT_ANALYSIS(보행 기하·Signal 알고리즘)는 기본 활성, 학습 모델 아님
    assert by_type["GAIT_ANALYSIS"]["available"] is True
    assert by_type["GAIT_ANALYSIS"]["engineKind"] == "GEOMETRY_ALGORITHM"
    assert by_type["GAIT_ANALYSIS"]["engineName"] == "gait-analysis"
    assert by_type["GAIT_ANALYSIS"]["requiresStorage"] is True
    implemented = (
        "PIPELINE_CHECK",
        "POSE_ESTIMATION",
        "POSTURE_ANALYSIS",
        "MOTION_ANALYSIS",
        "EXERCISE_CLASSIFICATION",
        "GAIT_ANALYSIS",
        "TRANSCRIPTION",
        "NOTE_GENERATION",
    )
    # STEP 15 NOTE_GENERATION(LLM): 엔진 등록, 기본 비활성(AI_LLM_ENABLED=false)
    note = by_type["NOTE_GENERATION"]
    assert note["engineName"] == "therapy-note-generation" and note["engineKind"] == "LLM"
    assert note["available"] is False and note["unavailableReason"] == "DISABLED_BY_CONFIG"
    # STEP 14 TRANSCRIPTION(사전 학습 Whisper): 엔진 등록. 모델이 설치되지 않았으면 사용 불가(사유 코드)
    stt = by_type["TRANSCRIPTION"]
    assert stt["engineName"] == "consultation-transcription" and stt["engineKind"] == "AI_MODEL"
    assert stt["requiresStorage"] is True
    assert stt["available"] is True or stt["unavailableReason"] in ("MODEL_NOT_INSTALLED", "STT_RUNTIME_UNAVAILABLE")
    # STEP 16 Knowledge AI: 엔진 등록, 기본 비활성(AI_RAG_ENABLED=false)
    knowledge = ("KNOWLEDGE_INDEXING", "KNOWLEDGE_EMBEDDING_REBUILD", "KNOWLEDGE_ANSWER_GENERATION")
    for t in knowledge:
        assert by_type[t]["available"] is False and by_type[t]["unavailableReason"] == "DISABLED_BY_CONFIG"
        assert str(by_type[t]["engineName"]).startswith("knowledge-")
    # STEP 17 AI Copilot: 엔진 등록, 기본 비활성(AI_AGENT_ENABLED=false)
    agent = ("AGENT_WORKFLOW_RUN", "AGENT_WORKFLOW_RESUME")
    for t in agent:
        assert by_type[t]["available"] is False and by_type[t]["unavailableReason"] == "DISABLED_BY_CONFIG"
        assert by_type[t]["engineName"] == "rehabilitation-copilot"
    others = [e for t, e in by_type.items() if t not in (*implemented, *knowledge, *agent)]
    assert [e["type"] for e in others] == ["REPORT_GENERATION"] and all(e["available"] is False for e in others)
    # 미구현 유형은 엔진 클래스 자체가 없다(엔진 이름·버전 null)
    assert all(e["unavailableReason"] == "NOT_IMPLEMENTED" and e["engineName"] is None for e in others)


def test_pipeline_check_disabled_in_production(monkeypatch: pytest.MonkeyPatch) -> None:
    with make_client(monkeypatch, APP_ENV="production") as c:
        caps = {e["type"]: e for e in c.get("/internal/v1/capabilities").json()["capabilities"]}
        assert caps["PIPELINE_CHECK"]["available"] is False
        assert caps["PIPELINE_CHECK"]["unavailableReason"] == "DISABLED_IN_PRODUCTION"
        res = c.post("/internal/v1/analysis/execute", json=body())
        assert res.status_code == 422
        assert res.json()["error"]["code"] == "ENGINE_UNAVAILABLE"


def test_pipeline_check_disabled_by_config(monkeypatch: pytest.MonkeyPatch) -> None:
    with make_client(monkeypatch, AI_PIPELINE_CHECK_ENABLED="false") as c:
        assert c.post("/internal/v1/analysis/execute", json=body()).json()["error"]["code"] == "ENGINE_UNAVAILABLE"


def test_simulated_transient_failure_is_retryable(internal_client: TestClient) -> None:
    res = internal_client.post("/internal/v1/analysis/execute", json=body(options={"simulation": "TRANSIENT_ERROR"}))
    assert res.status_code == 503
    assert res.json()["error"]["code"] == "SIMULATED_TRANSIENT_FAILURE"
    assert res.json()["error"]["retryable"] is True


def test_simulated_permanent_failure_is_not_retryable(internal_client: TestClient) -> None:
    res = internal_client.post("/internal/v1/analysis/execute", json=body(options={"simulation": "PERMANENT_ERROR"}))
    assert res.status_code == 422
    assert res.json()["error"]["retryable"] is False


def test_timeout_returns_504_retryable(monkeypatch: pytest.MonkeyPatch) -> None:
    with make_client(monkeypatch, AI_INFERENCE_TIMEOUT_SECONDS="0.2") as c:
        res = c.post("/internal/v1/analysis/execute", json=body(options={"simulation": "DELAY", "delayMs": 2000}))
        assert res.status_code == 504
        assert res.json()["error"] == {
            "code": "INFERENCE_TIMEOUT",
            "message": "분석 실행 시간이 초과되었습니다.",
            "retryable": True,
        }
        assert (
            'remove_ai_execution_total{analysis_type="PIPELINE_CHECK",outcome="timeout"} 1.0'
            in c.get("/internal/metrics").text
        )


def test_simulation_rejected_in_production(monkeypatch: pytest.MonkeyPatch) -> None:
    # production에서는 PIPELINE_CHECK 자체가 비활성이므로 ENGINE_UNAVAILABLE이 먼저 반환된다.
    with make_client(monkeypatch, APP_ENV="production") as c:
        res = c.post("/internal/v1/analysis/execute", json=body(options={"simulation": "TRANSIENT_ERROR"}))
        assert res.status_code == 422


def test_concurrency_limit_rejects_with_capacity_exceeded(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("AI_INTERNAL_SERVICE_TOKEN", TEST_INTERNAL_TOKEN)
    monkeypatch.setenv("AI_MAX_CONCURRENT_EXECUTIONS", "1")
    monkeypatch.setenv("AI_CONCURRENCY_WAIT_SECONDS", "0.05")
    get_settings.cache_clear()
    app = create_app()

    async def scenario() -> list[int]:
        import httpx

        transport = httpx.ASGITransport(app=app)
        headers = {"Authorization": f"Bearer {TEST_INTERNAL_TOKEN}"}
        async with httpx.AsyncClient(transport=transport, base_url="http://ai", headers=headers) as ac:
            slow = ac.post("/internal/v1/analysis/execute", json=body(options={"simulation": "DELAY", "delayMs": 400}))
            task = asyncio.ensure_future(slow)
            await asyncio.sleep(0.1)
            fast = await ac.post("/internal/v1/analysis/execute", json=body())
            first = await task
            return [first.status_code, fast.status_code, fast.json()["error"]["code"] == "CAPACITY_EXCEEDED"]

    first, second, is_capacity = asyncio.run(scenario())
    assert first == 200
    assert second == 503
    assert is_capacity


def test_request_body_size_limit(monkeypatch: pytest.MonkeyPatch) -> None:
    with make_client(monkeypatch, AI_MAX_REQUEST_BYTES="2048") as c:
        res = c.post(
            "/internal/v1/analysis/execute",
            content=b"{" + b" " * 4096 + b"}",
            headers={"content-type": "application/json", "X-Request-Id": "req-too-large-1"},
        )
        assert res.status_code == 413
        assert res.json()["error"]["code"] == "PAYLOAD_TOO_LARGE"
        assert res.json()["requestId"] == "req-too-large-1"


def test_metrics_have_no_identifier_labels(internal_client: TestClient) -> None:
    req = body()
    internal_client.post("/internal/v1/analysis/execute", json=req)
    text = internal_client.get("/internal/metrics").text
    assert 'remove_ai_execution_total{analysis_type="PIPELINE_CHECK",outcome="success"} 1.0' in text
    assert req["jobId"] not in text
    assert ORG not in text
    assert "remove_ai_execution_duration_seconds_bucket" in text


# ── Object Storage 입력 파일 ─────────────────────────────


class FakeS3:
    def __init__(self, objects: dict[str, bytes]) -> None:
        self.objects = objects
        self.calls: list[tuple[str, str]] = []

    def get_object(self, Bucket: str, Key: str):  # noqa: N803
        from botocore.exceptions import ClientError

        self.calls.append((Bucket, Key))
        if Key not in self.objects:
            raise ClientError({"Error": {"Code": "NoSuchKey"}}, "GetObject")
        data = self.objects[Key]
        return {"ContentLength": len(data), "Body": io.BytesIO(data)}


def file_ref(data: bytes, org: str = ORG, **kw) -> dict:
    ref = {
        "bucket": "remove-private",
        "key": f"organizations/{org}/files/{uuid.uuid4()}",
        "sizeBytes": len(data),
        "sha256": hashlib.sha256(data).hexdigest(),
        "mimeType": "text/plain",
    }
    ref.update(kw)
    return ref


def storage_settings() -> Settings:
    return Settings(OBJECT_STORAGE_BUCKET="remove-private")


def test_storage_reader_verifies_checksum_and_size() -> None:
    data = b"synthetic-pipeline-check"
    ref = InputFileRef.model_validate(file_ref(data))
    fake = FakeS3({ref.key: data})
    assert StorageReader(storage_settings(), fake).read_verified(ref, ORG) == data


@pytest.mark.parametrize(
    "mutate",
    [
        lambda r: r.update(sha256="0" * 64),
        lambda r: r.update(sizeBytes=r["sizeBytes"] + 1),
        lambda r: r.update(bucket="other-bucket"),
    ],
)
def test_storage_reader_rejects_mismatch(mutate) -> None:
    from app.core.exceptions import AppError

    data = b"synthetic-pipeline-check"
    raw = file_ref(data)
    key = raw["key"]
    mutate(raw)
    ref = InputFileRef.model_validate(raw)
    with pytest.raises(AppError) as exc:
        StorageReader(storage_settings(), FakeS3({key: data})).read_verified(ref, ORG)
    assert exc.value.code == "INPUT_FILE_INVALID"
    assert exc.value.retryable is False


def test_storage_reader_rejects_other_organization_key() -> None:
    from app.core.exceptions import AppError

    data = b"x" * 10
    ref = InputFileRef.model_validate(file_ref(data, org=str(uuid.uuid4())))
    fake = FakeS3({ref.key: data})
    with pytest.raises(AppError):
        StorageReader(storage_settings(), fake).read_verified(ref, ORG)
    assert fake.calls == []  # 저장소에 요청하지 않는다


def test_storage_reader_missing_object_is_not_retryable() -> None:
    from app.core.exceptions import AppError

    ref = InputFileRef.model_validate(file_ref(b"abc"))
    with pytest.raises(AppError) as exc:
        StorageReader(storage_settings(), FakeS3({})).read_verified(ref, ORG)
    assert exc.value.code == "INPUT_FILE_INVALID"


def test_storage_unreachable_is_retryable() -> None:
    from botocore.exceptions import EndpointConnectionError

    from app.core.exceptions import AppError

    class Down:
        def get_object(self, **_):
            raise EndpointConnectionError(endpoint_url="http://storage")

    ref = InputFileRef.model_validate(file_ref(b"abc"))
    with pytest.raises(AppError) as exc:
        StorageReader(storage_settings(), Down()).read_verified(ref, ORG)
    assert exc.value.code == "STORAGE_UNAVAILABLE"
    assert exc.value.retryable is True


def test_storage_not_configured_is_reported() -> None:
    from app.core.exceptions import AppError

    ref = InputFileRef.model_validate(file_ref(b"abc"))
    with pytest.raises(AppError) as exc:
        StorageReader(storage_settings()).read_verified(ref, ORG)
    assert exc.value.code == "STORAGE_UNAVAILABLE"


@pytest.mark.parametrize(
    "key",
    ["../etc/passwd", "organizations/x/files/y", "organizations/a/files/b/../../c", "/abs/key"],
)
def test_unsafe_storage_keys_fail_contract(key: str) -> None:
    from pydantic import ValidationError

    with pytest.raises(ValidationError):
        InputFileRef.model_validate(file_ref(b"abc", key=key))


def test_pipeline_check_with_input_file(internal_client: TestClient) -> None:
    data = b"synthetic file for pipeline check"
    ref = file_ref(data)
    internal_client.app.state.inference._storage = StorageReader(storage_settings(), FakeS3({ref["key"]: data}))
    res = internal_client.post("/internal/v1/analysis/execute", json=body(input=None, inputFile=ref))
    assert res.status_code == 200, res.text
    metrics = {m["code"]: m["value"] for m in res.json()["metrics"]}
    assert metrics == {"INPUT_FILE_BYTES": len(data)}
    assert "INPUT_FILE_CHECKSUM_VERIFIED" in res.json()["qualityFlags"]
