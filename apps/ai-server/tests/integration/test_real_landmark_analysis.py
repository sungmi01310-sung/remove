"""실제 MediaPipe 출력 좌표로 자세 측정 — 수학 Fixture 테스트와 분리.

- 입력 A: Python MediaPipe(FULL, IMAGE 모드)가 공식 테스트 이미지 pose.jpg(1000×667)에서
  실제 계산한 좌표(Fixture, SERVER_MODEL)
- 입력 B: STEP 08 브라우저(tasks-vision, Web Worker·GPU)가 같은 이미지를 1280×720 레터박스 영상으로
  받아 계산한 좌표(CLIENT_MODEL)
- 정지 이미지 1장의 추론이므로 시계열 안정성 검증이 아니다(같은 이미지를 복제해 독립 측정이라고 하지 않는다).
- 기대값은 테스트 안에서 좌표 숫자로 직접 계산한다(엔진 출력 복사 금지).
"""

from __future__ import annotations

import json
import math
from pathlib import Path

import pytest

from app.analysis.posture.analyzer import AnalysisMeta, analyze
from app.analysis.posture.config import DEFAULT_CONFIG
from app.analysis.posture.frame_analyzer import compute_frame_metrics
from app.preprocessing.frame_validation import landmark_usability
from tests.posture_fixtures import make_frame, to_frame_arrays

ROOT = Path(__file__).resolve().parents[2]
SERVER_FIXTURE = ROOT / "tests" / "fixtures" / "real_pose_landmarks_full.json"
BROWSER_FIXTURE = ROOT.parents[1] / "docs" / "assets" / "step08" / "sample-frame-full.json"


def load_server() -> tuple[list[list[float | None]], float, float]:
    d = json.loads(SERVER_FIXTURE.read_text(encoding="utf-8"))
    return d["normalized"], float(d["frameWidth"]), float(d["frameHeight"])


def load_browser() -> tuple[list[list[float | None]], float, float]:
    d = json.loads(BROWSER_FIXTURE.read_text(encoding="utf-8"))["frame"]
    return d["normalized"], float(d["frameWidth"]), float(d["frameHeight"])


def frame_metrics(lm: list[list[float | None]], w: float, h: float) -> dict[str, float | None]:
    fa = to_frame_arrays([make_frame(0, 0.0, lm, w, h)])
    out = compute_frame_metrics(fa, landmark_usability(fa, DEFAULT_CONFIG), "FRONT", None, DEFAULT_CONFIG)
    return {s.definition.code: (None if math.isnan(s.values[0]) else float(s.values[0])) for s in out}


def px(lm: list[list[float | None]], i: int, w: float, h: float) -> tuple[float, float]:
    return float(lm[i][0]) * w, -float(lm[i][1]) * h  # type: ignore[arg-type]


def test_real_server_landmarks_metrics_match_hand_calculation() -> None:
    lm, w, h = load_server()
    assert len(lm) == 33 and (w, h) == (1000.0, 667.0)
    m = frame_metrics(lm, w, h)
    ls, rs = px(lm, 11, w, h), px(lm, 12, w, h)
    lh, rh = px(lm, 23, w, h), px(lm, 24, w, h)
    le, re_ = px(lm, 7, w, h), px(lm, 8, w, h)
    exp_shoulder = math.degrees(math.atan2(ls[1] - rs[1], abs(ls[0] - rs[0])))
    exp_hip = math.degrees(math.atan2(lh[1] - rh[1], abs(lh[0] - rh[0])))
    ear_dx = abs(le[0] - re_[0])
    sc = ((ls[0] + rs[0]) / 2, (ls[1] + rs[1]) / 2)
    hc = ((lh[0] + rh[0]) / 2, (lh[1] + rh[1]) / 2)
    exp_trunk = math.degrees(math.atan2(sc[0] - hc[0], sc[1] - hc[1]))
    ref = math.hypot(sc[0] - hc[0], sc[1] - hc[1])
    assert m["SHOULDER_TILT_DEG"] == pytest.approx(exp_shoulder, abs=1e-9)
    assert m["HIP_LINE_TILT_DEG"] == pytest.approx(exp_hip, abs=1e-9)
    # 이 이미지의 인물은 고개를 옆으로 돌리고 있어 두 귀의 수평 거리가 기준(영상 너비의 2% = 20px)보다 짧다
    # → 정면 머리 기울기는 측정 불가(NARROW_BASELINE)가 맞다(0이나 임의 값으로 채우지 않음)
    assert ear_dx < 0.02 * w
    assert m["HEAD_TILT_2D_DEG"] is None
    assert m["FRONT_TRUNK_LEAN_DEG"] == pytest.approx(exp_trunk, abs=1e-9)
    assert m["SHOULDER_HEIGHT_OFFSET_RATIO"] == pytest.approx((ls[1] - rs[1]) / ref, abs=1e-12)
    assert m["TRUNK_LATERAL_OFFSET_RATIO"] == pytest.approx((sc[0] - hc[0]) / ref, abs=1e-12)


def test_normalized_angle_differs_from_aspect_corrected_angle_on_real_data() -> None:
    lm, w, h = load_server()
    # 정규화 좌표로 바로 계산하면(1000×667 종횡비 무시) 다른 값이 나온다 → 픽셀 보정이 필요함을 실제 데이터로 확인
    naive = math.degrees(math.atan2(-(lm[11][1] - lm[12][1]), abs(lm[11][0] - lm[12][0])))  # type: ignore[operator]
    corrected = frame_metrics(lm, w, h)["SHOULDER_TILT_DEG"]
    assert corrected is not None and abs(naive - corrected) > 1e-3


def test_browser_letterboxed_and_server_original_agree_angles_invariant_to_letterbox() -> None:
    """레터박스(균일 확대 + 평행 이동)는 각도·기준 길이 비율을 바꾸지 않는다.

    서로 다른 추론 경로(브라우저 GPU vs Python CPU)·입력 해상도(1280×720 레터박스 vs 1000×667 원본)에서
    같은 사람의 측정값이 가까운지 확인(허용 오차는 추론 차이 범위).
    """
    a = frame_metrics(*load_server())
    b = frame_metrics(*load_browser())
    for code in ("SHOULDER_TILT_DEG", "HIP_LINE_TILT_DEG", "FRONT_TRUNK_LEAN_DEG"):
        assert a[code] is not None and b[code] is not None
        assert abs(a[code] - b[code]) < 3.0, (code, a[code], b[code])  # type: ignore[operator]
    for code in ("SHOULDER_HEIGHT_OFFSET_RATIO", "HIP_HEIGHT_OFFSET_RATIO", "TRUNK_LATERAL_OFFSET_RATIO"):
        assert abs(a[code] - b[code]) < 0.05, (code, a[code], b[code])  # type: ignore[operator]


def test_single_static_image_session_is_not_a_time_series() -> None:
    lm, w, h = load_server()
    fa = to_frame_arrays([make_frame(0, 0.0, lm, w, h)])
    meta = AnalysisMeta(
        "00000000-0000-4000-8000-000000000001",
        "FRONT",
        "UNKNOWN",
        None,
        "1.0",
        "SERVER_MODEL",
        "mediapipe-pose-landmarker",
        "FULL",
        "float16/1",
        "5" * 64,
        "1.0",
        "c" * 64,
    )
    r = analyze(fa, meta, DEFAULT_CONFIG)
    # 프레임 1개 → 세션 대표값을 만들지 않는다(표본 부족). 프레임 값은 시계열에 그대로 남는다
    assert r["quality"]["status"] == "INSUFFICIENT_DATA"
    for m in r["metrics"]:
        assert m["value"] is None and m["quality_status"] == "UNAVAILABLE"
        expected_flag = "NARROW_BASELINE" if m["code"] == "HEAD_TILT_2D_DEG" else "INSUFFICIENT_SAMPLES"
        assert expected_flag in m["quality_flags"], m["code"]
    assert r["frame_series"]["values"]["SHOULDER_TILT_DEG"][0] is not None


def _mediapipe_skip() -> str | None:
    try:
        import mediapipe  # noqa: F401, PLC0415
    except Exception as exc:  # noqa: BLE001
        return f"BLOCKED: mediapipe import 실패({type(exc).__name__})"
    if (
        not (ROOT / "models" / "pose" / "pose_landmarker_full.task").is_file()
        or not (ROOT / "tests" / "fixtures" / "pose" / "pose.jpg").is_file()
    ):
        return "모델·테스트 이미지 없음 — yarn setup:pose-models"
    return None


@pytest.mark.skipif(_mediapipe_skip() is not None, reason=_mediapipe_skip() or "")
def test_live_mediapipe_inference_to_posture_metrics() -> None:
    """실제 모델을 지금 실행해 좌표를 얻고 자세 측정까지 연결(모델 로딩 → 추론 → 좌표 → 기하 측정)."""
    from app.core.config import Settings  # noqa: PLC0415
    from app.engines.pose_estimation import PoseEstimationEngine  # noqa: PLC0415

    eng = PoseEstimationEngine(Settings(APP_ENV="test", AI_POSE_ENGINE_ENABLED="true", AI_POSE_MODEL_VARIANT="FULL"))
    try:
        pose = eng.run(None, (ROOT / "tests" / "fixtures" / "pose" / "pose.jpg").read_bytes()).pose
    finally:
        eng.close()
    assert pose is not None and pose["detected_pose_count"] == 1
    live = frame_metrics(pose["normalized"], pose["frame_width"], pose["frame_height"])
    saved = frame_metrics(*load_server())
    # 같은 모델·같은 입력(CPU) → 저장된 Fixture와 같은 측정값(결정적 추론 확인, 부동소수 허용 오차)
    for code, v in live.items():
        assert v == pytest.approx(saved[code], abs=1e-4), code
