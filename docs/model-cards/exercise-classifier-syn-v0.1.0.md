# Model Card — exercise-classifier-syn-v0.1.0

> **SYNTHETIC TRAINING ONLY**
> **NOT VALIDATED FOR REAL HUMAN MOTION CLASSIFICATION**

| 항목 | 내용 |
|---|---|
| Model Name | remove-exercise-classifier |
| Model Version | 0.1.0 (`exercise-classifier-syn-v0.1.0`) |
| Architecture | 1D CNN — Conv1d(78→64,k5)·ReLU·Conv1d(64→128,k5)·ReLU·Masked temporal mean pooling·Dropout 0.2·Linear(128→5). 66,757 parameters |
| Framework | PyTorch 2.16.0 (CPU), state_dict(weights_only 로드) |
| Approval Status | **EXPERIMENTAL** — 개발·테스트 환경에서 명시적으로 허용할 때만 로드. DEMO_APPROVED·ACTIVE 승격 불가(Synthetic 전용) |
| Artifact Checksum | weights.pt SHA-256 `3182ac2b92744134d983d3c25003b6abb9c96c2ecf855b0a2240d7f805504a7d` · package(checksums.json) `1e3ca37e27d617e4fade48cd0a5a12fd5598dc7be77fa7c8831b5f2ae3f349e7` |

## Intended Use

RE:MOVE 포트폴리오의 기술 시연 — 브라우저 MediaPipe 좌표(2D) 4초 Window로 사전 정의 5개 클래스(팔꿈치 굽힘·폄 / 무릎 굽힘·폄 / 팔 옆으로 들기 / 정지 / 기타)를 **제안**하고, 치료사가 확인한 뒤 STEP 10 동작 분석으로 이어지는 흐름을 보여 준다.

## Out-of-Scope Use

질병·장애·관절 질환 진단, 치료법 추천, 자동 처방·계획 변경, 운동 가능 여부·통증 원인·정상/비정상 판정, 실제 환자에 대한 운동 종류 자동 확정. 점수를 의료적 확신도·운동 정확도로 해석하는 것. 임상 사용.

## Training Data

| 항목 | 값 |
|---|---|
| Source | SYNTHETIC(관절 연결 3D 골격 생성기 v1.0.0, seed 20270110) — 실제 사람·MediaPipe 데이터 아님 |
| Dataset Version | syn-v0.1.0 (contentChecksum은 Manifest 참조) |
| Participants(합성 프로필) | 40 (Train 28 · Validation 6 · Test 6, 참여자 단위 분리) |
| Recordings | 400 학습 클래스 + 40 미지원 동작(평가 전용) |
| Windows | Train 1,693(증강 포함) · Validation 193 · Test 181 · Unknown 26 |
| Feature | featureVersion 1.0.0, FULL 78차원(몸 중심·몸통 길이 정규화 좌표 24, 관절 각도 6, 좌표·각 속도 30, 유효 Mask 18), 10 FPS·40 시점 |

## Evaluation(Synthetic Test — 실제 성능 아님)

| 지표 | 값 |
|---|---|
| Window Accuracy / Macro F1 | 0.823 / 0.829 |
| Recording Accuracy / Macro F1 | 0.867 / 0.867 (n=60) |
| 참여자별 Accuracy | 0.548 ~ 1.000 |
| 정면 / 측면 Accuracy | 0.949 / 0.727~0.729 |
| Random Forest Baseline Test Macro F1 | **0.918(이 모델보다 높음)** |
| Temperature / ECE | 1.024 / 0.086 → 0.084 |
| 미지원 동작 오수용률 | 42.3% (26 Window) |

방법: 참여자 단위 Split, Validation 기반 모델 선택·Early Stopping·보정·판정 기준, Test 1회 평가. 상세는 [80](../80-model-evaluation-and-experiments.md).

## Known Limitations

- Synthetic 동작은 실제 사람의 움직임 다양성·옷·조명·MediaPipe 오차를 반영하지 못한다
- 측면 촬영에서 성능이 크게 떨어진다. 앉은 자세 정지와 무릎 운동, 앉은 팔꿈치 운동과 무릎 운동을 혼동한다
- 높은 점수의 오분류가 있다(정면 팔 옆으로 들기 → 기타 0.874)
- 학습하지 않은 동작도 높은 점수를 받는다 — Softmax Threshold로 미지원 동작을 걸러내지 못한다
- 4초 Window 분류이며 운동 구간 분할 모델이 아니다

## Unsupported Motion Handling

UNCERTAIN(점수·차이 부족)·UNKNOWN(최고 점수 < 0.40)·MIXED_MOTION으로 확정하지 않고 수동 선택·검토를 안내한다. 기준은 Validation에서 정했으며 임상 기준이 아니다.

## Capture Protocol

카메라 고정, 한 사람, 전신(엉덩이·어깨 포함)이 보이게, 정면 또는 측면(촬영 방향은 사용자 선택 — 모델이 검증하지 않음), 4초 이상 기록.

## Bias and Generalization

합성 프로필의 키·비율 범위만 반영한다. 연령·체형·보조기구·장애·문화권 동작 차이를 반영하지 않았다. 6명 Test로는 통계적 일반화를 주장할 수 없다.

## Privacy

학습·평가에 실제 사람 데이터가 없다. 서빙 시 원본 영상은 받지 않고, 좌표는 서버 저장소의 검증된 chunk만 읽는다. 분류 결과를 학습 데이터로 자동 편입하지 않는다.

## Environment

학습: GitHub Actions ubuntu-latest(Azure), Python 3.11.18, PyTorch 2.16.0+cpu, scikit-learn 1.9.1, NumPy 2.4.6, CPU, seed 42(재학습 시 가중치 동일 — 서로 다른 CI 실행 2회 확인). 추론: FastAPI + PyTorch CPU(선택 의존성), threads 2.
