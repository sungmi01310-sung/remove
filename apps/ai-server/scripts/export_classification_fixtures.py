"""STEP 11 운동 분류 계약 Fixture 생성 — 실제 학습한 모델(레지스트리)로 엔진을 실행한 결과(PyTorch 필요, CI 학습 잡에서 실행).

  python scripts/export_classification_fixtures.py --model-id exercise-classifier-syn-v0.1.0

출력(packages/shared-types/contracts/fixtures):
- valid/exercise-classification-input.json, valid/exercise-classification-output.json
  입력 좌표는 Synthetic 생성기(실제 사람 아님), 결과는 Synthetic으로만 학습한 EXPERIMENTAL 모델의 실제 출력(reason에 명시).
  실행 시간 필드는 고정값으로 바꾼다(재현성 비교 제외 필드).
- invalid/exercise-classification-*.json: 계약이 거부해야 하는 변형(점수 범위 밖·진단 필드·출처 변경·체크섬 형식)
"""

from __future__ import annotations

import argparse
import copy
import gzip
import hashlib
import json
import sys
import uuid
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[3]
FIX = ROOT / "packages" / "shared-types" / "contracts" / "fixtures"
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.core.config import Settings  # noqa: E402
from app.engines.exercise_classification import ClassificationJob, ExerciseClassificationEngine  # noqa: E402
from app.schemas.exercise_classification import ExerciseClassificationInput, ExerciseClassificationOutput  # noqa: E402
from training.exercise_classification.data import synthetic  # noqa: E402
from training.exercise_classification.data.manifest import finish_recording  # noqa: E402

SESSION = "01940000-0000-7000-8000-0000000000ee"
ORG = "01940000-0000-7000-8000-000000000001"
POSE = {
    "name": "mediapipe-pose-landmarker",
    "variant": "FULL",
    "version": "float16/1",
    "checksum": "5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1",
    "sdkVersion": "1.5.0",
}


def _w(path: Path, obj: object) -> None:
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--model-id", required=True)
    a = ap.parse_args()
    settings = Settings(
        AI_EXERCISE_CLASSIFICATION_MODEL_ID=a.model_id,
        AI_EXERCISE_CLASSIFICATION_ALLOW_EXPERIMENTAL=True,
        APP_ENV="test",
    )  # type: ignore[call-arg]
    eng = ExerciseClassificationEngine(settings)
    ok, reason = eng.health_check()
    if not ok:
        print(f"model unavailable: {reason}")
        return 1
    pkg = eng.package()
    assert pkg is not None  # noqa: S101
    rng = np.random.default_rng(20270111)
    prof = synthetic.make_profile("FIXTURE", rng)
    raw = synthetic.generate_recording(
        rng, prof, "LATERAL_ARM_RAISE", "LATERAL_RAISE", "FIXTURE-R1", view="FRONT", duration_s=12.0
    )
    rec = finish_recording(
        raw,
        "FIXTURE",
        "SYNTHETIC",
        "FIXTURE",
        ("SYNTHETIC_GENERATOR", synthetic.GENERATOR_VERSION),
        None,
        "SYNTHETIC_GENERATED",
        0,
    )
    chunks, refs = [], []
    frames = rec["frames"]
    for k in range(0, len(frames), 30):
        seq = k // 30 + 1
        b = {
            "schemaVersion": "1.0",
            "batchId": str(uuid.UUID(int=seq)),
            "sequenceNumber": seq,
            "segmentIndex": 0,
            "frameCount": len(frames[k : k + 30]),
            "frames": frames[k : k + 30],
        }
        gz = gzip.compress(json.dumps(b).encode(), mtime=0)
        digest = hashlib.sha256(gz).hexdigest()
        chunks.append((seq, gz))
        refs.append(
            {
                "bucket": "remove-private",
                "key": f"organizations/{ORG}/motion-sessions/{SESSION}/chunks/{seq:06d}-{uuid.UUID(int=seq)}-{digest[:12]}.json.gz",
                "sizeBytes": len(gz),
                "sha256": digest,
                "sequenceNumber": seq,
            }
        )
    inp = {
        "motionSessionId": SESSION,
        "captureView": "FRONT",
        "landmarkSource": "CLIENT_MODEL",
        "coordinateSchemaVersion": "1.0",
        "poseModel": POSE,
        "chunks": refs,
        "modelId": pkg.model_id,
        "modelPackageChecksum": pkg.package_checksum,
    }
    parsed = ExerciseClassificationInput.model_validate(inp)
    out = eng.run(ClassificationJob(parsed, chunks), None).exercise_classification
    assert out is not None  # noqa: S101
    out = {
        **out,
        "inferenceTimeMs": 1.0,
        "timingsMs": {"preprocessing": 1.0, "forward": 1.0, "postprocessing": 1.0, "modelLoad": 1.0, "warmup": 1.0},
    }
    payload = ExerciseClassificationOutput.model_validate(out).model_dump(mode="json")
    reason_txt = "Synthetic 좌표(팔 옆으로 들기 형태)를 Synthetic으로만 학습한 EXPERIMENTAL 모델로 실제 추론한 결과 — 실제 환자·사람 데이터 아님"
    _w(
        FIX / "valid" / "exercise-classification-input.json",
        {
            "model": "ExerciseClassificationInput",
            "reason": "Synthetic 좌표 chunk 참조 + 고정한 모델 ID·패키지 체크섬",
            "payload": inp,
        },
    )
    _w(
        FIX / "valid" / "exercise-classification-output.json",
        {"model": "ExerciseClassificationOutput", "reason": reason_txt, "payload": payload},
    )
    inv = [
        (
            "exercise-classification-output-score-over-one",
            "점수는 0~1(Softmax) 범위",
            lambda p: p.update(predictedScore=1.5),
        ),
        (
            "exercise-classification-output-diagnosis-field",
            "진단 필드 없음(extra 금지)",
            lambda p: p.update(diagnosis="NORMAL"),
        ),
        (
            "exercise-classification-output-server-model-source",
            "분류 출처는 SERVER_TRAINED_MODEL만",
            lambda p: p.update(classificationSource="SERVER_MODEL"),
        ),
        (
            "exercise-classification-output-unknown-class",
            "학습 클래스 외 예측 금지",
            lambda p: p.update(predictedExerciseType="SQUAT"),
        ),
        (
            "exercise-classification-output-treatment-action",
            "다음 행동은 화면 작업 안내만",
            lambda p: p.update(recommendedNextAction="INCREASE_EXERCISE_INTENSITY"),
        ),
    ]
    for name, why, fn in inv:
        p = copy.deepcopy(payload)
        fn(p)
        _w(
            FIX / "invalid" / f"{name}.json",
            {"model": "ExerciseClassificationOutput", "reason": why, "schemaDetectable": True, "payload": p},
        )
    bad_in = copy.deepcopy(inp)
    bad_in["modelPackageChecksum"] = "abc"
    _w(
        FIX / "invalid" / "exercise-classification-input-bad-checksum.json",
        {
            "model": "ExerciseClassificationInput",
            "reason": "모델 패키지 체크섬은 SHA-256",
            "schemaDetectable": True,
            "payload": bad_in,
        },
    )
    print(
        f"status={payload['classificationStatus']} predicted={payload['predictedExerciseType']} score={payload['predictedScore']}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
