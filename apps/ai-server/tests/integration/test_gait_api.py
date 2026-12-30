"""GaitAnalysisEngine 통합 테스트: 내부 API(HTTP) → 저장소 chunk SHA-256 검증 → gzip 해제 → 보행 분석 → 결과 계약.

좌표는 Synthetic Landmark Sequence(실제 사람 보행 아님). Object Storage는 메모리 Fake S3(테스트 더블).
"""

from __future__ import annotations

import gzip
import json

import pytest
from fastapi.testclient import TestClient

from app.analysis.gait.synthetic import SyntheticGaitConfig, generate, to_landmark_batches
from app.core.config import Settings
from app.engines.base import EngineInputError
from app.engines.gait_analysis import GaitAnalysisEngine, GaitJob
from app.schemas.gait import GaitAnalysisInput, GaitAnalysisOutput
from app.services.inference import InferenceService
from app.services.storage import StorageReader
from tests.exercise_fixtures import POSE_MODEL, SESSION
from tests.integration.test_posture_engine import chunk_refs
from tests.test_analysis_execute import FakeS3, body, make_client, storage_settings

URL = "/internal/v1/analysis/execute"


@pytest.fixture
def client_with_storage(internal_client: TestClient):  # type: ignore[no-untyped-def]
    def install(objects: dict[str, bytes]) -> TestClient:
        app = internal_client.app
        reader = StorageReader(storage_settings(), FakeS3(objects))
        app.state.inference = InferenceService(app.state.settings, app.state.engine_registry, app.state.metrics, reader)
        return internal_client

    return install


def _chunks(cfg: SyntheticGaitConfig | None = None) -> list[tuple[int, bytes]]:
    g = generate(cfg or SyntheticGaitConfig())
    return [(i + 1, gzip.compress(b)) for i, b in enumerate(to_landmark_batches(g))]


def gait_input(refs: list[dict], **over: object) -> dict:
    d = {
        "motionSessionId": SESSION,
        "captureView": "LEFT_SIDE",
        "walkingDirection": "IMAGE_LEFT_TO_RIGHT",
        "walkingMode": "OVERGROUND",
        "cameraMirrored": False,
        "captureProtocolVersion": "1.0",
        "algorithmVersion": "1.0.0",
        "landmarkSource": "CLIENT_MODEL",
        "coordinateSchemaVersion": "1.0",
        "poseModel": POSE_MODEL,
        "chunks": refs,
    }
    d.update(over)
    return d


def test_gait_analysis_end_to_end_over_internal_api(client_with_storage) -> None:  # type: ignore[no-untyped-def]
    refs, objects = chunk_refs(_chunks(), session=SESSION)
    res = client_with_storage(objects).post(URL, json=body(analysisType="GAIT_ANALYSIS", gaitInput=gait_input(refs)))
    assert res.status_code == 200, res.text
    data = res.json()
    assert data["engine"]["name"] == "gait-analysis" and data["engine"]["kind"] == "GEOMETRY_ALGORITHM"
    assert data["engine"]["modelName"] is None  # 학습 모델을 실행하지 않음(STEP 11 모델 미사용)
    out = GaitAnalysisOutput.model_validate(data["gait"])
    assert out.quality_status == "VALID"
    assert out.input_source == "CLIENT_MODEL" and out.analysis_source == "SERVER_GEOMETRY"
    assert out.step_summary.estimated_step_count and out.step_summary.estimated_step_count > 10
    assert out.cadence_summary.value is not None
    assert "NOT_A_DIAGNOSIS" in data["qualityFlags"]
    assert {m["code"] for m in data["metrics"]} >= {"ESTIMATED_STEP_COUNT"}
    text = json.dumps(data)
    for banned in ("score", "diagnosis", "normalRange", "abnormal", "fallRisk"):
        assert f'"{banned}' not in text


def test_patient_fields_rejected_and_not_echoed(client_with_storage) -> None:  # type: ignore[no-untyped-def]
    refs, objects = chunk_refs(_chunks(), session=SESSION)
    inp = gait_input(refs)
    inp["patientName"] = "홍길동"
    res = client_with_storage(objects).post(URL, json=body(analysisType="GAIT_ANALYSIS", gaitInput=inp))
    assert res.status_code == 400 and "홍길동" not in res.text


def test_tampered_chunk_rejected(client_with_storage) -> None:  # type: ignore[no-untyped-def]
    refs, objects = chunk_refs(_chunks(), session=SESSION)
    key = refs[0]["key"]
    objects[key] = objects[key][:-3] + b"xyz"  # 크기 같고 SHA-256 다름
    res = client_with_storage(objects).post(URL, json=body(analysisType="GAIT_ANALYSIS", gaitInput=gait_input(refs)))
    assert res.status_code >= 400
    assert res.json()["error"]["retryable"] is False


def test_unsupported_protocol_is_a_result_not_an_error(client_with_storage) -> None:  # type: ignore[no-untyped-def]
    refs, objects = chunk_refs(_chunks(), session=SESSION)
    res = client_with_storage(objects).post(
        URL,
        json=body(
            analysisType="GAIT_ANALYSIS",
            gaitInput=gait_input(refs, captureView="FRONT", walkingDirection="TOWARDS_CAMERA"),
        ),
    )
    assert res.status_code == 200
    assert res.json()["gait"]["qualityStatus"] == "UNSUPPORTED_PROTOCOL"


def test_engine_requires_gait_input(internal_client: TestClient) -> None:
    res = internal_client.post(URL, json=body(analysisType="GAIT_ANALYSIS"))
    assert res.status_code == 422 and res.json()["error"]["code"] == "INPUT_INVALID"


def test_engine_disabled_by_config(monkeypatch: pytest.MonkeyPatch) -> None:
    with make_client(monkeypatch, AI_GAIT_ANALYSIS_ENABLED="false") as c:
        caps = {x["type"]: x for x in c.get("/internal/v1/capabilities").json()["capabilities"]}
        assert caps["GAIT_ANALYSIS"]["available"] is False
        assert caps["GAIT_ANALYSIS"]["unavailableReason"] == "DISABLED_BY_CONFIG"


def test_unknown_algorithm_version_rejected() -> None:
    refs, _ = chunk_refs(_chunks(), session=SESSION)
    inp = GaitAnalysisInput.model_validate(gait_input(refs, algorithmVersion="9.9.9"))
    with pytest.raises(EngineInputError):
        GaitAnalysisEngine(Settings()).run(GaitJob(inp, _chunks()), None)
