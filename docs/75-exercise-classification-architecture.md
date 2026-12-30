# 75. 운동 분류 아키텍처

```mermaid
flowchart LR
  subgraph Train[학습(오프라인 · training/exercise_classification)]
    G[Synthetic 생성기 / 영상 Import / 브라우저 내보내기] --> MF[Manifest + 체크섬]
    MF --> SP[참여자 단위 Split + Leakage 검사]
    SP --> FB[Feature·Sequence<br/>app/ml 공용 코드]
    FB --> AU[Train만 Augmentation]
    AU --> TR[Dummy · RF · LSTM · 1D CNN 학습]
    TR --> EV[Validation 선택·Temperature·판정 기준<br/>→ Test 1회 평가 · Unknown 평가]
    EV --> PK[모델 패키지 + registry.json<br/>EXPERIMENTAL]
  end
  subgraph Serve[서빙(FastAPI · app/ml + engines)]
    PK -.커밋된 레지스트리.-> RG[resolve_model<br/>체크섬·스키마·상태 검증]
    RG --> PR[Predictor<br/>weights_only 로드·Warm-up]
  end
  subgraph App[풀스택]
    FE[브라우저 MediaPipe 좌표] --> NS[NestJS 좌표 기록 → RustFS]
    NS -->|EXERCISE_CLASSIFICATION<br/>모델 고정| Q[[Outbox → BullMQ]] --> WK[Worker]
    WK --> PR
    PR --> WK --> DB[(analysis_results<br/>분류 결과·불변)]
    DB --> UI[AI 운동 인식 화면]
    UI -->|치료사 확인| CF[(확인 이력)]
    CF -->|classificationConfirmationId| S10[STEP 10 MOTION_ANALYSIS]
  end
```

## 코드 배치(학습·추론 의존성 분리)

| 위치 | 역할 | 의존성 |
|---|---|---|
| `app/ml/exercise_classification/` features·sequences·normalization·decision·package·pipeline | 학습·추론 **공용** 전처리·판정·패키지 검증 | NumPy (+기존 STEP 09·10 유틸) |
| `app/ml/exercise_classification/models.py`·`predictor.py` | PyTorch 모델·추론 | torch(선택 — `requirements-ml-inference.txt`) |
| `app/engines/exercise_classification.py` | Engine Registry 등록(`EXERCISE_CLASSIFICATION`, kind `AI_MODEL`) | 위 |
| `training/exercise_classification/` | 데이터·Split·학습·평가·벤치마크·CLI | torch, scikit-learn, matplotlib(`requirements-train.txt`) |

운영 FastAPI 기본 이미지(`requirements.txt`)에는 PyTorch를 넣지 않는다 — 설치하지 않으면 엔진은 `TORCH_NOT_INSTALLED`로 사용 불가를 보고하고 STEP 07~10 기능은 그대로 동작한다.

## 재사용한 기존 구성

STEP 08 좌표 배치·`parse_batches`(학습 데이터도 같은 파서로 읽음), STEP 09 좌표 변환(`normalized_to_cartesian`), STEP 10 관절 각도(`v_interior_angle`)·동일 Window 규칙 정신, STEP 07 AIJob+Outbox+BullMQ+Worker, 결과 불변 트리거·검토/공개 이력 테이블, PatientAccessPolicy·ConsentPolicy.
