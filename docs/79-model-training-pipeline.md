# 79. 모델 학습 파이프라인

## 설정(코드에 하드코딩하지 않음)

`apps/ai-server/training/exercise_classification/configs/experiments.yaml`(전체), `smoke.yaml`(CI Smoke). 실행마다 설정 파일 사본과 `configHash`(canonical JSON SHA-256)를 기록한다.

| 항목 | 값(초기 후보) |
|---|---|
| seed | 42 (데이터 생성 20270110, Split 20270111, Augmentation 7) |
| batch | 32 |
| optimizer | AdamW, lr 0.001, weight decay 0.0001 |
| scheduler | ReduceLROnPlateau(mode=max, Validation Macro F1, factor 0.5, patience 3) |
| loss | CrossEntropyLoss(Raw Logits, **Train 분포 역빈도 클래스 가중치**) |
| early stopping | Validation Macro F1, patience 7, Best/Last Checkpoint 분리, 최종 평가는 Best |
| gradient clipping | max norm 1.0 |
| max epochs | 40 (Smoke 4) |
| device | cpu(설정 `auto`면 CUDA가 있을 때만) |

## Training Loop(`train/trainer.py`)

Epoch마다 `model.train()` → (zero_grad → forward → loss → 유한성 검사(NaN·Inf면 `TrainingFailed`) → backward → clip → step) → `model.eval()` + `inference_mode` Validation → Scheduler → Early Stopping → Checkpoint. Loss는 처리한 샘플 수로 가중 평균. Epoch 기록(trainLoss, validationLoss, train/validation Accuracy·Macro F1, learningRate, elapsedTimeSeconds)을 `training-history.csv`·`.jsonl`로 저장한다.
Test 데이터는 이 모듈에 전달되지 않는다(모델 선택·Early Stopping·Scheduler·Temperature·판정 기준 모두 Validation).

## Dataset / DataLoader

`ExerciseSequenceDataset` → `{features [T,F], validity_mask [T], sequence_length, label, sample_id}`. Train만 shuffle, `torch.Generator` seed·worker seed 고정, `num_workers=0`(Windows 호환), 비유한 값 거부. 고정 길이 Window라 Padding은 없고, 가변 길이는 `sequence_length`로 처리한다.

## 재현성

Python·NumPy·PyTorch·CUDA seed, DataLoader worker seed, `torch.use_deterministic_algorithms(True, warn_only=True)`, cudnn.benchmark=False. 실행 기록: 데이터셋 버전·Manifest 해시·Split 해시·Feature 버전·설정 해시·Git commit·Python/PyTorch/NumPy/scikit-learn 버전·플랫폼·장치·시각(`environment.json`).
같은 설정으로 선택 모델을 한 번 더 학습해 비교한다 — CI(Linux CPU) 2회 실행에서 **가중치 완전 동일, Validation Logit 최대 차 0**(`evaluation-selected.json.reproducibility`). CPU·GPU·OS·PyTorch 버전이 다르면 결과가 완전히 같지 않을 수 있다.

## Experiment Tracking(JSON/CSV)

`experiments/<UTC시각>-<configHash8>/`(덮어쓰지 않음): experiments-config.yaml, environment.json, dataset-manifest.json(요약), split-manifest.json, leakage-report.json, 실험별 폴더(config.yaml, training-history.csv/jsonl, validation-metrics.json, test-metrics.json, result.json, learning-curves.png, best.pt·last.pt·model.pt), summary.json, evaluation-selected.json, 그래프(PNG). TensorBoard·MLflow는 사용하지 않았다(실행하지 않은 도구를 기능으로 보고하지 않음).

## CLI(apps/ai-server에서 실행)

```bash
python -m pip install -r requirements.txt -r requirements-dev.txt -r requirements-train.txt   # CPU PyTorch·scikit-learn
python -m training.exercise_classification.cli dataset:generate-synthetic --version syn-v0.1.0 --seed 20270110 --participants 40 --recordings-per-class 2
python -m training.exercise_classification.cli dataset:validate --version syn-v0.1.0
python -m training.exercise_classification.cli dataset:split --version syn-v0.1.0 --seed 20270111
python -m training.exercise_classification.cli model:run-experiments --config training/exercise_classification/configs/experiments.yaml
python -m training.exercise_classification.cli model:verify --model-id exercise-classifier-syn-v0.1.0
python -m training.exercise_classification.cli model:benchmark --model-id exercise-classifier-syn-v0.1.0 --repeats 50 --warmup 5
python -m training.exercise_classification.cli model:promote --model-id <id> --to DEMO_APPROVED     # 정책 검사(Synthetic 전용 거부)
# 실제 데이터
python -m training.exercise_classification.cli dataset:import-video --video a.mp4 --participant DEV-P001 --recording DEV-R0001 --label ELBOW_FLEXION_EXTENSION --side LEFT --view LEFT_SIDE --source CONSENTED_DEMO --consent TRAIN-CONSENT-001 --active-start 1500 --active-end 12000
python -m training.exercise_classification.cli dataset:import-landmarks --file DEV-R0002.landmarks.json
python -m training.exercise_classification.cli dataset:assemble --version real-v0.1.0 --inputs datasets/local/imports
```

각 명령은 JSON으로 상태·소요 시간·결과(데이터셋 버전·처리 수·출력 위치) 또는 실패 사유를 출력한다. 전체 학습은 GitHub Actions `ML Training` 워크플로(수동·작업 브랜치 `[train]`)로 실행하고, CI는 작은 Smoke(4 epoch)만 실행한다.

## Smoke Test(CI `ai-server` 잡)

`tests/ml/test_ml_torch.py`: 작은 Synthetic 데이터셋으로 실제 학습 → 가중치 변경 확인 → Checkpoint 저장·복원 → 패키지 생성 → 실제 가중치 추론 → FastAPI 계약 응답. CLI Smoke(생성·검증·분할·실험·`model:verify`)도 실행한다. **Smoke 성공은 파이프라인 동작 확인이며 분류 성능 검증이 아니다.**
