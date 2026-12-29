"""STEP 08 POSE_ESTIMATION 엔진 테스트.

구분:
- [로직] 모델을 실행하지 않는 테스트: 설정·가용성·입력 검증·좌표 변환·품질 플래그·계약 일치. (모델 통합 검증이 아님)
- [실제 모델] mediapipe + 체크섬 검증된 .task 파일 + 공식 테스트 이미지로 실제 추론. 조건이 없으면 skip하며
  skip 사유를 남긴다(로컬 Windows는 애플리케이션 제어로 mediapipe 네이티브 라이브러리 로드가 차단됨 → CI에서 실행).
"""

from __future__ import annotations

import json
import os
import re
from pathlib import Path
from types import SimpleNamespace

import pytest

from app.core.config import Settings
from app.core.exceptions import AppError
from app.engines.base import EngineInputError
from app.engines.pose_estimation import APP_ROOT, PoseEstimationEngine, assess_quality, file_sha256, to_tuples
from app.engines.pose_landmarks import POSE_LANDMARK_NAMES, POSE_MODEL_FILE_VERSION, POSE_MODEL_FILES, POSE_MODEL_NAME
from app.engines.registry import ANALYSIS_TYPES, build_registry

REPO = APP_ROOT.parents[1]
FIXTURES = APP_ROOT / "tests" / "fixtures" / "pose"


def settings(**over: object) -> Settings:
    base: dict[str, object] = {"APP_ENV": "test"}
    base.update(over)
    return Settings(**base)  # type: ignore[arg-type]


def lm(
    x: float, y: float, z: float = 0.0, visibility: float | None = 0.9, presence: float | None = 0.9
) -> SimpleNamespace:
    return SimpleNamespace(x=x, y=y, z=z, visibility=visibility, presence=presence)


# ── [로직] 계약·메타데이터 ──────────────────────────────────────────────────


def test_landmark_names_match_shared_contract() -> None:
    path = REPO / "packages" / "shared-types" / "contracts" / "pose-landmarks.json"
    data = json.loads(path.read_text(encoding="utf-8"))
    assert [item["name"] for item in data["landmarks"]] == list(POSE_LANDMARK_NAMES)
    assert [item["index"] for item in data["landmarks"]] == list(range(33))


def test_model_files_match_manifest() -> None:
    manifest = json.loads((REPO / "scripts" / "pose-models.manifest.json").read_text(encoding="utf-8"))
    for variant, (file_name, sha) in POSE_MODEL_FILES.items():
        entry = manifest["models"][variant.lower()]
        assert entry["file"] == file_name
        assert entry["sha256"] == sha
    assert manifest["modelInfo"]["name"] == POSE_MODEL_NAME
    assert manifest["modelInfo"]["modelVersion"] == POSE_MODEL_FILE_VERSION


def test_python_requirement_pins_same_mediapipe_version_as_manifest() -> None:
    manifest = json.loads((REPO / "scripts" / "pose-models.manifest.json").read_text(encoding="utf-8"))
    req = (APP_ROOT / "requirements.txt").read_text(encoding="utf-8")
    assert re.search(rf"^mediapipe=={re.escape(manifest['sdk']['pythonVersion'])}\b", req, re.M)


def test_pose_estimation_is_registered_analysis_type() -> None:
    assert "POSE_ESTIMATION" in ANALYSIS_TYPES
    registry = build_registry(settings())
    engine, available, reason = registry.status("POSE_ESTIMATION")
    assert engine is not None
    assert available is False
    assert reason == "DISABLED_BY_CONFIG"  # 기본 비활성


# ── [로직] 가용성 ───────────────────────────────────────────────────────────


def test_disabled_in_production() -> None:
    s = settings(APP_ENV="production", AI_INTERNAL_SERVICE_TOKEN="x" * 40, AI_POSE_ENGINE_ENABLED="true")
    assert PoseEstimationEngine(s).health_check() == (False, "DISABLED_IN_PRODUCTION")


def test_model_missing_reports_unavailable(tmp_path: Path) -> None:
    eng = PoseEstimationEngine(settings(AI_POSE_ENGINE_ENABLED="true", AI_POSE_MODEL_DIR=str(tmp_path)))
    assert eng.health_check() == (False, "MODEL_NOT_FOUND")


def test_checksum_mismatch_reports_unavailable(tmp_path: Path) -> None:
    (tmp_path / POSE_MODEL_FILES["FULL"][0]).write_bytes(b"not a real model")
    eng = PoseEstimationEngine(settings(AI_POSE_ENGINE_ENABLED="true", AI_POSE_MODEL_DIR=str(tmp_path)))
    assert eng.health_check() == (False, "MODEL_CHECKSUM_MISMATCH")
    # 사용 불가 엔진은 실행하지 않는다(합성 좌표 생성 없음)
    with pytest.raises(AppError):
        eng._ensure_landmarker()


def test_capabilities_lists_pose_estimation_unavailable(internal_client) -> None:  # type: ignore[no-untyped-def]
    body = internal_client.get("/internal/v1/capabilities").json()
    cap = next(c for c in body["capabilities"] if c["type"] == "POSE_ESTIMATION")
    assert cap["available"] is False
    assert cap["unavailableReason"] == "DISABLED_BY_CONFIG"
    assert cap["engineKind"] == "AI_MODEL"
    assert cap["requiresStorage"] is True


# ── [로직] 입력 검증 ────────────────────────────────────────────────────────


@pytest.mark.parametrize(
    ("payload", "data"),
    [
        (None, None),
        (None, b"GIF89a...."),
        (SimpleNamespace(points=[[0.1, 0.2]]), b"\xff\xd8\xff\xe0"),
    ],
)
def test_rejects_invalid_input(payload: object, data: bytes | None) -> None:
    eng = PoseEstimationEngine(settings())
    with pytest.raises(EngineInputError):
        eng.validate_input(payload, data)


def test_rejects_undecodable_image() -> None:
    # opencv(cv2)는 mediapipe 의존성 — 미설치 환경에서는 실제 모델 테스트와 함께 CI에서 확인
    pytest.importorskip("cv2", reason="cv2 not installed")
    eng = PoseEstimationEngine(settings())
    with pytest.raises(EngineInputError):
        eng.preprocess(eng.validate_input(None, b"\xff\xd8\xff" + b"\x00" * 64))


# ── [로직] 좌표 변환·품질 플래그 (프론트엔드 assessQuality와 같은 규칙) ─────────


def test_to_tuples_requires_33_finite_landmarks() -> None:
    assert to_tuples([lm(0.5, 0.5)] * 32) is None
    assert to_tuples([lm(0.5, float("nan"))] + [lm(0.5, 0.5)] * 32) is None
    out = to_tuples([lm(0.5, 0.5, -0.1, None, 0.8)] * 33)
    assert out is not None and len(out) == 33
    assert out[0] == [0.5, 0.5, -0.1, None, 0.8]  # 없는 visibility는 null(임의 기본값 금지)


def test_out_of_range_scores_become_null_not_clipped() -> None:
    out = to_tuples([lm(0.5, 0.5, 0, 1.7, -0.2)] * 33)
    assert out is not None and out[0][3] is None and out[0][4] is None


def test_quality_flags() -> None:
    assert assess_quality(None, 0, None) == ["NO_POSE"]
    full = [[0.5, 0.5, 0.0, 0.99, 0.99] for _ in range(33)]
    assert assess_quality(full, 1, 33) == []
    low = [row[:] for row in full]
    low[0][3] = 0.1
    assert assess_quality(low, 1, 33) == ["LOW_VISIBILITY"]
    legs_out = [row[:] for row in full]
    for i in (25, 26, 27, 28):
        legs_out[i][1] = 1.3  # 프레임 아래로 벗어남(좌표는 그대로 유지)
    assert assess_quality(legs_out, 1, 33) == ["OUT_OF_FRAME", "PARTIAL_BODY"]
    assert legs_out[27][1] == 1.3


# ── [실제 모델] MediaPipe Pose Landmarker FULL + 공식 테스트 이미지 ───────────


def _parse_pbtxt(path: Path) -> list[tuple[float, float]]:
    text = path.read_text(encoding="utf-8")
    blocks = re.findall(r"landmark \{([^}]*)\}", text)
    out = []
    for b in blocks:
        x = float(re.search(r"x: ([-0-9.e]+)", b).group(1))  # type: ignore[union-attr]
        y = float(re.search(r"y: ([-0-9.e]+)", b).group(1))  # type: ignore[union-attr]
        out.append((x, y))
    return out


def _real_model_skip_reason() -> str | None:
    try:
        import mediapipe  # noqa: F401, PLC0415
    except Exception as exc:  # noqa: BLE001
        return f"BLOCKED: mediapipe import 실패({type(exc).__name__}) — 실제 모델 테스트는 CI(Linux)에서 실행"
    model = APP_ROOT / "models" / "pose" / POSE_MODEL_FILES["FULL"][0]
    if not model.is_file():
        return "모델 파일 없음 — `yarn setup:pose-models` 실행 필요"
    if not (FIXTURES / "pose.jpg").is_file():
        return "테스트 이미지 없음 — `yarn setup:pose-models` 실행 필요"
    return None


_SKIP = _real_model_skip_reason()
real_model = pytest.mark.skipif(_SKIP is not None, reason=_SKIP or "")


def test_real_model_tests_are_not_skipped_in_ci() -> None:
    """CI(POSE_REAL_MODEL_REQUIRED=1)에서는 실제 모델 테스트를 건너뛰면 실패한다(skip을 통과로 보고하지 않음)."""
    if os.environ.get("POSE_REAL_MODEL_REQUIRED") == "1":
        assert _SKIP is None, _SKIP


@real_model
def test_real_model_detects_official_pose_image_within_tolerance() -> None:
    eng = PoseEstimationEngine(settings(AI_POSE_ENGINE_ENABLED="true"))
    assert eng.health_check() == (True, None)
    assert file_sha256(eng.model_path) == POSE_MODEL_FILES["FULL"][1]
    image = (FIXTURES / "pose.jpg").read_bytes()
    try:
        out = eng.run(None, image)
    finally:
        eng.close()
    pose = out.pose
    assert pose is not None
    assert pose["inference_source"] == "SERVER_MODEL"
    assert pose["detected_pose_count"] == 1
    assert (pose["frame_width"], pose["frame_height"]) == (1000, 667)
    assert len(pose["normalized"]) == 33 and len(pose["world"]) == 33
    expected = _parse_pbtxt(FIXTURES / "pose_landmarks.pbtxt")
    assert len(expected) == 33
    # MediaPipe 공식 pose_landmarker_test와 같은 허용 오차(0.03, 정규화 좌표). 공식 기대값은 공식 테스트 모델로 생성됨.
    diffs = [max(abs(p[0] - e[0]), abs(p[1] - e[1])) for p, e in zip(pose["normalized"], expected, strict=True)]
    assert max(diffs) < 0.03, f"max diff {max(diffs):.4f}"
    assert "NO_POSE" not in pose["quality_flags"]
    assert pose["inference_duration_ms"] > 0


@real_model
def test_real_model_returns_no_pose_for_blank_image() -> None:
    import cv2  # noqa: PLC0415
    import numpy as np  # noqa: PLC0415

    ok, buf = cv2.imencode(".png", np.full((480, 640, 3), 255, dtype=np.uint8))
    assert ok
    eng = PoseEstimationEngine(settings(AI_POSE_ENGINE_ENABLED="true"))
    try:
        out = eng.run(None, buf.tobytes())
    finally:
        eng.close()
    assert out.pose is not None
    assert out.pose["detected_pose_count"] == 0
    assert out.pose["normalized"] is None and out.pose["world"] is None  # 이전 값·합성 좌표로 채우지 않음
    assert out.pose["quality_flags"] == ["NO_POSE"]
