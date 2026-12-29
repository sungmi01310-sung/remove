# 33. AI 분석 연동 계약 (STEP 06 준비 · STEP 07~12 연결 예정)

> 이번 단계는 **AI 분석을 실행하지 않는다.** MediaPipe·PyTorch·Whisper·LLM·RAG·LangGraph 실행, 자동 운동 추천, AI 점수 생성은 구현하지 않았다.
> random 값이나 임의 점수로 분석 결과를 만들지 않으며, 실제 인증 모드의 AI 화면은 "분석 기록 없음 · 실제 분석 연동 미완료"를 표시한다.

## 1. 데이터 관계(준비 완료)

```mermaid
erDiagram
  ExerciseSession ||--o{ MotionSession : "exerciseSessionId"
  RehabPlanVersion ||--o{ MotionSession : "rehabPlanVersionId"
  ExerciseTemplate ||--o{ MotionSession : "exerciseTemplateId(운동 버전)"
  Patient ||--o{ MotionSession : ""
  Patient ||--o{ Assessment : "AI 측정(자세·보행)"
  MotionSession ||--o{ AIJob : ""
  Assessment ||--o{ AIJob : ""
  MotionSession {
    enum status "처리 상태 CREATED…FAILED"
    enum reviewStatus "NOT_REVIEWED|REVIEWED|REJECTED"
    timestamptz reviewedAt
    uuid reviewedByTherapistId
    timestamptz sharedWithPatientAt
  }
```

- 처리 상태(`MotionSession.status`, `Assessment.status`, `AIJob.status`)와 **치료사 검토 상태(`reviewStatus`)를 분리**했다.
- 환자 공개 여부는 `sharedWithPatientAt`(치료사 결정)로 별도 관리 — 검토 전 결과는 환자에게 반환하지 않는다.
- 모델·알고리즘 버전: 기존 `ModelVersion`·`algorithmVersion` 필드(STEP 03) 재사용.
- 분석 유형 매핑(계약): `POSTURE`→`Assessment(POSTURE)`, `GAIT`→`Assessment(GAIT)`+`GaitResult`, `EXERCISE_MOTION`·`RANGE_OF_MOTION`→`MotionSession`(+`MotionMetric`).

## 2. 공통 타입(`packages/shared-types/src/rehab-crm.ts`)

```ts
export const ANALYSIS_TYPES = ['POSTURE', 'RANGE_OF_MOTION', 'EXERCISE_MOTION', 'GAIT'] as const;
export const ANALYSIS_PROCESSING_STATUSES = ['PENDING', 'PROCESSING', 'COMPLETED', 'FAILED', 'CANCELLED'] as const;

export interface AnalysisContext {
  organizationId: Uuid; patientId: Uuid;
  rehabPlanId: Uuid | null; rehabPlanVersionId: Uuid | null;
  exerciseSessionId: Uuid | null; exerciseVersionId: Uuid | null;
  analysisType: AnalysisType; requestedByMembershipId: Uuid; requestId: string;
}

export interface AnalysisResultContract {
  analysisId: Uuid; analysisType: AnalysisType;
  modelName: string; modelVersion: string; algorithmVersion: string;
  metrics: AnalysisMetricContract[]; qualityFlags: string[];
  reviewStatus: AnalysisReviewStatus; processedAt: IsoDateTime;
}
```

## 3. AnalysisContext 생성 규칙(`AnalysisContextFactory`, 서버 전용)

1. 인증된 `AuthContext`가 있어야 한다(API로 노출하지 않음 — STEP 07 작업 생성 시 내부 호출).
2. `exerciseSessionId`가 있으면 세션을 `organizationId = ctx.organizationId`로 찾고, 계획·계획 버전은 **세션 레코드에서** 가져온다(요청값을 신뢰하지 않음).
3. `rehabPlanItemId`가 있으면 그 계획에 속한 항목인지 확인하고 운동 버전을 항목에서 가져온다.
4. 권한: PATIENT는 본인 세션만, THERAPIST는 활성 담당(`WRITE_CLINICAL`), ADMIN 불가. 거부는 감사 로그.
5. 동의: 분석 유형별 필수 동의(현재 모두 `CAMERA` + `AI_PROCESSING`)가 GRANTED가 아니면 `CONSENT_REQUIRED`.
6. 컨텍스트에는 이메일·이름·비밀번호·토큰 등 계정 정보를 넣지 않는다(Python AI Server로 사용자 비밀번호·Refresh Token을 보내지 않음).

검증: `07-consent-analysis-contract.rehab-spec.ts` — 서버 관계로 값 결정, 동의 철회 후 생성 차단, 다른 환자·비담당 거부(3건).

## 4. 조회 경계

- `GET /patients/:patientId/analyses` → `{ integrationStatus: 'NOT_CONNECTED', items: [] }`(정책: `VIEW_ANALYSIS`, ADMIN 403).
- STEP 03 Seed의 합성(synthetic) 측정 데이터는 이 API로 분석 결과처럼 노출하지 않는다.
- 치료사 환자 상세 "AI 분석" 탭은 이 경계만 호출하고, 결과가 생기면 같은 컴포넌트 자리에 연결한다(STEP 08~12).

## 5. STEP 07 연동 요구사항

| 항목 | 현재 | STEP 07에서 할 일 |
|---|---|---|
| NestJS → FastAPI 호출 | `AiIntegrationModule`(헬스 확인), Request ID 전파(STEP 02) | 분석 작업 API 계약 확정, 서비스 간 인증(내부 토큰/네트워크 제한) |
| 작업 큐 | `AIJob` 모델(STEP 03), Redis 연결 설정 | BullMQ 큐·워커, 멱등 키(`AIJob.idempotencyKey`) |
| 입력 데이터 | `AnalysisContext` + 랜드마크 시계열(STEP 03 계약 `docs/15`) | 업로드 경로(Object Storage, 원본 미보관 기본) |
| 결과 저장 | `MotionSession`·`MotionMetric`·`Assessment`·`GaitResult` + `reviewStatus` | 결과 검증 후 저장, `processedAt`·모델 버전 기록 |
| 검토·공개 | 필드만 존재 | 치료사 검토 API·화면, 환자 공개 API |
| 동의 | `ConsentPolicy` | 작업 생성 직전 동의 재확인, 철회 시 진행 중 작업 처리 정책 |
