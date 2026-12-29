"""PostureAnalysisEngine 통합 테스트: 내부 API(HTTP) → 저장소 chunk 검증 → gzip 해제 → 분석 → 결과 스키마.

좌표는 합성 Fixture(수학적 기대값). Object Storage는 메모리 Fake S3(테스트 더블)이며
실제 RustFS 경로는 CI pipeline E2E에서 검증한다.
"""

from __future__ import annotations

import gzip
import hashlib
import json
import math
import uuid

import pytest
from fastapi.testclient import TestClient

from app.engines.posture_analysis import PostureAnalysisEngine, PostureJob
from app.schemas.posture import PostureAnalysisInput, PostureAnalysisOutput
from app.services.inference import InferenceService
from app.services.storage import StorageReader
from tests.posture_fixtures import BASE_FRONT, gz_chunks, static_session
from tests.test_analysis_execute import ORG, FakeS3, body, storage_settings

SESSION = "01940000-0000-7000-8000-0000000000aa"


def chunk_refs(
    chunks: list[tuple[int, bytes]], session: str = SESSION, org: str = ORG
) -> tuple[list[dict], dict[str, bytes]]:
    refs, objects = [], {}
    for seq, data in chunks:
        digest = hashlib.sha256(data).hexdigest()
        key = f"organizations/{org}/motion-sessions/{session}/chunks/{seq:06d}-{uuid.uuid4()}-{digest[:12]}.json.gz"
        refs.append(
            {
                "bucket": "remove-private",
                "key": key,
                "sizeBytes": len(data),
                "sha256": hashlib.sha256(data).hexdigest(),
                "sequenceNumber": seq,
            }
        )
        objects[key] = data
    return refs, objects


def posture_input(refs: list[dict], view: str = "FRONT", facing: str = "UNKNOWN", **over: object) -> dict:
    d = {
        "motionSessionId": SESSION,
        "captureView": view,
        "facingDirection": facing,
        "cameraMirrored": True,
        "captureProtocolVersion": "1.0",
        "algorithmVersion": "1.0.0",
        "landmarkSource": "CLIENT_MODEL",
        "coordinateSchemaVersion": "1.0",
        "poseModel": {
            "name": "mediapipe-pose-landmarker",
            "variant": "FULL",
            "version": "float16/1",
            "checksum": "5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1",
            "sdkVersion": "1.5.0",
        },
        "chunks": refs,
    }
    d.update(over)
    return d


@pytest.fixture
def client_with_storage(internal_client: TestClient):
    def install(objects: dict[str, bytes]) -> TestClient:
        app = internal_client.app
        settings = storage_settings()
        app.state.inference = InferenceService(
            app.state.settings, app.state.engine_registry, app.state.metrics, StorageReader(settings, FakeS3(objects))
        )
        return internal_client

    return install


def test_posture_analysis_end_to_end_over_internal_api(client_with_storage) -> None:  # type: ignore[no-untyped-def]
    pts = dict(BASE_FRONT)
    pts[11], pts[12] = (760, -180), (560, -200)
    refs, objects = chunk_refs(gz_chunks(static_session(pts, n=80)))
    c = client_with_storage(objects)
    res = c.post(
        "/internal/v1/analysis/execute", json=body(analysisType="POSTURE_ANALYSIS", postureInput=posture_input(refs))
    )
    assert res.status_code == 200, res.text
    data = res.json()
    assert data["source"] == "PATIENT_DATA"
    assert data["engine"] == {
        "name": "remove-posture-geometry",
        "version": "1.0.0",
        "kind": "GEOMETRY_ALGORITHM",
        "modelName": None,
        "modelVersion": None,
        "device": "cpu",
    }
    post = PostureAnalysisOutput.model_validate(data["posture"])
    assert post.provenance.landmark_source == "CLIENT_MODEL"  # 원본 출처 유지(SERVER_MODEL로 바꾸지 않음)
    assert post.provenance.analysis_source == "SERVER_GEOMETRY"
    tilt = next(m for m in post.metrics if m.code == "SHOULDER_TILT_DEG")
    assert tilt.value == pytest.approx(math.degrees(math.atan2(20, 200)), abs=1e-9)
    assert post.input_manifest_hash == data["posture"]["inputManifestHash"]
    assert "NOT_A_DIAGNOSIS" in data["qualityFlags"]


def test_chunk_from_other_session_rejected(client_with_storage) -> None:  # type: ignore[no-untyped-def]
    refs, objects = chunk_refs(
        gz_chunks(static_session(BASE_FRONT, n=30)), session="01940000-0000-7000-8000-0000000000bb"
    )
    c = client_with_storage(objects)
    res = c.post(
        "/internal/v1/analysis/execute", json=body(analysisType="POSTURE_ANALYSIS", postureInput=posture_input(refs))
    )
    assert res.status_code == 422 and res.json()["error"]["code"] == "INPUT_FILE_INVALID"


def test_tampered_chunk_checksum_rejected(client_with_storage) -> None:  # type: ignore[no-untyped-def]
    refs, objects = chunk_refs(gz_chunks(static_session(BASE_FRONT, n=30)))
    objects[refs[0]["key"]] = gzip.compress(b'{"schemaVersion":"1.0","frames":[]}')
    c = client_with_storage(objects)
    res = c.post(
        "/internal/v1/analysis/execute", json=body(analysisType="POSTURE_ANALYSIS", postureInput=posture_input(refs))
    )
    assert res.status_code == 422


def test_arbitrary_storage_key_rejected_by_contract(client_with_storage) -> None:  # type: ignore[no-untyped-def]
    refs, objects = chunk_refs(gz_chunks(static_session(BASE_FRONT, n=30)))
    refs[0]["key"] = "../../etc/passwd"
    c = client_with_storage(objects)
    res = c.post(
        "/internal/v1/analysis/execute", json=body(analysisType="POSTURE_ANALYSIS", postureInput=posture_input(refs))
    )
    assert res.status_code in (400, 422)


def test_unsupported_algorithm_version_rejected(client_with_storage) -> None:  # type: ignore[no-untyped-def]
    refs, objects = chunk_refs(gz_chunks(static_session(BASE_FRONT, n=30)))
    c = client_with_storage(objects)
    res = c.post(
        "/internal/v1/analysis/execute",
        json=body(analysisType="POSTURE_ANALYSIS", postureInput=posture_input(refs, algorithmVersion="9.9.9")),
    )
    assert res.status_code == 422 and res.json()["error"]["code"] == "INPUT_INVALID"


def test_engine_requires_posture_input(internal_client: TestClient) -> None:
    res = internal_client.post("/internal/v1/analysis/execute", json=body(analysisType="POSTURE_ANALYSIS"))
    assert res.status_code == 422


def test_decompression_bomb_limited() -> None:
    from app.analysis.posture.config import PostureConfig
    from app.core.config import Settings
    from app.engines.base import EngineInputError

    big = gzip.compress(b"{" + b" " * (5 * 1024 * 1024) + b"}")
    refs, _ = chunk_refs([(1, big)])
    eng = PostureAnalysisEngine(Settings(), PostureConfig())
    job = PostureJob(PostureAnalysisInput.model_validate(posture_input(refs)), [(1, big)])
    with pytest.raises(EngineInputError):
        eng.run(job, None)


def test_capabilities_report_posture_available(internal_client: TestClient) -> None:
    caps = {c["type"]: c for c in internal_client.get("/internal/v1/capabilities").json()["capabilities"]}
    assert caps["POSTURE_ANALYSIS"]["available"] is True
    assert caps["POSTURE_ANALYSIS"]["engineKind"] == "GEOMETRY_ALGORITHM"


def test_result_json_has_no_nan(client_with_storage) -> None:  # type: ignore[no-untyped-def]
    frames = static_session(BASE_FRONT, n=40)
    frames[3]["normalized"], frames[3]["detectedPoseCount"] = None, 0
    refs, objects = chunk_refs(gz_chunks(frames))
    res = client_with_storage(objects).post(
        "/internal/v1/analysis/execute", json=body(analysisType="POSTURE_ANALYSIS", postureInput=posture_input(refs))
    )
    assert res.status_code == 200
    json.dumps(res.json(), allow_nan=False)
