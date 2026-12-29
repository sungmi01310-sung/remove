"""ExerciseMotionAnalysisEngine 통합 테스트: 내부 API(HTTP) → 저장소 chunk 검증 → gzip 해제 → 분석 → 결과 계약.

좌표는 합성 Fixture(수학적 기대값). Object Storage는 메모리 Fake S3(테스트 더블)이다.
보안: 정의 해시 변조·Reference 체크섬 변조·다른 세션 chunk·임의 저장소 키·비활성 엔진·입력 누락.
"""

from __future__ import annotations

import gzip
import json

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.engines.base import EngineInputError
from app.engines.exercise_motion import ExerciseJob, ExerciseMotionAnalysisEngine
from app.schemas.exercise_motion import ExerciseMotionAnalysisInput, ExerciseMotionAnalysisOutput
from app.services.inference import InferenceService
from app.services.storage import StorageReader
from tests.exercise_fixtures import SESSION, exercise_input, motion_frames, reference_snapshot, rep_profile
from tests.integration.test_posture_engine import chunk_refs
from tests.posture_fixtures import gz_chunks
from tests.test_analysis_execute import FakeS3, body, make_client, storage_settings

EX = "ELBOW_FLEXION_EXTENSION"
URL = "/internal/v1/analysis/execute"


@pytest.fixture
def client_with_storage(internal_client: TestClient):  # type: ignore[no-untyped-def]
    def install(objects: dict[str, bytes]) -> TestClient:
        app = internal_client.app
        reader = StorageReader(storage_settings(), FakeS3(objects))
        app.state.inference = InferenceService(app.state.settings, app.state.engine_registry, app.state.metrics, reader)
        return internal_client

    return install


def _frames(reps: int = 3) -> list[dict]:
    prof = rep_profile(10, 120)
    return motion_frames(EX, "LEFT", prof, n=int((reps * prof.period + 800) / (1000 / 30)))


def _req(refs: list[dict], **over) -> dict:
    return body(analysisType="MOTION_ANALYSIS", exerciseInput=exercise_input(EX, "LEFT", refs, **over))


def test_exercise_analysis_end_to_end_over_internal_api(client_with_storage) -> None:  # type: ignore[no-untyped-def]
    refs, objects = chunk_refs(gz_chunks(_frames()), session=SESSION)
    res = client_with_storage(objects).post(URL, json=_req(refs, reference=reference_snapshot(EX, "LEFT")))
    assert res.status_code == 200, res.text
    data = res.json()
    assert data["engine"]["name"] == "exercise-motion-analysis" and data["engine"]["kind"] == "GEOMETRY_ALGORITHM"
    assert data["engine"]["modelName"] is None
    assert data["posture"] is None
    out = ExerciseMotionAnalysisOutput.model_validate(data["exerciseMotion"])
    assert out.repetition_summary.repetition_count == 3
    assert out.input_source == "CLIENT_MODEL" and out.analysis_source == "SERVER_GEOMETRY"
    assert out.reference_comparison.status == "COMPARED"
    assert out.reference_comparison.compared_repetition_count == 3
    assert out.definition_hash == exercise_input(EX, "LEFT", refs)["definition"]["configurationHash"]
    assert "NOT_A_DIAGNOSIS" in data["qualityFlags"]
    metrics = {m["code"]: m["value"] for m in data["metrics"]}
    assert metrics["EXERCISE_COMPLETED_REPETITIONS"] == 3
    # 결과에 점수·진단·정상 판정 필드가 없다
    text = json.dumps(data).lower()
    for banned in ('"score"', '"diagnosis"', '"isnormal"', '"normal"', '"abnormal"', '"prescription"'):
        assert banned not in text
    json.dumps(data, allow_nan=False)


def test_no_reference_means_comparison_not_available(client_with_storage) -> None:  # type: ignore[no-untyped-def]
    refs, objects = chunk_refs(gz_chunks(_frames(2)), session=SESSION)
    res = client_with_storage(objects).post(URL, json=_req(refs))
    assert res.status_code == 200
    cmp_ = res.json()["exerciseMotion"]["referenceComparison"]
    assert cmp_["status"] == "COMPARISON_NOT_AVAILABLE" and cmp_["medianNormalizedDistance"] is None


def test_incompatible_reference_is_reported_not_compared(client_with_storage) -> None:  # type: ignore[no-untyped-def]
    refs, objects = chunk_refs(gz_chunks(_frames(2)), session=SESSION)
    ref = reference_snapshot(EX, "LEFT", view="RIGHT_SIDE")
    res = client_with_storage(objects).post(URL, json=_req(refs, reference=ref))
    assert res.status_code == 200
    cmp_ = res.json()["exerciseMotion"]["referenceComparison"]
    assert cmp_["status"] == "REFERENCE_INCOMPATIBLE" and "DIFFERENT_CAPTURE_VIEW" in cmp_["reasons"]
    assert cmp_["repetitions"] == []


def test_tampered_definition_hash_is_rejected(client_with_storage) -> None:  # type: ignore[no-untyped-def]
    refs, objects = chunk_refs(gz_chunks(_frames(1)), session=SESSION)
    req = _req(refs)
    req["exerciseInput"]["definition"]["config"]["minAmplitudeDeg"] = 5  # 해시는 그대로
    res = client_with_storage(objects).post(URL, json=req)
    assert res.status_code == 422
    assert res.json()["error"]["code"] == "INVALID_EXERCISE_CONFIGURATION"
    assert res.json()["error"]["retryable"] is False


def test_tampered_reference_checksum_is_rejected(client_with_storage) -> None:  # type: ignore[no-untyped-def]
    refs, objects = chunk_refs(gz_chunks(_frames(1)), session=SESSION)
    ref = reference_snapshot(EX, "LEFT")
    ref["samples"] = [*ref["samples"][:-1], 1.0]
    res = client_with_storage(objects).post(URL, json=_req(refs, reference=ref))
    assert res.status_code == 422 and res.json()["error"]["code"] == "ARTIFACT_CHECKSUM_MISMATCH"


def test_exercise_type_mismatch_with_definition_is_rejected(client_with_storage) -> None:  # type: ignore[no-untyped-def]
    refs, objects = chunk_refs(gz_chunks(_frames(1)), session=SESSION)
    req = _req(refs)
    req["exerciseInput"]["exerciseType"] = "KNEE_FLEXION_EXTENSION"
    res = client_with_storage(objects).post(URL, json=req)
    assert res.status_code == 422 and res.json()["error"]["code"] == "INVALID_EXERCISE_CONFIGURATION"


def test_chunk_from_other_session_rejected(client_with_storage) -> None:  # type: ignore[no-untyped-def]
    refs, objects = chunk_refs(gz_chunks(_frames(1)), session="01940000-0000-7000-8000-0000000000bb")
    res = client_with_storage(objects).post(URL, json=_req(refs))
    assert res.status_code == 422 and res.json()["error"]["code"] == "INPUT_FILE_INVALID"


def test_tampered_chunk_rejected(client_with_storage) -> None:  # type: ignore[no-untyped-def]
    refs, objects = chunk_refs(gz_chunks(_frames(1)), session=SESSION)
    objects[refs[0]["key"]] = gzip.compress(b'{"schemaVersion":"1.0","frames":[]}')
    res = client_with_storage(objects).post(URL, json=_req(refs))
    assert res.status_code == 422


def test_arbitrary_storage_key_rejected_by_contract(client_with_storage) -> None:  # type: ignore[no-untyped-def]
    refs, objects = chunk_refs(gz_chunks(_frames(1)), session=SESSION)
    refs[0]["key"] = "../../etc/passwd"
    res = client_with_storage(objects).post(URL, json=_req(refs))
    assert res.status_code in (400, 422)


def test_extra_fields_in_input_rejected(client_with_storage) -> None:  # type: ignore[no-untyped-def]
    refs, objects = chunk_refs(gz_chunks(_frames(1)), session=SESSION)
    req = _req(refs)
    req["exerciseInput"]["patientName"] = "홍길동"
    res = client_with_storage(objects).post(URL, json=req)
    assert res.status_code == 400
    assert "홍길동" not in res.text


def test_engine_requires_exercise_input(internal_client: TestClient) -> None:
    res = internal_client.post(URL, json=body(analysisType="MOTION_ANALYSIS"))
    assert res.status_code == 422 and res.json()["error"]["code"] == "INPUT_INVALID"


def test_engine_disabled_by_config(monkeypatch: pytest.MonkeyPatch) -> None:
    with make_client(monkeypatch, AI_EXERCISE_MOTION_ANALYSIS_ENABLED="false") as c:
        caps = {x["type"]: x for x in c.get("/internal/v1/capabilities").json()["capabilities"]}
        assert caps["MOTION_ANALYSIS"]["available"] is False
        assert caps["MOTION_ANALYSIS"]["unavailableReason"] == "DISABLED_BY_CONFIG"
        res = c.post(URL, json=body(analysisType="MOTION_ANALYSIS"))
        assert res.status_code == 422 and res.json()["error"]["code"] == "ENGINE_UNAVAILABLE"


def test_decompression_bomb_limited() -> None:
    big = gzip.compress(b"{" + b" " * (5 * 1024 * 1024) + b"}")
    refs, _ = chunk_refs([(1, big)], session=SESSION)
    inp = ExerciseMotionAnalysisInput.model_validate(exercise_input(EX, "LEFT", refs))
    with pytest.raises(EngineInputError):
        ExerciseMotionAnalysisEngine(Settings()).run(ExerciseJob(inp, [(1, big)]), None)


def test_metrics_exported_without_identifiers(client_with_storage) -> None:  # type: ignore[no-untyped-def]
    refs, objects = chunk_refs(gz_chunks(_frames(1)), session=SESSION)
    c = client_with_storage(objects)
    assert c.post(URL, json=_req(refs)).status_code == 200
    text = c.get("/internal/metrics").text
    assert 'remove_exercise_analysis_total{exercise_type="ELBOW_FLEXION_EXTENSION",quality_status="VALID"} 1.0' in text
    assert SESSION not in text
    assert refs[0]["key"] not in text
