# 54. 자세 분석(POSTURE_ANALYSIS) 아키텍처 (STEP 09)

## 1. MediaPipe 출력과 직접 개발한 알고리즘의 구분

| 구분 | 담당 | 내용 |
|---|---|---|
| **사전학습 모델(STEP 08)** | MediaPipe Pose Landmarker(브라우저, 고정 버전·체크섬) | 영상 → 33개 관절 좌표(normalized·world)·visibility·presence |
| **직접 개발한 알고리즘(STEP 09)** | `apps/ai-server/app/analysis/posture`, `preprocessing`, `utils/geometry.py`, `utils/statistics.py` | 좌표 검증 → 종횡비 보정(픽셀) → Cartesian 변환 → 촬영 프로토콜 확인 → Metric별 유효성 → 프레임별 기하 계산(NumPy 벡터화) → 시간 품질·분석 구간 → 강건 통계(median·IQR·MAD, SciPy) → 품질 판정 → 대표 프레임·시계열 |

- 저장된 좌표로 분석하므로 MediaPipe를 다시 실행하지 않는다. 같은 입력 + 같은 `algorithmVersion` + 같은 설정(`configurationHash`) → 같은 결과(CI E2E Scenario 06에서 재분석 결과 일치 확인).
- 결과는 **영상 투영(2D) 기반 기하 측정값**이다. 질환·자세 이상 진단, 정상/비정상 판정, 점수, 처방을 만들지 않는다.

## 2. 파이프라인

```mermaid
flowchart LR
  B[브라우저 STEP 08<br/>MediaPipe 추론] -->|좌표 배치 JSON| N[NestJS PoseSessions]
  N -->|gzip chunk| S[(RustFS)]
  N -->|메타데이터| P[(PostgreSQL)]
  T[치료사: 자세 분석 요청] --> J[NestJS /analysis/jobs<br/>권한·동의·세션 확인]
  J -->|AIJob + OutboxEvent| P
  W[Worker] -->|Outbox → BullMQ| Q[(Redis)]
  Q --> W
  W -->|chunk 키·크기·SHA-256 + 촬영 메타데이터| F[FastAPI PostureAnalysisEngine]
  F -->|chunk 다운로드·검증| S
  F -->|PostureAnalysisOutput| W
  W -->|저장 직전 재검증 후 analysis_results| P
  P --> R[결과 조회·치료사 검토·환자 공개·이전 결과 비교]
```

## 3. 처리 순서(시퀀스)

```mermaid
sequenceDiagram
  participant TH as 치료사(브라우저)
  participant API as NestJS API
  participant DB as PostgreSQL
  participant WK as Worker
  participant AI as FastAPI
  participant ST as RustFS
  TH->>API: POST /analysis/jobs {POSTURE_ANALYSIS, patientId, motionSessionId}
  API->>DB: 담당 관계·동의(A·B·C)·세션 COMPLETED·촬영 방향·중복 확인
  API->>DB: AIJob(PENDING, configVersion=1.0.0) + OutboxEvent (한 트랜잭션)
  API-->>TH: 202 Accepted
  WK->>DB: Outbox 발행 → BullMQ
  WK->>DB: 실행 직전 재검증(동의·담당·세션·chunk)
  WK->>AI: postureInput(chunk 참조·촬영 메타데이터)
  AI->>ST: chunk GET (기관·세션 키 확인, 크기·SHA-256 검증)
  AI->>AI: gzip 해제(상한) → 전처리 → Metric → 통계 → 품질
  AI-->>WK: PostureAnalysisOutput
  WK->>WK: 응답 계약 검증(점수 필드·출처·null 규칙)
  WK->>DB: 동의 FOR SHARE 재확인 + 결과 저장(불변)
  TH->>API: GET /posture-results/:id · review · publish
```

## 4. 코드 위치

| 영역 | 파일 |
|---|---|
| 기하 함수 | `apps/ai-server/app/utils/geometry.py` (STEP 07 함수 재사용 + 자세 측정 함수·벡터화 함수) |
| 통계 | `apps/ai-server/app/utils/statistics.py` |
| 전처리 | `apps/ai-server/app/preprocessing/{landmark_reader,coordinate_transform,frame_validation,temporal_quality}.py` |
| 분석 | `apps/ai-server/app/analysis/posture/{config,registry,frame_analyzer,analyzer}.py` |
| 엔진 | `apps/ai-server/app/engines/posture_analysis.py` (Engine Registry 등록, kind=GEOMETRY_ALGORITHM) |
| 계약 | `apps/ai-server/app/schemas/posture.py` ↔ `packages/shared-types/src/posture.ts` (JSON Schema drift 테스트) |
| 작업·저장 | `apps/backend/src/ai-jobs`, `src/worker/analysis.processor.ts`, `src/integrations/ai/analysis-response.validator.ts` |
| 결과 API | `apps/backend/src/posture-results` |
| 화면 | `apps/frontend/src/features/pose-estimation/components/{posture-results-panel,posture-evidence,posture-analysis-request,pose-recording-panel}.tsx` |
