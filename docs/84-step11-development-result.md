# RE:MOVE STEP 11 개발 결과

> **SYNTHETIC TRAINING ONLY / NOT VALIDATED FOR REAL HUMAN MOTION CLASSIFICATION**
> 이 문서의 모든 모델 성능 수치는 Synthetic 데이터셋(syn-v0.1.0)에서 측정한 값이다. 실제 사람 운동 분류 성능은 평가하지 않았다(미검증).
> 출처: GitHub Actions `ML Training` 실행 52660128001·52663944956(두 실행 수치·가중치 동일), `docs/assets/step11/`.

## 1. 실제 구현 완료 기능

- 운동 종류 분류(AI 운동 인식): 저장된 STEP 08 좌표 기록을 자체 학습한 PyTorch 시계열 모델로 분류해 5개 클래스(팔꿈치 굽힘·폄, 무릎 굽힘·폄, 팔 옆으로 들기, 정지·준비, 기타 움직임)와 미지원(UNKNOWN)·불확실·혼합 동작을 판정
- 데이터 파이프라인: Synthetic 생성기, 로컬 영상 Import(실제 MediaPipe), 브라우저 개발용 수집 도구 Import, 버전·체크섬 Manifest, 참여자 단위 Split, Leakage 자동 검사, Feature·Sequence 생성, Train 전용 Augmentation, PyTorch Dataset/DataLoader
- 모델: Dummy·Random Forest Baseline, LSTM(Feature 조합 4종), 1D CNN — 실제 학습·평가(CI Linux CPU)
- 평가: Accuracy/Precision/Recall/F1, 혼동 행렬, Learning Curve, Overfitting 분석, Temperature Scaling, 판정 기준 선택(Validation), 미지원 동작 평가, Window·Recording·참여자·촬영 방향 단위 평가, 재현성 검사
- 실험 기록(JSON/CSV), 모델 패키지(체크섬)·Registry·승격 정책(Synthetic 전용 모델 ACTIVE 금지)
- 서빙: FastAPI `EXERCISE_CLASSIFICATION` 엔진(`weights_only=True`, strict 로드, 모델 고정, 사용 불가 시 MODEL_UNAVAILABLE)
- NestJS: 분류 작업(BullMQ), Worker 실행·검증·저장, 치료사 확인·정정, 검토·공개, 모델 정보 API, STEP 10 동작 분석 연동, Prisma Migration
- 프론트엔드: AI 운동 인식 화면(치료사·환자), 분류 결과·확인·검토·공개, 관리자 모델 버전 관리(실험 비교·클래스별 성능·혼동 행렬·Learning Curve), 개발용 데이터 수집 도구
- STEP 10 버그 수정: Worker에 StorageService가 주입되지 않아 운동 분석 시계열 저장이 실제 인프라에서 항상 실패하던 문제(회귀 테스트 추가)

## 2. Dataset 구성 및 데이터 출처

| 출처 | 사용 |
|---|---|
| CONSENTED_DEMO(학습 별도 동의 개발 참여자) | 없음 |
| LICENSED_PUBLIC_DATASET | 없음 |
| SYNTHETIC(3D 골격 생성기) | **syn-v0.1.0** — 학습·평가 전부 |

실제 환자 진료 데이터는 쓰지 않는다. STEP 08 좌표 저장 동의는 학습 동의가 아니다. 공개 영상을 수집하지 않았다. 상세: [76](76-training-dataset-design.md).

## 3. 실제 참여자 및 Recording 수

**실제 사람 참여자 0명 · 실제 Recording 0개.** 실제 사람 데이터 학습·평가는 수행하지 않았다.

## 4. Synthetic Dataset 구현 결과

관절 연결 3D 골격을 회전해 카메라로 투영(상수 배열 아님). 참여자 프로필 40명(키·비율·속도·진폭), 반복 주기 ±15%, 촬영 방향을 클래스와 무관하게 순환, 픽셀 잡음, 측면 가림, 15/24/30 FPS 지터, 프레임 누락·미검출 구간. 미지원 동작(팔 돌리기·점핑잭·고관절 외전·손 흔들기)은 학습 제외, Test 참여자에서만 평가.

| | Train | Validation | Test |
|---|---|---|---|
| 참여자 | 28 | 6 | 6 |
| Recording | 280 | 60 | 60 |
| Window(4초, 품질 통과) | 1,693(원본+증강) | 193 | 181 |
| 미지원 동작 Window | — | — | 26 |

## 5. 실제 MediaPipe 데이터 추출

`dataset:import-video`가 OpenCV로 영상을 디코딩하고 STEP 08과 같은 Pose Landmarker(FULL, SHA-256 확인) VIDEO 모드로 프레임별 실제 타임스탬프와 함께 좌표를 추출한다. 미검출 프레임은 `normalized=null`로 남긴다. `tests/ml/test_ml_video_import.py`가 MediaPipe 공식 테스트 이미지로 만든 영상에서 **실제 추론**을 실행해 통과(로컬). 실제 사람 운동 영상으로 데이터셋을 만들지는 않았다.

## 6. Feature Engineering

엉덩이 중심 이동·몸통 길이 배율 정규화 좌표(12관절 × 2 = 24), STEP 10과 같은 공식의 관절 각도 6개, 좌표·각도 속도, 관절·각도 Mask(가시성 0.5 미만·짧은 벡터는 무효). Feature 조합: COORDS 24 · ANGLES 6 · COORDS_ANGLES 30 · FULL 78. 측면 촬영에서 한쪽만 보이면 보이는 쪽을 중심으로 쓴다. 라벨·ID·지정 운동은 Feature가 아니다(테스트). 상세: [77](77-feature-engineering.md).

## 7. Data Preprocessing

10 FPS 격자로 재표본화(보간 최대 250 ms, 프레임 간격 500 ms 초과 시 구간 분리), Window 40프레임(4초)·Stride 20, 관측 비율·기준 관절 유효 비율 0.7 미만 Window 거부(사유 기록), 동작 경계에 걸친 Transition Window 제외. Normalizer는 **Train만으로 fit**하고 Mask Feature는 평균 0·표준편차 1로 고정한다. 해시로 Feature Schema·Normalizer 일치를 검사한다.

## 8. Dataset Split 및 Data Leakage 검증

참여자 단위 Split(seed 20270111, 70/15/15). 자동 검사 12항목(참여자·Recording·Parent Sample·체크섬 교집합, Unknown 샘플 위치, Split Manifest 해시 등) — **모두 0건**(`docs/assets/step11/experiments/leakage-report.json`). 가까운 중복 후보 0건. 충돌이 있으면 학습을 중단한다.

## 9. Data Augmentation

Train 전용(Validation·Test 적용 시 거부): 좌표 잡음·시간 배율·평행 이동·배율·프레임 누락·시작 잘라내기·좌우 반전(Landmark·bodySide·captureView 교환)·회전. 좌표에서 변형한 뒤 각도·속도를 다시 계산한다. 증강 파생은 원본 그룹 키를 유지한다.

## 10. Random Forest Baseline

Window 요약 통계 102개(각도 범위·각속도·관절 변위 등), scikit-learn 1.9.1. Validation Macro F1 0.948 · **Test Macro F1 0.918 · Accuracy 0.917** — 모든 PyTorch 모델보다 높았다. 서빙 엔진은 PyTorch 모델만 지원하므로 RF는 서빙하지 않는다(결과는 그대로 보고).

## 11. PyTorch LSTM Architecture

입력 투영(Linear → 64) → LSTM 64 × 2층(dropout) → `pack_padded_sequence`로 실제 길이만 처리 → 마지막 층 `h_n` → 분류 Head(5). 파라미터 71,493~76,101(Feature 조합별). 상세: [78](78-pytorch-lstm-model.md).

## 12. PyTorch 1D CNN Architecture

Conv1d 64 → 128(kernel 5, BatchNorm·ReLU·Dropout) → 유효 시점만 평균하는 Masked Mean Pooling → 분류 Head(5). 파라미터 66,757. **서빙 모델로 선택**(Validation 기준 최고 PyTorch 모델).

## 13. Training Configuration

batch 32, AdamW(lr 0.001, weight decay 0.0001), ReduceLROnPlateau(Validation Macro F1, factor 0.5, patience 3), CrossEntropyLoss(Train 역빈도 클래스 가중치), Early Stopping(patience 7), gradient clipping 1.0, 최대 40 epoch, CPU, seed 42. 설정은 `configs/experiments.yaml`, 실행마다 configHash 기록. 상세: [79](79-model-training-pipeline.md).

## 14. 실제 모델 학습 결과

GitHub Actions `ML Training`(Linux x86_64, Python 3.11.18, PyTorch 2.16.0+cpu)에서 실제 학습. 로컬 Windows는 Smart App Control이 PyTorch DLL을 차단해 학습하지 않았다(우회하지 않음). 선택 모델 EXP06 1D CNN: Best epoch 5 / 종료 12, 학습 5.5초, 가중치 SHA-256 `3182ac2b…`, 패키지 체크섬 `1e3ca37e27d617e4…`, 상태 **EXPERIMENTAL**.

## 15. Epoch별 Loss 및 Learning Curve

실험별 `training-history.csv/jsonl`(trainLoss·validationLoss·Accuracy·Macro F1·learningRate·시간) 저장. 선택 모델 그래프: ![learning](assets/step11/experiments/learning-curves-selected.png) — 관리자 화면에도 같은 기록으로 표시한다.

## 16. 모델별 성능 비교

| 실험 | 모델 | Feature | Val Macro F1 | Test Macro F1 | Test Acc |
|---|---|---|---|---|---|
| EXP01 | Dummy | 요약 통계 | 0.085 | 0.087 | 0.276 |
| EXP02 | Random Forest | 요약 통계 102 | 0.948 | **0.918** | 0.917 |
| EXP03 | LSTM | COORDS | 0.768 | 0.711 | 0.696 |
| EXP03b | LSTM | ANGLES | 0.842 | 0.770 | 0.768 |
| EXP04 | LSTM | COORDS_ANGLES | 0.873 | 0.661 | 0.652 |
| EXP05 | LSTM | FULL | 0.906 | 0.800 | 0.796 |
| EXP06 | 1D CNN(선택) | FULL | 0.913 | 0.829 | 0.823 |

![compare](assets/step11/experiments/model-comparison-test-macro-f1.png)

## 17. Accuracy / Precision / Recall / F1

선택 모델 Test(Window, n=181): Accuracy 0.823 · Macro F1 0.829 · Weighted F1 0.825.

| 클래스 | Precision | Recall | F1 | Support |
|---|---|---|---|---|
| 팔꿈치 굽힘·폄 | 0.844 | 0.794 | 0.818 | 34 |
| 무릎 굽힘·폄 | 0.703 | 0.867 | 0.776 | 30 |
| 팔 옆으로 들기 | 0.871 | 0.900 | 0.885 | 30 |
| 정지·준비 | 0.765 | 0.780 | 0.772 | 50 |
| 기타 움직임 | 1.000 | 0.811 | 0.896 | 37 |

## 18. Confusion Matrix

```
행=실제 / 열=예측   팔꿈치 무릎 옆들기 정지 기타
팔꿈치               27    4     0     3    0
무릎                  0   26     0     4    0
옆들기                1    0    27     2    0
정지                  0    7     4    39    0
기타                  4    0     0     3   30
```

![cm](assets/step11/experiments/confusion-matrix-test-normalized.png) — 정지→무릎(앉은 자세 휴식 구간), 팔꿈치→무릎, 기타→팔꿈치(앞으로 뻗기) 혼동. 계약 Fixture의 정면 팔 옆으로 들기 Synthetic 녹화는 OTHER_MOTION(점수 0.874)으로 오분류됐다(그대로 보존).

## 19. 실제 사람 데이터 평가 결과

**미수행(UNVERIFIED).** 학습 동의를 받은 실제 참여자 데이터·라이선스를 확인한 공개 데이터셋이 없다. 관리자 화면의 「실제 사람 데이터 평가」 탭은 「미평가」로 표시한다.

## 20. Unknown Motion 처리 결과

판정 기준(Validation에서 선택): top-1 ≥ 0.40 그리고 1·2위 차이 ≥ 0.30, 미달이면 UNCERTAIN/UNKNOWN. Test: Coverage 0.878, 수용 예측 정확도 0.862(목표 0.95 미달), 알려진 동작 거부 0.122.
학습 제외 동작 26 Window: 운동·정지로 **오수용 42.3%**, 기타로 수용 34.6%, 거부 23.1%. **Softmax 기준만으로는 미지원 동작을 걸러내지 못한다.** UNKNOWN과 OTHER_MOTION은 분리되어 있다.

## 21. Overfitting 분석

최대 (Train − Val) Macro F1 차이: LSTM COORDS 0.215, LSTM FULL 0.206, 1D CNN 0.099. Validation → Test 하락도 크다(EXP04 0.873 → 0.661). 참여자별 Accuracy 0.548~1.000, 측면 촬영 0.727/0.729 vs 정면 0.949. Synthetic 성능만으로 일반화를 주장하지 않는다. 상세: [80](80-model-evaluation-and-experiments.md).

## 22. Experiment Tracking

실행 폴더(덮어쓰지 않음)에 설정 사본·configHash·environment.json(Git commit·라이브러리 버전·플랫폼)·Manifest·Split·Leakage 보고서·실험별 history/metrics/checkpoint·summary.json·그래프 저장. 대표 결과를 `docs/assets/step11/experiments/`에 커밋. TensorBoard·MLflow는 사용하지 않았다.

## 23. Model Checkpoint 및 Registry

패키지 `apps/ai-server/models/exercise_classification/exercise-classifier-syn-v0.1.0/`: weights.pt(state_dict), model-config, class-mapping, feature-schema, normalizer, decision-thresholds, evaluation-summary, manifest(파일별 SHA-256). `registry.json`의 상태 EXPERIMENTAL. `model:promote` 정책은 Synthetic 전용 모델의 DEMO_APPROVED·ACTIVE 승격을 거부한다(테스트). Model Card: [model-cards/exercise-classifier-syn-v0.1.0.md](model-cards/exercise-classifier-syn-v0.1.0.md).

## 24. FastAPI Inference Engine

`EXERCISE_CLASSIFICATION`(AI_MODEL) 엔진: 패키지 검증 → `torch.load(weights_only=True)` → `load_state_dict(strict=True)` → Warm-up. 요청의 model_id·패키지 체크섬이 다르면 MODEL_VERSION_MISMATCH, 모델이 없거나 EXPERIMENTAL 비허용·torch 미설치면 MODEL_UNAVAILABLE(무작위 가중치 대체 없음). EXPERIMENTAL은 설정이 켜지고 production이 아닐 때만 허용(CI 테스트 전용). `GET /internal/v1/models/exercise-classification`. 상세: [81](81-model-registry-and-serving.md).

## 25. NestJS 및 BullMQ 연동

작업 생성 시 AI 서버에서 서빙 모델을 조회해 model_id·체크섬을 작업에 **고정**, 사용 불가면 422. 같은 기록·같은 모델 재요청은 같은 작업, 진행 중 작업이 있으면 409. Worker는 동의·세션 상태를 다시 확인 → 저장소에서 좌표 읽기 → FastAPI 호출 → 응답 계약 검증(금지 키) → 저장. 확인 결과로 STEP 10 MOTION_ANALYSIS를 요청한다.

## 26. 데이터베이스 변경 사항

Migration `20270102010000_step11_enum_values`(AIJobType EXERCISE_CLASSIFICATION, AuditAction 4종), `20270102010100_step11_exercise_classification`: analysis_results에 classificationModelId·Checksum·Status·predictedExerciseType, 새 테이블 `exercise_classification_confirmations`(불변 트리거), CHECK 제약(CLASSIFIED ⇔ 예측 운동 존재 등). 기존 Migration 수정 없음. 개발·테스트 DB 적용, drift 없음.

## 27. 구현된 API

- `POST ai-jobs`(type EXERCISE_CLASSIFICATION), `POST ai-jobs`(MOTION_ANALYSIS + classificationConfirmationId)
- `GET patients/me/exercise-classification-results`, `GET patients/:patientId/exercise-classification-results`
- `GET exercise-classification-results/:id`, `GET exercise-classification-results/:id/windows`
- `POST exercise-classification-results/:id/confirmations`, `/reviews`, `/publications`
- `GET ai-models/exercise-classification`, `/:version`, `/:version/evaluation`(ADMIN·THERAPIST)

상세: [82](82-exercise-classification-api.md).

## 28. Frontend 구현 결과

치료사·환자 「AI 운동 인식」 화면(운동 선택 없이 기록 → 분류 요청), 결과 상세(판정·점수·2위 후보·Window별 예측·클래스별 점수·Synthetic 경고·제한사항), 운동 종류 확인(정정·거부), 검토·공개, 관리자 「모델 버전 관리」(서빙 상태·Registry·실험 비교·클래스별 성능·혼동 행렬·Learning Curve·Synthetic/실제 평가 탭), 개발용 데이터 수집 도구(빌드 플래그로만 노출). 기존 디자인 컴포넌트를 그대로 사용했다.

![result](assets/step11/screenshots/step11-02-classification-result.png)
![admin](assets/step11/screenshots/step11-06-admin-model-dashboard.png)

## 29. STEP 10 연동 결과

치료사가 확인한 운동·측정 측면으로 STEP 10 동작 분석을 요청한다(원래 세션 행은 변경하지 않음). AI 예측을 그대로 STEP 10에 넘기지 않으며, 확인 없이는 요청 버튼이 비활성이다. 파이프라인 E2E 06 Scenario 02와 브라우저 E2E 10에서 실제 기하 분석 결과까지 확인.

## 30. 개인정보 및 접근 권한

분류 작업은 카메라·AI 처리·좌표 저장 동의가 모두 필요하고, 철회되면 Worker가 중단한다(테스트). 환자는 공개된 본인 결과만 조회, 치료사는 담당 환자만, 모델 정보는 ADMIN·THERAPIST. 진단·처방·정상/비정상 표현 금지(응답 금지 키 검증·E2E 문구 검사). 학습 데이터와 환자 데이터 경로는 분리되어 있고, 실제 좌표 데이터는 저장소에 커밋하지 않는다(.gitignore). AI 서버는 사용자 JWT를 받지 않는다.

## 31. 학습 및 추론 벤치마크

CI Linux CPU(torch threads 2, GPU 없음): Cold start 7.09 ms, 세션 요청 p50 6.66 ms(전처리 5.52 · Forward 0.97 · 후처리 0.14), batch 32 처리량 18,773 windows/s, batch 1 p50 LSTM 0.538 ms vs 1D CNN 0.227 ms. 학습 시간: 1D CNN 5.5 s, LSTM 13.1~21.3 s, RF 1.4 s. 상세: [83](83-model-benchmark.md).

## 32. 단위 및 통합 테스트

로컬(Windows, 2026-12-30):

| 영역 | 결과 |
|---|---|
| AI 서버 pytest | 449 passed · 1 skipped(PyTorch 테스트 — Smart App Control 차단, CI에서 실행) |
| shared-types | 171 passed |
| Backend unit | 242 passed · 3 skipped |
| Backend test:database / auth / rehab / e2e | 48 / 94 / 76 / 15 passed |
| Backend test:pose(05 분류 13개, 06 Worker DI 회귀 포함) | 95 passed |
| Backend test:pipeline-db | 44 passed |
| Frontend vitest | 131 passed, typecheck·lint 통과 |

PyTorch 관련(`tests/ml/test_ml_torch.py`: Smoke 학습 → 가중치 변경 → Checkpoint 복원 → 패키지 → 실제 추론 → FastAPI)은 CI에서 실행했다. Smoke 성공은 파이프라인 동작 확인이며 성능 검증이 아니다.

## 33. Playwright E2E

시나리오 10(CI, Chromium 가짜 카메라 · 실제 Pose 모델 · RustFS · Redis · FastAPI · Worker): 운동 선택 없이 기록 → 분류 요청 → 결과 → 치료사 확인 → STEP 10 동작 분석 → 검토·공개 → 환자 조회 → 관리자 모델 정보. **통과**(CI 52664853593·52675527034).
주의: 가짜 카메라 입력은 정지 이미지이고 실효 기록 FPS가 약 1.9라서, 실제 엔진이 「지원하지 않는 촬영 조건」(FPS < 5)을 반환했다 — 브라우저 E2E는 전체 경로·화면·권한을 검증하고, **모델 forward를 거친 실제 분류는 파이프라인 E2E 06**(Synthetic 좌표, 실제 PyTorch 추론)이 검증한다. 화면: `docs/assets/step11/screenshots/step11-01~06`.

## 34. GitHub Actions CI

- `ci.yml`: AI 서버 잡에서 학습 의존성 설치·ML 테스트·CLI Smoke·`model:verify`, 파이프라인·Pose E2E에서 CPU PyTorch 설치 후 실제 모델 서빙
- `ml-training.yml`: 수동 또는 step11 브랜치 `[train]` 커밋으로 전체 학습·평가·벤치마크, 결과 아티팩트 `ml-training-results`
- 실행 결과(CI 52675527034, commit 72d7160, **7개 잡 모두 성공**):

| 잡 | 결과 |
|---|---|
| AI Server | ruff 통과 · pytest **462 passed**(PyTorch·실제 MediaPipe 포함, skip 없음) · ML 학습 Smoke CLI · `model:verify` |
| Shared types | 171 passed |
| Backend | unit 245 · DB 48 · 인증 94 · 재활 76 · 파이프라인 DB 44 · Pose 96 passed, lint·typecheck·build |
| Frontend | 131 passed, lint·typecheck·build |
| AI Pipeline E2E(실제 PostgreSQL·Redis·FastAPI·저장소) | 32 passed(06 분류 시나리오 포함 — 실제 PyTorch 추론) |
| Pose Browser E2E | 12 passed(시나리오 10 STEP 11 포함) |
| Docker | compose config · image build |

## 35. 실제 발견한 문제 및 해결

| 문제 | 해결 |
|---|---|
| 로컬 Windows Smart App Control이 PyTorch DLL 차단 | 우회하지 않고 사용자 결정에 따라 GitHub Actions 작업 브랜치에서 학습·테스트 |
| 측면 촬영 Window 대부분이 품질 기준에서 거부 | 한쪽 관절만 보일 때 그쪽을 중심으로 쓰도록 수정 |
| 판정 집계 함수 키워드 중복 버그 | 결과 생성 helper로 정리 |
| `*.pt` gitignore로 가중치 누락 | 패키지 가중치만 예외 허용, 체크섬 보존용 `-text` 속성 |
| Backend 응답 검증기가 새 키를 거부 → 모든 분석이 AI_OUTPUT_INVALID | 최상위 키 목록 갱신 |
| 공통 금지 키 `score`가 Window 점수 차단 | 분류 전용 금지 키 목록 분리 |
| STEP 10 Worker에 StorageService가 null 주입(유니온 타입 데코레이터 메타데이터) → 시계열 저장 항상 실패 | `@Inject(StorageService)` 명시, 실제 모듈로 확인하는 회귀 테스트 |
| STEP 10 각도 parity Fixture가 Linux에서 마지막 비트 차이 | 허용 오차 1e-9 수치 비교 |
| DB 테스트가 STEP 10 테이블 수·Migration에 고정 | STEP 11 테이블 1개·최신 Migration 반영 |
| STEP 10 E2E 금지어 검사가 고지 문구 「점수를 매기지 않습니다」에 걸림 | 해당 부정 문구만 제외하고 같은 금지어 검사 유지 |
| 동의 철회 테스트 경쟁 조건 | DB 갱신 완료를 기다린 뒤 실행 |

## 36. 생성 및 수정 파일

main 대비 약 180개 파일. 주요 위치:
- AI 서버: `app/ml/exercise_classification/`(features·sequences·normalization·decision·models·package·pipeline·predictor), `app/engines/exercise_classification.py`, `app/schemas/exercise_classification.py`, `training/exercise_classification/`(data·train·cli·configs), `models/exercise_classification/`, `datasets/`(Synthetic Manifest·Split), `tests/ml/`, `requirements-ml-inference.txt`, `requirements-train.txt`
- shared-types: `src/exercise-classification.ts`, 계약 스키마·Fixture
- Backend: `prisma/`(Migration 2개), `src/exercise-classification/`, `src/ai-jobs/`, `src/worker/analysis.processor.ts`, `test/pose/05·06`, `test/pipeline/06`
- Frontend: `src/features/exercise-classification/`, AI 운동 인식·모델·데이터 수집 페이지, `e2e/pose.spec.ts`
- CI: `.github/workflows/ci.yml`, `ml-training.yml`
- 문서: 74~84, Model Card, `docs/assets/step11/`

## 37. 알려진 제한사항

- 실제 사람 데이터로 학습·평가하지 않았다 — 실제 사용자 분류 성능은 알 수 없다
- Random Forest가 딥러닝보다 좋았지만 서빙은 PyTorch 모델만 지원
- 미지원 동작 오수용 42.3%, 수용 정확도 목표(0.95) 미달, 측면 촬영 성능 저하
- Window 4초 고정 — 운동 구간 자동 분할이 아님
- 서빙 모델은 EXPERIMENTAL: production 설정에서는 MODEL_UNAVAILABLE로 비활성
- 로컬 Windows에서 PyTorch 실행 불가(Smart App Control) — PyTorch 테스트·학습은 CI에서만 검증
- 모델 점수는 정답 확률·의학적 확실성이 아니며, 진단·처방·정상 여부 판정을 하지 않는다

## 38. 사용자 직접 데이터 수집 방법

1. 참여자에게 **모델 학습 전용 동의**를 별도로 받고 동의 ID 발급(STEP 08 동의와 별개)
2. 방법 A: 영상을 개발자 PC에 두고 `cli dataset:import-video --video a.mp4 --participant DEV-P001 --recording DEV-R0001 --label ELBOW_FLEXION_EXTENSION --side LEFT --view LEFT_SIDE --source CONSENTED_DEMO --consent <동의ID> --active-start 1500 --active-end 12000`
3. 방법 B: `NEXT_PUBLIC_ENABLE_DEV_DATASET_CAPTURE=1`로 빌드한 프론트의 관리자 `/admin/developer/dataset-capture`에서 기록 → JSON 저장 → `cli dataset:import-landmarks --file <파일>`
4. `cli dataset:assemble --version real-v0.1.0 --inputs datasets/local/imports` — 실제 데이터는 `datasets/local`(커밋 안 됨)에만 둔다. 참여자 3명 이상이어야 참여자 독립 Split이 가능하다

## 39. 사용자 직접 모델 학습 방법

```bash
cd apps/ai-server
python -m pip install -r requirements.txt -r requirements-dev.txt -r requirements-train.txt
python -m training.exercise_classification.cli dataset:generate-synthetic --version syn-v0.1.0 --seed 20270110 --participants 40 --recordings-per-class 2
python -m training.exercise_classification.cli dataset:validate --version syn-v0.1.0
python -m training.exercise_classification.cli dataset:split --version syn-v0.1.0 --seed 20270111
python -m training.exercise_classification.cli model:run-experiments --config training/exercise_classification/configs/experiments.yaml
python -m training.exercise_classification.cli model:verify --model-id exercise-classifier-syn-v0.1.0
```

또는 GitHub Actions `ML Training` 워크플로를 수동 실행하고 `ml-training-results` 아티팩트를 내려받는다.

## 40. 사용자 직접 추론 확인 방법

1. AI 서버: `pip install -r requirements-ml-inference.txt`, 개발 환경 `.env`에 `AI_EXERCISE_CLASSIFICATION_ENABLED=true`, `AI_EXERCISE_CLASSIFICATION_MODEL_ID=exercise-classifier-syn-v0.1.0`, `AI_EXERCISE_CLASSIFICATION_ALLOW_EXPERIMENTAL=true`(개발·테스트 전용)
2. `GET http://localhost:8000/internal/v1/models/exercise-classification`에서 사용 가능 여부 확인
3. 백엔드·Worker·프론트 실행 → 치료사 로그인 → 환자 상세 → 「AI 운동 인식」 → 기록(10 FPS 이상, 수 초 이상) → 「AI 운동 인식 요청」 → 결과 확인 → 운동 확인 → 「운동 동작 분석 요청」
4. 관리자 → 「모델 버전 관리」에서 실험 비교·혼동 행렬 확인

## 41. 포트폴리오 기술 어필 포인트

- MediaPipe 좌표 위에 **직접 설계·학습한 PyTorch 시계열 분류기**(LSTM·1D CNN)와 Baseline 비교 — 딥러닝이 Baseline에 졌다는 결과도 그대로 보고
- 참여자 단위 Split·Leakage 자동 검사·Train 전용 Normalizer/Augmentation·Test 1회 평가 등 **ML 평가 규율**
- Temperature Scaling·Coverage 기반 판정 기준·미지원 동작 평가 등 **신뢰도·불확실성 처리**
- 체크섬 패키지·Registry·승격 정책·`weights_only` 로드·작업 단위 모델 고정 등 **MLOps·안전한 서빙**
- 교차 실행 가중치 완전 재현, CI에서 실제 학습·실제 추론 E2E
- 학습 데이터 동의·출처 분리, 진단 표현 금지 등 **의료 도메인 책임 있는 AI 설계**

## 42. STEP 11 최종 완료 상태

**COMPLETED_PARTIALLY_VERIFIED**

- 검증됨: Synthetic 데이터 파이프라인, 실제 학습·평가(CI), 모델 패키지·Registry·정책, FastAPI 실제 추론, NestJS·BullMQ·DB, 프론트엔드, STEP 10 연동, 단위·통합·실제 인프라 E2E
- 미검증: 실제 사람 데이터 학습·평가, 참여자 독립 실제 평가, 실제 환경 미지원 동작 평가 — Synthetic 전용 모델이므로 실제 사람 운동 분류 모델 검증 완료로 처리하지 않는다
- CI(step11 브랜치, 52675527034): 7개 잡 모두 성공
