"""STEP 10 실제 MediaPipe 좌표(정지 이미지 1장)로 운동 분석 엔진 실행.

입력: tests/fixtures/real_pose_landmarks_full.json — MediaPipe 공식 테스트 이미지 pose.jpg(Apache-2.0)를
Python MediaPipe(FULL)로 추론한 실제 좌표. **정지 이미지 1장**을 여러 프레임에 반복한 것이므로
움직임이 아니며 반복 인식 검증이 아니다.
검증 범위: ① 실제 추정 좌표에서 계산한 각도 = 같은 식으로 직접 계산한 값 ② 움직임이 없으면 반복 0회(판정 불가가 아님)
③ 정지 이미지를 움직임처럼 꾸미지 않는다. 실제 동작 영상(라이선스·동의 확보) 검증은 미수행(UNVERIFIED, docs/71).
"""

from __future__ import annotations

import json
import math
from pathlib import Path

import pytest

from app.analysis.exercise.engine import analyze_exercise_motion
from app.schemas.exercise_motion import ExerciseMotionAnalysisInput, ExerciseMotionAnalysisOutput
from tests.exercise_fixtures import exercise_input, fake_refs
from tests.posture_fixtures import make_frame, to_frame_arrays

REAL = json.loads(
    (Path(__file__).resolve().parents[1] / "fixtures" / "real_pose_landmarks_full.json").read_text(encoding="utf-8")
)


def _interior(a: int, b: int, c: int) -> float:
    w, h = REAL["frameWidth"], REAL["frameHeight"]
    p = {i: (REAL["normalized"][i][0] * w, -REAL["normalized"][i][1] * h) for i in (a, b, c)}
    ux, uy = p[a][0] - p[b][0], p[a][1] - p[b][1]
    vx, vy = p[c][0] - p[b][0], p[c][1] - p[b][1]
    return math.degrees(math.atan2(abs(ux * vy - uy * vx), ux * vx + uy * vy))


@pytest.mark.parametrize(("side", "joints"), [("LEFT", (23, 11, 13)), ("RIGHT", (24, 12, 14))])
def test_real_static_landmarks_lateral_raise(side: str, joints: tuple[int, int, int]) -> None:
    frames = [make_frame(i, i * 100.0, REAL["normalized"], REAL["frameWidth"], REAL["frameHeight"]) for i in range(80)]
    inp = ExerciseMotionAnalysisInput.model_validate(
        exercise_input("LATERAL_ARM_RAISE", side, fake_refs(1), view="FRONT")
    )
    out = analyze_exercise_motion(to_frame_arrays(frames), inp, input_artifact_hash="0" * 64)
    ExerciseMotionAnalysisOutput.model_validate(out)
    expected = _interior(*joints)
    raw = out["movementRangeSummary"]["raw"]
    assert raw["minimumAngle"] == pytest.approx(expected, abs=1e-6)
    assert raw["maximumAngle"] == pytest.approx(expected, abs=1e-6)
    assert out["repetitionSummary"]["countStatus"] == "DETERMINED"
    assert out["repetitionSummary"]["repetitionCount"] == 0
    assert out["repetitions"] == []
    assert "NOT_CLINICAL_SHOULDER_ABDUCTION_ANGLE" in out["limitations"]
