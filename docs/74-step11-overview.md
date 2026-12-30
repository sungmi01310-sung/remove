# 74. STEP 11 개요 — PyTorch 운동 종류 분류 모델과 ML 파이프라인

> 좌표 시계열(MediaPipe 33점) → 직접 설계한 Feature → **직접 구성·학습한 PyTorch 분류기(LSTM·1D CNN)** → FastAPI 서빙 → 비동기 작업·치료사 확인 → STEP 10 동작 분석 연동.
> MediaPipe Pose는 사전 학습 모델을 그대로 사용하며 다시 학습하지 않았다. 학습한 것은 그 좌표를 입력으로 받는 운동 분류기다.

## 무엇을 분류하나

| index | 클래스 | 설명 |
|---|---|---|
| 0 | ELBOW_FLEXION_EXTENSION | 팔꿈치 굽힘·폄 |
| 1 | KNEE_FLEXION_EXTENSION | 무릎 굽힘·폄(앉은 자세) |
| 2 | LATERAL_ARM_RAISE | 팔 옆으로 들기 |
| 3 | IDLE | 정지·준비 상태 |
| 4 | OTHER_MOTION | 학습 데이터에 포함된 기타 동작 |

클래스 매핑은 `apps/ai-server/app/ml/exercise_classification/resources/class-mapping.json`에 고정·버전 관리한다(해시는 모델 패키지·결과에 기록).
UNKNOWN(확정 불가), INSUFFICIENT_DATA(관측 부족), NO_POSE(사람 미검출)는 **학습 클래스가 아니라 사후 판정 상태**다. NO_POSE 프레임을 IDLE·OTHER로 학습하지 않는다.

## 이번 단계의 사실(요약)

- 학습 데이터: **Synthetic만**(관절 연결 3D 골격 생성기, 참여자 40명 프로필, 녹화 400 + 미지원 동작 40). 실제 사람 데이터 없음
- 실제 학습: GitHub Actions(Linux CPU) — 이 개발 PC는 Windows 스마트 앱 컨트롤이 PyTorch DLL을 차단해 로컬 실행 불가(사용자 결정)
- 실험 7종(Dummy·Random Forest·LSTM×4 Feature·1D CNN) + 재현성 재학습. **Random Forest가 Test Macro F1 최고(0.918)**, 서빙 선택(Validation 기준) PyTorch 모델은 1D CNN(Test 0.829)
- 모델 상태: **EXPERIMENTAL**(Synthetic 전용 → DEMO_APPROVED·ACTIVE 승격·로드 차단). 일반 서비스에서는 모델 미지정 시 MODEL_UNAVAILABLE
- 실제 사람 운동 분류 성능·참여자 독립 실데이터 평가: **미검증**

## 문서

[75 아키텍처](75-exercise-classification-architecture.md) · [76 데이터셋](76-training-dataset-design.md) · [77 Feature](77-feature-engineering.md) · [78 LSTM·CNN](78-pytorch-lstm-model.md) · [79 학습 파이프라인](79-model-training-pipeline.md) · [80 평가·실험](80-model-evaluation-and-experiments.md) · [81 레지스트리·서빙](81-model-registry-and-serving.md) · [82 API·DB·개인정보](82-exercise-classification-api.md) · [83 벤치마크](83-model-benchmark.md) · [84 결과](84-step11-development-result.md) · [Model Card](model-cards/exercise-classifier-syn-v0.1.0.md)

## 의료 안전 범위

질병 진단·장애 분류·치료법 추천·자동 처방·계획 변경·운동 가능 여부 판단·정상/비정상 판정을 하지 않는다. 예측 운동 종류는 안전한 운동 여부를 뜻하지 않고, 점수는 의료적 확신도·운동 정확도가 아니다. 지정 운동과 예측이 다르면 `EXERCISE_TYPE_MISMATCH`로 표시만 하고 치료사가 판단한다.
