# 86. 보행 분석 아키텍처

## 전체 흐름

```mermaid
flowchart LR
  B[브라우저 MediaPipe<br/>Pose Landmarker] -->|좌표만, 30 FPS 기록<br/>원본 영상 전송 없음| N[NestJS<br/>POST /pose-sessions<br/>walkingDirection·walkingMode]
  N -->|gzip chunk + SHA-256| S[(RustFS<br/>좌표 chunk)]
  T[치료사] -->|POST /analysis/jobs<br/>GAIT_ANALYSIS| N
  N -->|AIJob + Outbox| R[(Redis BullMQ)]
  R --> W[Worker]
  W -->|gaitInput: chunk 참조·프로토콜| F[FastAPI<br/>gait-analysis 엔진]
  F -->|chunk 읽기·SHA-256 검증| S
  F -->|GaitAnalysisOutput| W
  W -->|응답 계약 검증·동의 재확인 FOR SHARE| P[(PostgreSQL<br/>analysis_results)]
  W -->|Signal·Waveform 시계열 gzip| S
  P --> UI[치료사 결과·검토·공개 → 환자 조회]
```

MediaPipe를 서버에서 다시 실행하지 않는다. STEP 08에서 저장한 좌표를 그대로 쓴다.

## 엔진 처리 단계(`apps/ai-server/app/analysis/gait/engine.py`)

```mermaid
flowchart TD
  A[프로토콜 확인<br/>측면·좌우 진행·OVERGROUND] -->|미지원| U[UNSUPPORTED_PROTOCOL]
  A --> B[Timestamp 검증<br/>중복·역전·비유한]
  B --> C[하체 좌표 변환<br/>Cartesian px·hipCenter·torsoScale·진행 부호]
  C -->|기준점 없음| NA[NOT_ANALYZABLE]
  C --> D{실제 관측 FPS ≥ 12?}
  D -->|아니오| ID[INSUFFICIENT_DATA<br/>LOW_OBSERVATION_RATE]
  D --> E[관측 구간 분리<br/>STEP 10 segment_series]
  E --> F[진행 방향 검증<br/>Theil–Sen·창 속도 일관성]
  F -->|STATIONARY·UNCERTAIN·MISMATCH| ID
  F --> G[구간별 Signal<br/>제한 보간·10 ms 격자·SG 평활]
  G --> H[보행 구간 검출<br/>VALID_WALKING_SEGMENT]
  H --> I[주기 추정<br/>Autocorrelation·FFT]
  I --> J[이벤트 후보<br/>heel 극대=IC, toe 극소=FO]
  J --> K[후보 검증<br/>속도 부호·관측 근거·경계·보행 구간]
  K --> L[발별 상태 머신<br/>중복 제거·순서 플래그]
  L --> M[Step·Stride·Cadence·Stance/Swing]
  M --> N[관절 각도 주기 통계·101점 Waveform·DTW 좌우]
  N --> O[좌우 비교·변동성·품질 판정]
  O --> Q[결과 + 시계열]
```

## 모듈(실제 구조)

| 파일 | 역할 | 재사용한 기존 모듈 |
|---|---|---|
| `constants.py`, `registry.py` | Landmark·플래그, 설정(`GaitConfig`, `algorithmConfigHash`), Metric Registry | STEP 10 `canonical_json`·`configuration_hash`, `SmoothingConfig` |
| `landmarks.py` | 좌표 변환·hipCenter·torsoScale·관절 각도 | STEP 09 `normalized_to_cartesian`, `landmark_usability`; STEP 10 `v_interior_angle` |
| `direction.py`, `walking_segments.py` | 진행 방향, 보행 구간 | — |
| `signals.py` | 제한 보간·격자·Smoothing·Butterworth(비교용) | STEP 10 `smooth_segment`, `median_smooth` |
| `periodicity.py` | Autocorrelation·FFT | — |
| `event_detection.py`, `state_machine.py` | 후보 검출(방법 A~D)·상태 머신 | — |
| `temporal_metrics.py` | Step·Stride·Cadence·Stance/Swing·변동성 | STEP 09 `robust_summary` |
| `joint_kinematics.py`, `temporal_normalization.py`, `symmetry.py` | 주기 통계, 101점 정규화, 좌우 비교 | STEP 10 `dtw`(좌우 Waveform) |
| `quality.py` | 프로토콜·품질 판정 | — |
| `synthetic.py`, `evaluation.py`, `video.py` | Synthetic 생성기, GT·평가, 로컬 영상 실제 MediaPipe 추출 | STEP 08 모델 파일 검증·`to_tuples` |
| `engines/gait_analysis.py` | FastAPI 엔진 어댑터(GaitJob) | STEP 09 `gunzip_limited`·`parse_batches`·`manifest_hash` |

## 저장 원칙

| 데이터 | 위치 |
|---|---|
| 원본 좌표 | RustFS chunk(STEP 08, SHA-256) |
| Signal·Waveform 시계열 | RustFS `organizations/{org}/motion-sessions/{session}/analysis/{attempt}-timeseries.json.gz` + DB에 키·SHA-256·크기 |
| 요약·이벤트·주기·좌우 비교 | `analysis_results.details`(불변 — 트리거) |
| 검토·공개 | STEP 09 `analysis_result_reviews`·`analysis_result_publications`(추가만) |

새 테이블은 만들지 않았다. 초기 설계의 `gait_results`(Assessment 연결, `quality_score`)는 점수 금지 원칙과 맞지 않아 쓰지 않고, 변경하지도 않았다.
