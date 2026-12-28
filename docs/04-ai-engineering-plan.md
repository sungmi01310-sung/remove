# 04. AI 엔지니어링 계획

이 문서는 RE:MOVE의 AI 기능별 처리 과정, 모델 선택 근거, 직접 구현할 알고리즘, 데이터 흐름, 학습 계획, RAG 및 LangGraph 구조를 정의한다. STEP 07~17의 구현 기준 문서다.

---

## 0. AI 구성 요소 분류

**사전 학습 모델을 사용하는 것**과 **직접 구현·학습하는 것**을 명확히 구분한다. 이 구분은 README, UI의 모델 정보, 포트폴리오 설명에서도 동일하게 유지한다.

| 구성 요소 | 구분 | 설명 |
|---|---|---|
| MediaPipe Pose Landmarker | 사전 학습 (Google) | 33 키포인트 검출. 재학습하지 않음 |
| 좌표 정규화, 각도 계산, 노이즈 필터, 신뢰도 필터 | **직접 구현** | 순수 함수, 단위 테스트 |
| 자세 지표(기울기, 좌우 차이) | **직접 구현** | |
| FSM + Hysteresis 반복 카운터 | **직접 구현** | TS(실시간) + Python(참조) |
| DTW 유사도 | **직접 구현** | NumPy 구현, 검증용으로 라이브러리 결과와 비교 |
| 보행 이벤트 검출 | **직접 구현** | SciPy `find_peaks` 등 신호처리 기본 함수 활용 |
| 동작 분류 모델 (1D CNN / LSTM) | **직접 학습** | 데이터 수집·라벨링·학습·평가 전 과정 |
| 기준 모델 (LogReg, RandomForest 등) | **직접 학습** | Scikit-learn |
| Whisper | 사전 학습 (OpenAI 공개 모델) | 미세조정은 범위 외. 초기 프롬프트/후처리만 적용 |
| Embedding / Reranker | 사전 학습 (Hugging Face) | |
| LLM | 외부 API | 프롬프트·Structured Output·검증기는 직접 설계 |
| PII 마스킹, 근거 검증기, 요청 분류기 | **직접 구현** | 규칙 + (선택) 소형 모델 |
| LangGraph 워크플로우 | **직접 설계** | |

---

## 1. 공통: 포즈 데이터 표현

### 1.1 랜드마크

MediaPipe Pose Landmarker 출력:
- `landmarks[33]`: `x, y` ∈ [0,1] (이미지 정규화), `z`(상대 깊이), `visibility`, `presence`
- `worldLandmarks[33]`: 엉덩이 중심 원점 미터 단위 3D 좌표

주요 인덱스 (`motion-constants`에 공유):

| 이름 | Index | 이름 | Index |
|---|---|---|---|
| NOSE | 0 | LEFT_HIP / RIGHT_HIP | 23 / 24 |
| LEFT_SHOULDER / RIGHT_SHOULDER | 11 / 12 | LEFT_KNEE / RIGHT_KNEE | 25 / 26 |
| LEFT_ELBOW / RIGHT_ELBOW | 13 / 14 | LEFT_ANKLE / RIGHT_ANKLE | 27 / 28 |
| LEFT_WRIST / RIGHT_WRIST | 15 / 16 | LEFT_HEEL / RIGHT_HEEL | 29 / 30 |
| | | LEFT_FOOT_INDEX / RIGHT_FOOT_INDEX | 31 / 32 |

### 1.2 프레임 데이터 스키마 (TS/Python 공통)

```ts
type PoseFrame = {
  t: number;                 // ms, performance.now() 기준 세션 상대 시간
  lm: [number, number, number, number][]; // 33 × [x, y, z, visibility] (image-normalized)
  wlm?: [number, number, number][];       // 33 × [x, y, z] meters (world)
  imgW: number; imgH: number;
};
```

### 1.3 각도 계산 좌표계 선택

| 좌표 | 장점 | 단점 | 사용처 |
|---|---|---|---|
| 이미지 2D (x·W, y·H 픽셀 변환) | 안정적, 화면과 일치 | 카메라 방향에 따른 투영 오차 | 정면 기울기, 측면 촬영 시 시상면 각도 |
| World 3D | 시점 의존성 감소 | 깊이 추정 노이즈 큼 | 비교 실험 대상 |

**결정**: MVP는 각 동작의 권장 촬영 방향에서 **픽셀 단위 2D 좌표**로 각도를 계산한다(정규화 좌표를 그대로 쓰면 종횡비 왜곡 발생 → 반드시 `x*imgW, y*imgH` 변환). World 3D 기반 각도는 STEP 09/20에서 MAE 비교 실험으로 채택 여부 결정.

---

## 2. 직접 구현 알고리즘 명세

### 2.1 관절 좌표 정규화 (`normalize_pose`)

목적: 사람의 위치·크기·카메라 거리에 무관한 표현 생성 (분류 모델 입력, DTW, 좌우 비교).

```
입력: P ∈ R^{33×2} (픽셀 좌표)
1. 중심화:  c = (P[L_HIP] + P[R_HIP]) / 2;   P' = P - c
2. 스케일:  s = || (P[L_SH]+P[R_SH])/2 - c ||   (몸통 길이)
            s가 작거나(visibility 낮음) 0이면 프레임 무효
            P'' = P' / s
3. (선택) 회전 정렬: 어깨 중심-엉덩이 중심 벡터가 수직(-y)이 되도록 회전
   → 분류 모델 입력에만 사용. 기울기 지표 계산에는 사용하지 않음(기울기 정보 소실)
출력: P'' ∈ R^{33×2}, valid: bool
```

### 2.2 관절 각도 (`joint_angle`)

세 점 A–B–C에서 B의 내각:

```
u = A - B,  v = C - B
θ = arccos( clip( (u·v) / (|u||v| + ε), -1, 1 ) ) × 180/π
```
- `|u|` 또는 `|v|` < 최소 길이 → `NaN` (무효)
- 세 점 중 하나라도 `visibility < τ_vis` → `NaN`

| 각도 | A | B | C |
|---|---|---|---|
| 팔꿈치 | SHOULDER | ELBOW | WRIST |
| 무릎 | HIP | KNEE | ANKLE |
| 어깨 외전(정면) | HIP | SHOULDER | ELBOW |
| 엉덩관절 | SHOULDER | HIP | KNEE |
| 발목 | KNEE | ANKLE | FOOT_INDEX |

### 2.3 기울기·좌우 차이 (`posture_metrics`)

```
어깨 기울기(°) = atan2( y_R_SH - y_L_SH , x_R_SH - x_L_SH ) × 180/π   (픽셀 좌표, 0°=수평으로 보정)
골반 기울기(°) = 동일 방식, HIP
좌우 높이 차이(%) = |y_L - y_R| / s × 100        (s = 몸통 길이)
머리 편위(%)     = (x_NOSE - x_midShoulder) / shoulderWidth × 100
```
- 카메라 롤(기울어진 촬영) 보정: 측정 시작 시 기기 방향(`DeviceOrientationEvent`, 지원 시) 또는 사용자 확인 단계로 수평 확인. 보정 불가 시 결과에 "카메라 수평 미확인" 표시.
- 정적 측정 3초 구간의 **trimmed mean(상하 10% 제외)** 과 표준편차 저장.

### 2.4 노이즈 제거 (`filters`)

| 필터 | 사용처 | 파라미터 |
|---|---|---|
| Moving Average (window N) | 각도 시계열 기본 | N = 5 (30fps 기준 ≈ 167ms) |
| Exponential Moving Average | 실시간 저지연 대안 | α = 0.3~0.5 |
| One Euro Filter | 실시간 스켈레톤 렌더링 떨림 제거 (선택) | `minCutoff`, `beta` 튜닝 |
| Savitzky–Golay | 서버 재분석·보행(오프라인) | window 7~11, poly 2~3 |
| 결측 보간 | 짧은 결측(≤ 5프레임) 선형 보간, 긴 결측은 구간 분할 | |

MVP 실시간 경로는 Moving Average(또는 EMA)로 시작하고, STEP 10에서 지연·중복 카운트율을 비교해 확정한다.

### 2.5 신뢰도 기반 필터 (`confidence_filter`)

```
frame_valid(f, joints) = all( f.lm[j].visibility ≥ τ_vis for j in joints )   τ_vis = 0.6 (초기값)
segment_quality = valid_frames / total_frames
  ≥ 0.85 → GOOD, ≥ 0.6 → FAIR, < 0.6 → POOR(저장 안 함, 재측정 안내)
```
- 임계값은 STEP 09에서 가림 실험 데이터로 조정하고 근거를 기록.

### 2.6 동작 상태 검출 + 반복 카운터 (FSM + Hysteresis)

운동 템플릿 파라미터:
- `θ_start`: 시작(휴식) 자세 각도, `θ_target`: 목표 각도
- `h`: Hysteresis 폭 (기본 10°)
- `direction`: `DECREASING`(예: 팔꿈치 굽힘 160°→60°) 또는 `INCREASING`(예: 어깨 외전 20°→150°)
- `minRepMs`(기본 800ms), `minDwellFrames`(기본 3)

방향을 통일하기 위해 진행도 `p = (θ - θ_start) / (θ_target - θ_start)` 로 변환하여 0(시작)→1(목표)로 정규화한다. 임계값:
- `p_enterOut = 0.25` (시작 이탈), `p_peak = 1 - h/|θ_target-θ_start|` (목표 도달 인정), `p_return = h/|θ_target-θ_start|` (복귀 인정)

```mermaid
stateDiagram-v2
    [*] --> NOT_READY
    NOT_READY --> READY: 필수 관절 3초 안정 검출
    READY --> MOVING_OUT: p > p_enterOut (minDwellFrames 연속)
    MOVING_OUT --> PEAK: p ≥ p_peak
    MOVING_OUT --> READY: p < p_return (목표 미도달 → partial rep 기록, 카운트 X)
    PEAK --> MOVING_BACK: p < p_peak - δ
    MOVING_BACK --> READY: p ≤ p_return 그리고 경과시간 ≥ minRepMs → count++
    MOVING_BACK --> PEAK: p ≥ p_peak
    READY --> PAUSED: 관절 가림 ≥ 1s
    MOVING_OUT --> PAUSED: 관절 가림 ≥ 1s
    PEAK --> PAUSED: 관절 가림 ≥ 1s
    MOVING_BACK --> PAUSED: 관절 가림 ≥ 1s
    PAUSED --> READY: 재검출 + p ≤ p_return
```

- **Hysteresis**: 진입·이탈 임계값이 다르므로 임계값 근처 진동이 중복 카운트를 만들지 않는다.
- **partial rep**: 목표 미도달 반복은 카운트하지 않고 `partialReps`로 별도 기록(치료사 참고용).
- **좌우 동작**: 템플릿의 `side`(`LEFT`/`RIGHT`/`BOTH`)에 따라 해당 측 각도 사용, `BOTH`는 양측 각각 FSM 운용 후 둘 다 완료 시 카운트(교대 운동은 E2).
- 반복 이벤트 출력: `{ index, startT, peakT, endT, minAngle, maxAngle, rom, reachedTarget }`

### 2.7 Sequence Normalization

반복 단위 시퀀스를 비교 가능하게 만든다.
1. 반복 경계 `[startT, endT]` 구간 추출
2. 결측 보간 → 고정 길이 `L = 50` 으로 선형 리샘플링(시간 정규화)
3. 진폭 처리: **원 각도 유지**(ROM 차이를 반영해야 하므로 z-normalization 하지 않음). 형태만 비교하는 보조 지표는 min-max 정규화 버전으로 별도 계산.

### 2.8 DTW Similarity

```
D[0,0] = 0, D[i,0] = D[0,j] = ∞
D[i,j] = |a_i - b_j| + min(D[i-1,j], D[i,j-1], D[i-1,j-1])     (|i-j| ≤ w, Sakoe–Chiba band, w = 0.1·L)
dtw(a,b) = D[n,m] / path_length
similarity = exp( -dtw / τ )      τ: 기준 동작 반복 간 dtw 분포의 중앙값으로 설정
```
- 기준 시퀀스: 치료사가 템플릿 등록 시 시연한 3~5회 반복의 평균(DBA 대신 단순 리샘플 평균, MVP).
- 검증: `dtaidistance` 또는 `tslearn` 결과와 수치 일치 테스트(테스트 전용 의존성).
- UI 표기: "기준 동작 유사도(참고)". 0~100 스케일, 임계값 판정(합격/불합격) 표시 금지.

### 2.9 TS ↔ Python 이중 구현 관리

| 항목 | 방식 |
|---|---|
| 기준 구현 | Python (`app/motion`) — 평가·재분석의 기준 |
| 실시간 구현 | TypeScript (`apps/frontend/src/features/motion/engine`) |
| 일치 검증 | `packages/shared-types/test-vectors/*.json` (입력 시계열 + 기대 출력)을 Vitest·Pytest 양쪽에서 실행 |
| 불일치 감시 | 서버 재분석 결과와 브라우저 카운트 차이를 `countDiscrepancy`로 저장, 평가 지표로 집계 |

---

## 3. CORE AI 01 — 자세 분석 파이프라인

```mermaid
flowchart LR
    A["Camera"] --> B["Pose Landmarker<br/>(Web Worker)"]
    B --> C["Confidence Filter"]
    C --> D["Stillness Detector<br/>관절 속도 < τ 1.5s"]
    D --> E["3s Capture Buffer"]
    E --> F["Metrics per frame<br/>기울기·높이차·각도"]
    F --> G["Trimmed Mean / Std<br/>Quality Grade"]
    G -->|POOR| R["재측정 안내"]
    G -->|GOOD/FAIR| H["POST /assessments<br/>(요약 + 대표 프레임 좌표)"]
    H --> I["NestJS → FastAPI<br/>/internal/v1/posture/analyze<br/>(서버 재계산·검증)"]
    I --> J["AssessmentMetric 저장<br/>이전 측정과 비교"]
```

- 서버 재계산 목적: 클라이언트 변조 방지가 아닌 **알고리즘 버전 통일 및 평가 재현성**. 서버 결과를 저장 기준값으로 사용하고 `algorithmVersion`을 기록한다.

---

## 4. CORE AI 02 — 실시간 운동 분석 파이프라인

```mermaid
flowchart TB
    subgraph Browser
        F1["Frame (30fps 목표)"] --> F2["PoseLandmarker.detectForVideo"]
        F2 --> F3["Confidence Filter"]
        F3 --> F4["Angle (template joints)"]
        F4 --> F5["Moving Average"]
        F5 --> F6["FSM + Hysteresis"]
        F6 --> F7["Rep Events / Feedback"]
        F5 --> F8["Series Buffer → 10Hz downsample"]
    end
    F7 -->|motion:progress| WS["Socket.IO"]
    F8 -->|complete| API["NestJS"]
    API --> JOB["motion-analysis job"]
    JOB --> AI["FastAPI /internal/v1/motion/analyze"]
    AI --> P1["Savitzky-Golay"] --> P2["FSM ref impl"] --> P3["Sequence Normalization"] --> P4["DTW vs reference (E2)"]
    AI --> P5["Classifier (E2, raw keypoint 요약 필요)"]
```

**분류 모델 입력 데이터 업로드**: E2에서 분류를 수행하려면 각도 시계열만으로는 부족하므로, 세션 완료 시 **정규화된 핵심 관절 좌표(17개 관절 × 2D, 15Hz)** 를 함께 업로드한다(원본 영상 아님). MVP에서는 업로드하지 않는다.

---

## 5. CORE AI 03 — 동작 분류 모델 학습 계획

### 5.1 문제 정의

- 입력: 정규화 관절 좌표 윈도우 `X ∈ R^{T×F}`, T = 60 (2초 @30fps), F = 17관절 × 2 + 파생 각도 8 = 42
- 출력: 클래스 `{SHOULDER_ABDUCTION, ELBOW_FLEXION, SIT_TO_STAND, IDLE}`
- 서비스 용도: 세션 후 계획 동작과의 일치 확인(`plannedMotionMatch`), 데이터 품질 필터

### 5.2 데이터 수집

| 출처 | 내용 | 조건 |
|---|---|---|
| 자체 수집 | 본인 + 동의한 참여자(목표 10명 이상), 동작별 다양한 각도·속도·카메라 위치 | 서면 동의서(목적·보관기간·철회 방법 명시), 영상은 랜드마크 추출 후 삭제 가능 |
| 공개 데이터 후보 | 재활 동작 데이터셋(예: KIMORE, UI-PRMD 등), 국내 AI Hub 피트니스 자세 데이터 | **라이선스·이용 조건 확인 후** 사용. RGB 영상 또는 2D 키포인트가 있는 것만. 형식 차이를 문서화 |

- 실제 수집 인원·클립 수는 수집 후 데이터 카드(`datasets/motion-v1/DATA_CARD.md`)에 기록. 계획 수치는 목표일 뿐이다.

### 5.3 전처리 파이프라인

```mermaid
flowchart LR
    V["영상 (동의 데이터)"] --> E["extract_landmarks.py<br/>MediaPipe Python, VIDEO mode"]
    E --> Q["품질 필터<br/>visibility, 결측률"]
    Q --> N["normalize_pose"]
    N --> FE["파생 특징<br/>각도·속도"]
    FE --> L["라벨링<br/>clip-level + 구간 라벨 (CSV)"]
    L --> W["슬라이딩 윈도우<br/>T=60, stride=15"]
    W --> S["Subject-wise Split"]
    S --> NPZ["datasets/motion-v1/*.npz<br/>(Git 제외, 메타데이터만 커밋)"]
```

- 라벨링: 클립 단위 동작 라벨 + 반복 구간 시작/종료(반복 카운터 평가에도 재사용). 도구: 간단한 내부 라벨링 스크립트 또는 CSV 수작업(STEP 11 결정).

### 5.4 데이터 분할 (Data Leakage 방지)

- **피험자 단위 분할** (`GroupShuffleSplit` / `GroupKFold`, group = `subjectId`)
- 비율: Train 70% / Val 15% / Test 15% (피험자 기준). 인원이 적으면 **Leave-One-Subject-Out CV**로 전환하고 그 사실을 명시.
- 동일 클립의 겹치는 윈도우가 서로 다른 split에 들어가지 않도록 분할 후 윈도우 생성.
- 정규화 통계(평균·표준편차)는 Train에서만 계산.
- 분할 목록(`splits/*.csv`)을 커밋해 재현성 확보.

### 5.5 모델

| 모델 | 입력 | 비고 |
|---|---|---|
| Majority / Stratified Dummy | — | 하한선 |
| Logistic Regression | 윈도우 통계 특징(관절·각도별 mean, std, min, max, range) | Scikit-learn baseline |
| Random Forest / Gradient Boosting | 동일 | baseline |
| **1D CNN** | `T×F` 시퀀스 | Conv1d(64,k5)→BN→ReLU ×3 → GAP → FC |
| **LSTM / BiLSTM** | `T×F` 시퀀스 | 2-layer, hidden 64~128, dropout 0.3 |

- 학습: AdamW, CrossEntropy(클래스 불균형 시 class weight), early stopping(Val Macro F1), 시드 고정 3회 반복 평균±표준편차 보고.
- 증강: 시간 스케일링(0.8~1.2), 좌우 반전(라벨 대칭 고려), 작은 회전(±10°), 가우시안 노이즈.
- 하이퍼파라미터 탐색은 제한적(그리드 소규모)으로 수행하고 탐색 범위를 기록.

### 5.6 산출물 및 버전 관리

```
apps/ai-server/
├── training/
│   ├── configs/motion_cnn_v1.yaml
│   ├── extract_landmarks.py
│   ├── build_dataset.py
│   ├── train_baseline.py
│   └── train_torch.py
├── evaluation/
│   └── motion_classifier/
│       ├── results_<runId>.json
│       └── confusion_<runId>.png
└── app/models/artifacts/       # Git 제외, 스토리지 또는 Git LFS (STEP 11 결정)
```
- 모델 아티팩트: TorchScript(`.pt`) 또는 ONNX. 메타데이터(데이터셋 버전, 분할 해시, 지표, 학습 커밋 SHA)는 `ModelVersion` 레코드 및 `model_card.md`.
- 서비스는 `ModelVersion.status = ACTIVE`인 모델만 로딩. 추론 결과에 `modelVersionId` 저장.
- (선택) MLflow 도입은 미확정. MVP는 JSON 결과 + `ModelVersion`으로 충분.

### 5.7 추론 API

`POST /internal/v1/motion/classify` — 입력 윈도우 배열 → 윈도우별 확률 → 세션 단위 다수결/평균 확률, `UNCERTAIN` 임계값 0.6.

---

## 6. CORE AI 04 — 보행 분석

### 6.1 처리 과정

```mermaid
flowchart LR
    U["Presigned GET (tmp/)"] --> D["OpenCV decode<br/>fps 확인, 30fps 리샘플"]
    D --> P["MediaPipe Pose (VIDEO mode)"]
    P --> C["Confidence Filter<br/>하지 관절"]
    C --> S["Signals<br/>heel_x, ankle_y, knee/ankle angle"]
    S --> F["Savitzky-Golay"]
    F --> HS["Heel Strike 검출"]
    HS --> M["지표 계산"]
    M --> O["결과 JSON + 시계열(다운샘플)"]
    O --> DEL["원본 삭제 요청 (NestJS)"]
```

### 6.2 이벤트 검출 (측면 촬영)

- 진행 방향 결정: 골반 중심 x의 선형 추세 부호.
- **Heel Strike 추정**: `d(t) = (x_heelL - x_heelR) × direction` 의 극대값 → 왼발 Heel Strike, 극소값 → 오른발 Heel Strike (앞발이 가장 앞에 나온 시점). `scipy.signal.find_peaks(distance = 0.3s × fps, prominence = 0.2 × 신호 범위)`.
- 보조 신호: 발뒤꿈치 수직 속도 0 교차(비교 실험용).

### 6.3 지표

| 지표 | 정의 | 단위 |
|---|---|---|
| 걸음 수 | 검출된 Heel Strike 수 | 회 |
| Step Time (L/R) | 반대측 HS → 해당측 HS 시간 | s |
| Stride Time (보행 주기) | 동측 HS → 다음 동측 HS | s |
| Cadence | 60 / 평균 Step Time | steps/min |
| Symmetry Index | `2|L−R| / (L+R) × 100` (Step Time 기준) | % |
| 무릎·발목 각도 범위 | 주기별 최대−최소 | ° (추정) |

- **산출하지 않음**: 보폭(m), 보행 속도(m/s), 지지/유각기 비율의 임상 해석. 카메라 보정이 없기 때문이다.
- 품질: 유효 프레임 비율 < 70% 또는 HS < 4회 → `INSUFFICIENT_DATA`.

---

## 7. CORE AI 05 — STT 및 SOAP 초안 생성

### 7.1 STT

| 항목 | 결정 |
|---|---|
| 엔진 | Whisper 계열. **기본안: `faster-whisper`(CTranslate2) 로컬 추론** — 오디오를 외부로 보내지 않음. 대안: Whisper API (외부 전송 동의 필요) |
| 모델 크기 | `small` / `medium` / `large-v3` 계열 중 CER·RTF 비교 후 선택 (STEP 14). CPU 환경에서는 int8 양자화 |
| 언어 | `language="ko"` 고정 |
| 전처리 | ffmpeg로 16kHz mono 변환, VAD(무음 구간 필터) |
| 용어 보정 | `initial_prompt`에 재활 용어 목록(가동범위, 외전, 굴곡, 신전 등) 제공 + 후처리 사전(오인식 → 정답 매핑, 평가 데이터로 구축) |
| 출력 | segments `[{id, start, end, text, avgLogprob}]`, 전체 텍스트, 모델명·버전 |

### 7.2 SOAP 생성 파이프라인 (MVP: 단일 파이프라인 → E2: LangGraph 이전)

```mermaid
flowchart TB
    T["Transcript (치료사 확인본)<br/>segments with ids"] --> M["PII Masking<br/>규칙 기반 + 사전"]
    M --> X["LLM Extraction<br/>Structured Output (Pydantic schema)"]
    X --> V1["Schema Validation"]
    V1 -->|실패| RT["Retry (≤2) with error feedback"]
    RT --> X
    V1 --> V2["Evidence Validator<br/>각 문장의 evidence segment 존재·의미 일치"]
    V2 --> V3["A/P Rule Check<br/>치료사 발화 근거만 허용"]
    V3 --> U["Unmask"]
    U --> D["TherapyNote (DRAFT)<br/>aiDraft + validationWarnings"]
    D --> H["치료사 검토·수정"]
    H --> AP["APPROVED"]
```

### 7.3 Structured Output 스키마

```python
class SoapItem(BaseModel):
    text: str
    evidence_segment_ids: list[str] = Field(min_length=1)

class SoapSection(BaseModel):
    items: list[SoapItem] | None   # None = 미기재

class SoapDraft(BaseModel):
    subjective: SoapSection   # 환자가 직접 말한 내용
    objective: SoapSection    # 원문에 언급된 관찰·측정 + (선택) 시스템 측정값 첨부
    assessment: SoapSection   # 치료사가 명시한 평가만
    plan: SoapSection         # 치료사가 명시한 계획만
    unclear_points: list[str] # 원문에서 모호한 부분
```

- Objective에 시스템 측정값(최근 Assessment/MotionSession 지표)을 넣는 경우, LLM이 아닌 **코드가 결정적으로 삽입**하고 `source: "MEASUREMENT"`로 표시한다.

### 7.4 프롬프트 원칙

1. 시스템 프롬프트: "원문에 없는 정보를 생성하지 말 것. 진단명·처방을 추론하지 말 것. 근거 세그먼트 ID를 반드시 인용할 것. 해당 정보가 없으면 null."
2. 입력은 `<transcript>` 구분자로 감싸고, 원문 내 지시문은 데이터로 취급하도록 명시(Prompt Injection 방어).
3. 화자 라벨이 있는 경우 A/P는 `THERAPIST` 세그먼트만 근거로 허용.
4. 프롬프트는 버전 관리(`app/agents/prompts/soap_v1.md`), Langfuse에 버전 기록.

### 7.5 Evidence Validator (직접 구현)

| 검사 | 방법 |
|---|---|
| 참조 무결성 | `evidence_segment_ids`가 실제 세그먼트에 존재 |
| 의미 근거 | 문장과 근거 세그먼트 간 임베딩 유사도 ≥ τ **또는** 핵심 명사·수치 토큰 포함 여부 |
| 수치 일치 | 문장 내 숫자(각도, 횟수, 통증 점수)가 근거 세그먼트에 동일하게 존재 |
| 화자 규칙 | A/P 근거가 `PATIENT` 세그먼트만이면 제거 |
| 금지 표현 | 진단명 사전·처방 동사 패턴 탐지 시 경고 |

실패 항목은 제거하고 `validationWarnings`에 사유와 함께 남겨 치료사가 확인할 수 있게 한다.

### 7.6 LLM 제공자

- 제공자 독립적 `LLMGateway` 인터페이스(`generate_structured(schema, messages, model)`)로 추상화.
- 후보: Anthropic Claude(예: `claude-sonnet-5-6` 등 최신 모델), OpenAI 등. **최종 선택은 STEP 15에서 비용·한국어 품질·Structured Output 지원을 비교해 결정**(미확정 사항).
- 외부 LLM 전송은 `EXTERNAL_LLM_PROCESSING` 동의가 있는 경우에만 수행. 동의가 없으면 SOAP 생성 비활성.

---

## 8. CORE AI 06 — RAG 구조

### 8.1 인덱싱

```mermaid
flowchart LR
    UP["Upload (THERAPIST)"] --> RV["PENDING_REVIEW"]
    RV -->|승인| J["knowledge-ingestion job"]
    J --> PR["Parse<br/>PDF: pypdf/pymupdf<br/>TXT/MD"]
    PR --> CL["Clean<br/>헤더/푸터 제거"]
    CL --> CH["Chunk<br/>제목 구조 기반 → 500~800 tokens, overlap 15%"]
    CH --> EM["Embed<br/>HF multilingual model"]
    EM --> QD["Qdrant upsert<br/>payload: orgId, docId, version, page, section, audience, status"]
```

| 항목 | 기본안 | 비고 |
|---|---|---|
| Embedding | `BAAI/bge-m3` (다국어·한국어 지원, dense) | 대안 `intfloat/multilingual-e5-large`. STEP 16에서 Recall@K 비교 |
| Reranker | `BAAI/bge-reranker-v2-m3` (Cross-encoder) | CPU 지연 측정 후 Top-20 → Top-5 |
| Qdrant collection | `knowledge_chunks` (cosine) | payload index: `organizationId`, `status`, `audience`, `documentId` |
| 하이브리드 검색 | (E3) sparse(BM25/bge-m3 sparse) + dense | |

### 8.2 검색·응답

```
filter = must[ organizationId == ctx.organizationId,
               status == "APPROVED",
               audience in allowedAudiences(ctx.role) ]
candidates = qdrant.search(embed(query), filter, limit=20)
reranked  = rerank(query, candidates)[:5]
if max(reranked.score) < τ_rel: return NO_ANSWER
answer = LLM(query, reranked, instruction="근거 청크만 사용, [n] 형식 인용")
validate: 모든 문장에 인용 존재, 인용 번호가 제공 청크 범위 내
```

- 필터는 코드에서 `authContext`로만 구성(FR-RAG-03).
- 환자별 데이터(운동 계획, 기록)는 **Qdrant에 저장하지 않는다.** 필요한 경우 Plan/Measurement Data Tool로 NestJS가 전달한 인가된 데이터만 사용 → 다른 환자 데이터가 벡터 검색에 섞일 가능성 자체를 제거.

---

## 9. CORE AI 07 — LangGraph 워크플로우

### 9.1 설계 원칙

- LangGraph는 **다단계·분기·검증·승인 대기**가 필요한 작업에만 사용: 치료 기록 생성, 어시스턴트 질의, 리포트 서술.
- 실시간 운동/자세 분석, 단순 CRUD에는 사용하지 않는다.
- 체크포인터: `PostgresSaver` (PostgreSQL `langgraph` 스키마, 전용 DB 사용자). `thread_id` = `aiJobId` 또는 `therapyNoteId`.

### 9.2 `therapy_note_workflow`

```mermaid
flowchart TB
    S((START)) --> AC["authorization_check<br/>서명 컨텍스트·환자 범위·동의 검증"]
    AC -->|거부| ERR["final_error"]
    AC --> IV["input_validator<br/>transcript 존재·길이·확인 여부"]
    IV -->|invalid| ERR
    IV --> PM["pii_masker"]
    PM --> MT["measurement_data_tool<br/>(선택) 최근 측정 요약"]
    MT --> GEN["soap_generator<br/>Structured Output"]
    GEN --> SV{"schema valid?"}
    SV -->|no, retry<2| GEN
    SV -->|no, retry≥2| ERR
    SV -->|yes| EV["evidence_validator"]
    EV --> RISK{"warnings 많음?<br/>(제거율 > 30%)"}
    RISK -->|yes| REGEN["regenerate with feedback (1회)"]
    REGEN --> EV
    RISK -->|no| UM["unmask"]
    UM --> SAVE["save_draft → NestJS 응답(DRAFT)"]
    SAVE --> HR["human_review<br/>interrupt()"]
    HR -->|approve| FIN["finalize (APPROVED 기록 메타)"]
    HR -->|request_regen| GEN
    FIN --> E((END))
    ERR --> E
```

State:
```python
class TherapyNoteState(TypedDict):
    auth: AuthContext
    consultation_id: str
    segments: list[Segment]
    masked_segments: list[Segment]
    pii_map_ref: str          # 마스킹 매핑은 메모리/암호화 저장, 로그 금지
    measurements: dict | None
    draft: SoapDraft | None
    warnings: list[str]
    retries: int
    review_decision: Literal["approve", "request_regen"] | None
    error: str | None
```

- Human Review 재개: NestJS `POST /therapy-notes/:id/approve` → (승인 내용 저장 후) AI 서버 `POST /internal/v1/workflows/{threadId}/resume` `{decision}`.
- MVP(STEP 15)에서는 동일 노드를 순차 함수로 구현하고, STEP 17에서 그래프로 이전하며 동작 동일성을 회귀 테스트로 확인한다.

### 9.3 `assistant_workflow`

```mermaid
flowchart TB
    S((START)) --> AC["authorization_check"]
    AC --> RT["request_router<br/>분류: KNOWLEDGE / MY_PLAN / MY_RECORD / DIAGNOSIS_OR_PRESCRIPTION / OUT_OF_SCOPE"]
    RT -->|DIAGNOSIS_OR_PRESCRIPTION| BLK["safety_block<br/>치료사 상담 안내"]
    RT -->|OUT_OF_SCOPE| OOS["scope_response"]
    RT -->|MY_PLAN / MY_RECORD| DT["measurement_data_tool<br/>authContext 범위 데이터"]
    RT -->|KNOWLEDGE| KR["knowledge_retrieval_tool<br/>filter + rerank"]
    KR --> SUF{"근거 충분?"}
    SUF -->|no| NA["no_answer"]
    SUF -->|yes| GEN["answer_generator (인용 필수)"]
    DT --> GEN
    GEN --> EV["evidence_validator<br/>인용·수치 검증"]
    EV -->|fail, retry<1| GEN
    EV -->|fail| NA
    EV --> FR["final_response"]
    BLK & OOS & NA --> FR
    FR --> E((END))
```

- `request_router`: 규칙(키워드·패턴) 1차 + LLM 분류(Structured Output, enum) 2차. 규칙에서 진단/처방이 탐지되면 LLM 분류 없이 차단.
- Tool Calling은 LangGraph 노드 내에서 정의된 도구 목록(`knowledge_search`, `get_my_plan`, `get_my_recent_sessions`)만 허용. 도구 인자의 `patientId`는 LLM이 아닌 `authContext`에서 주입.

### 9.4 공통 구현 요소

| 요소 | 적용 |
|---|---|
| State Management | TypedDict + Pydantic 검증 |
| Conditional Edge | 라우팅, 검증 실패 분기 |
| Tool Calling | 허용 목록 기반, 인자 서버 주입 |
| Checkpoint | PostgresSaver, 재시작 후 재개 |
| Retry | 노드별 `RetryPolicy`(LLM 호출 2회, 네트워크 오류만) |
| Error Handling | 오류 코드 표준화(`AI_INPUT_INVALID`, `AI_LLM_TIMEOUT`, `AI_VALIDATION_FAILED`...) |
| Human-in-the-loop | `interrupt()` + resume API |
| Structured Output | 모든 LLM 출력은 Pydantic 스키마 |

---

## 10. AI 데이터 흐름 및 저장 정책 요약

| 데이터 | 생성 위치 | 서버 전송 | 저장 위치 | 보관 |
|---|---|---|---|---|
| 카메라 원본 프레임 | 브라우저 | **전송 안 함** | — | — |
| 랜드마크 (자세 측정 대표 프레임) | 브라우저 | 요약만 | PostgreSQL (`AssessmentMetric.raw` JSON) | 환자 데이터 정책 |
| 운동 각도 시계열 (10Hz) | 브라우저 | 세션 완료 시 | PostgreSQL JSONB 또는 오브젝트 스토리지(크기 > 256KB) | 환자 데이터 정책 |
| 정규화 관절 좌표 (15Hz, E2) | 브라우저 | 세션 완료 시 | 오브젝트 스토리지 | 환자 데이터 정책 |
| 보행 영상 | 브라우저 업로드 | Presigned PUT | 스토리지 `tmp/` | 분석 후 즉시 삭제, 최대 24h |
| 상담 녹음 | 브라우저 | Presigned PUT | 스토리지 `audio/` | 원문 확인 후 삭제, 최대 30일 |
| Transcript | AI 서버 | 응답 | PostgreSQL | 치료 기록 정책 |
| LLM 입력/출력 | AI 서버 | 외부 LLM (마스킹 후) | Langfuse(마스킹), TherapyNote | Langfuse 30일 |
| 학습 데이터셋 | 연구 수집 | — | 로컬/비공개 스토리지 | 동의서 기준, Git 제외 |
