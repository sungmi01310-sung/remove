# 06. API 명세 (요구사항 수준)

> 실제 코드와 Swagger 스펙은 각 구현 단계에서 작성한다. 이 문서는 엔드포인트, 인증 조건, 요청·응답 형식, 오류, 비동기 여부의 **계약 초안**이다.

---

## 1. 공통 규약

### 1.1 기본

| 항목 | 규약 |
|---|---|
| Base URL | `https://<host>/api/v1` (문서의 경로는 `/api/v1` 생략) |
| 형식 | JSON (`application/json; charset=utf-8`), 필드명 camelCase |
| 시간 | ISO 8601 UTC (`2026-12-28T09:00:00Z`) |
| 인증 | `Authorization: Bearer <accessToken>`. Refresh Token은 `HttpOnly` 쿠키 `rm_rt` (path `/api/v1/auth`) |
| 추적 | 요청 헤더 `X-Request-Id`(없으면 서버 생성), 응답에 동일 헤더 반환 |
| 멱등성 | AI 작업 생성 API는 `Idempotency-Key` 헤더 지원(24시간) |
| 페이지네이션 | 커서 기반 `?cursor=<opaque>&limit=20` (최대 100). 응답 `{ items, nextCursor }` |
| 정렬·필터 | `?sort=-createdAt`, 필터는 명시된 쿼리 파라미터만 허용 |
| 버전 | URL 버전(`/v1`). 하위 호환이 깨지는 변경 시 `/v2` |

### 1.2 응답 형식 (STEP 02 확정 — `packages/shared-types/src/api-response.ts`)

성공:
```json
{ "success": true, "data": { ... }, "requestId": "0f6c..." }
```
목록:
```json
{ "success": true, "data": { "items": [ ... ], "nextCursor": "eyJpZCI6..." }, "requestId": "..." }
```
비동기 작업 접수 (`202 Accepted`):
```json
{ "success": true, "data": { "jobId": "0194f0c2-…-uuid", "status": "QUEUED" }, "requestId": "request-id" }
```
오류:
```json
{
  "success": false,
  "error": {
    "code": "NOT_FOUND",
    "message": "요청한 리소스를 찾을 수 없습니다.",
    "details": [ { "field": "patientId", "reason": "..." } ]
  },
  "requestId": "0f6c..."
}
```

**예외**: Health Check(`/health/*`)는 모니터링 도구 호환을 위해 봉투 없이 단순 상태 객체를 반환한다.
아래 2장 이후 예시의 `{ "data": ... }`는 위 봉투의 `data` 부분을 표기한 것이다.

### 1.3 공통 오류 코드

| HTTP | code | 상황 | 도입 |
|---|---|---|---|
| 400 | `VALIDATION_ERROR` | DTO 검증 실패(`details`에 필드·규칙만, 입력값 미포함) | STEP 02 |
| 401 | `UNAUTHORIZED` | 토큰 없음·만료·무효 | STEP 02(코드) / STEP 05(인증) |
| 403 | `FORBIDDEN` | 역할상 불가한 작업 | STEP 02(코드) / STEP 05 |
| 404 | `NOT_FOUND` | 리소스 없음 **또는 접근 범위 밖** (리소스별 세부 코드는 STEP 03에서 확정) | STEP 02 |
| 405 | `METHOD_NOT_ALLOWED` | 허용되지 않은 메서드 | STEP 02 |
| 408/504 | `REQUEST_TIMEOUT` | 처리 시간 초과 | STEP 02 |
| 413 | `PAYLOAD_TOO_LARGE` | 업로드·본문 크기 초과 | STEP 02 |
| 429 | `TOO_MANY_REQUESTS` | Rate limit 초과 (`Retry-After` 헤더) | STEP 02(코드) / STEP 05(제한) |
| 500 | `INTERNAL_SERVER_ERROR` | 처리되지 않은 오류(상세는 서버 로그에만) | STEP 02 |
| 503 | `SERVICE_UNAVAILABLE` | 의존 서비스 불가 | STEP 02 |
| 503 | `AI_SERVER_UNAVAILABLE` | AI 서버 불가(동기 AI 호출 시) | STEP 02(코드) |
| 403 | `CONSENT_REQUIRED` | 필요한 동의가 없거나 철회됨 | STEP 06 예정 |
| 409 | `INVALID_STATE` | 상태 전이 불가(예: APPROVED 기록 수정) | STEP 06 예정 |
| 422 | `UNPROCESSABLE` | 형식은 맞으나 처리 불가(예: 측정 품질 POOR) | STEP 09 예정 |

AI 단계 예약 코드(아직 발생시키지 않음): `POSE_DETECTION_FAILED`, `LOW_CONFIDENCE`, `INVALID_MOTION_SEQUENCE`, `MODEL_NOT_READY`, `TRANSCRIPTION_FAILED`, `RAG_RETRIEVAL_FAILED`, `AI_OUTPUT_VALIDATION_FAILED`

### 1.4 권한 표기

`@Public` 인증 불필요 · `P` PATIENT · `T` THERAPIST · `A` ADMIN · `PA` Platform Admin
범위: `(own)` 본인, `(assigned)` 배정 환자, `(org)` 소속 기관

### 1.5 STEP 03 확정 엔드포인트 계약 (구현 상태: **명세만**)

> 아래 표가 **기준**입니다. §2 상세 예시(STEP 01)와 경로·필드가 다르면 이 표를 따릅니다.
> 모든 업무 API는 STEP 05 이후 구현합니다. **현재 구현된 API는 Health(`/health/*`)뿐이며**, 인증 없이 환자 데이터를 반환하는 API는 없습니다.
> ID는 UUID, 시간은 ISO-8601 UTC입니다. DTO 타입은 `packages/shared-types`(patient.ts, assessment.ts, rehabilitation.ts, motion.ts, ai-job.ts, ai-result.ts)를 쓰며, Prisma 모델을 그대로 응답하지 않습니다(`passwordHash` 등 미노출).

범례 — 역할: P=PATIENT, T=THERAPIST, A=ADMIN · 범위: own=본인, asg=활성 CareAssignment 환자, org=소속 기관 · 페이지: C=커서(`cursor`, `limit`≤100) · 비동기: 202 + `{ jobId, status: "QUEUED" }` · Idem: `Idempotency-Key` 헤더 필수(✔)/권장(○)

| Method | Endpoint | 역할 · 범위 | Request (Params / Body) | Response (data) | 성공 | 주요 오류 | 페이지 | 비동기 | Idem | 구현 단계 |
|---|---|---|---|---|---|---|---|---|---|---|
| GET | `/patients` | T(asg) · A(org, 메타) | `?q&cursor&limit` | `CursorPage<PatientListItem>`(A: `PatientAdminView`) | 200 | 401, 403 | C | — | — | STEP 06 |
| GET | `/patients/:id` | P(own) · T(asg) | id | `PatientSummary` | 200 | 401, 404(범위 밖 포함) | — | — | — | STEP 06 |
| POST | `/patients` | T · A (org) | `CreatePatientRequest` | `PatientSummary` + 초대 정보 | 201 | 400, 409(patientCode 중복) | — | — | ○ | STEP 06 |
| PATCH | `/patients/:id` | P(own, 제한 필드) · T(asg) | `UpdatePatientRequest` | `PatientSummary` | 200 | 400, 404, 409 | — | — | — | STEP 06 |
| GET | `/therapists` | T · A (org) | `?cursor&limit` | `CursorPage<TherapistSummary>` | 200 | 401, 403 | C | — | — | STEP 06 |
| GET | `/therapists/:id` | T · A (org), P(담당 치료사만) | id | `TherapistSummary` | 200 | 404 | — | — | — | STEP 06 |
| POST | `/care-assignments` | A (org) | `CreateCareAssignmentRequest` | `CareAssignmentView` | 201 | 400, 404(다른 기관), 409(활성 중복) | — | — | — | STEP 05~06 |
| PATCH | `/care-assignments/:id/end` | A (org) | id | `CareAssignmentView`(ENDED) | 200 | 404, 409(이미 종료) | — | — | — | STEP 05~06 |
| POST | `/consents` | P(own) | `{ consentType, policyVersion }` | Consent | 201 | 400, 409(이미 GRANTED) | — | — | — | STEP 06 |
| GET | `/consents` | P(own) · T(asg, `?patientId`) · A(org, 메타) | `?patientId` | Consent[] (유형별 최신 + 이력) | 200 | 403, 404 | — | — | — | STEP 06 |
| POST | `/consents/:id/revoke` | P(own) | id | Consent(REVOKED) | 200 | 404, 409(이미 철회) | — | 연관 작업 취소는 비동기 | — | STEP 06 |
| POST | `/assessments` | P(own) · T(asg) | `CreateAssessmentRequest` (+ 랜드마크 요약) | `AssessmentView`(PENDING) | 201 | 400, 403(CAMERA 동의 없음), 413 | — | — | ✔ | STEP 09 |
| GET | `/assessments/:id` | P(own) · T(asg) | id | `AssessmentView` | 200 | 404 | — | — | — | STEP 09 |
| GET | `/patients/:id/assessments` | P(own) · T(asg) | `?type&from&to&cursor` | `CursorPage<AssessmentView>` | 200 | 404 | C | — | — | STEP 09 |
| POST | `/assessments/:id/analyze` | P(own) · T(asg) | id | `{ jobId, status }` | 202 | 404, 409(진행 중 작업 존재), 422(품질 미달), 503(AI 불가) | — | ✔ | ✔ | STEP 09 |
| POST | `/rehab/plans` | T(asg) | `CreateRehabPlanRequest` | `RehabPlanView`(DRAFT) | 201 | 400(범위 밖 값), 404 | — | — | ○ | STEP 06 |
| GET | `/rehab/plans/:id` | P(own) · T(asg) | id | `RehabPlanView` | 200 | 404 | — | — | — | STEP 06 |
| PATCH | `/rehab/plans/:id` | T(asg) | `UpdateRehabPlanRequest` (ACTIVE이면 `changeReason` 필수 → 새 버전) | `RehabPlanView` | 200 | 400, 404, 409(종료된 계획) | — | — | — | STEP 06 |
| POST | `/rehab/plans/:id/activate` | T(asg) | id | `RehabPlanView`(ACTIVE) | 200 | 404, 409(다른 ACTIVE 계획 존재), 422(시작일 없음) | — | — | — | STEP 06 |
| POST | `/motion/sessions` | P(own) | `CreateMotionSessionRequest` | `MotionSessionView`(CREATED) — 같은 키 재요청 시 기존 세션 반환 | 201/200 | 400, 403(CAMERA 동의 없음), 404 | — | — | ✔(body `idempotencyKey`) | STEP 10·13 |
| GET | `/motion/sessions/:id` | P(own) · T(asg) | id | `MotionSessionView` | 200 | 404 | — | — | — | STEP 10 |
| POST | `/motion/sessions/:id/complete` | P(own) | `CompleteMotionSessionRequest` | `MotionSessionView` + 재분석 `jobId` | 200 | 400, 404, 409(이미 종료 — 같은 내용 재전송은 200), 413 | — | 재분석 비동기 | ✔ | STEP 10·13 |
| POST | `/gait/analyze` | P(own) · T(asg) | `{ patientId, mediaAssetId }` | `{ jobId, status }` | 202 | 403(동의), 404, 409 | — | ✔ | ✔ | STEP 12 |
| GET | `/gait/results/:id` | P(own) · T(asg) | id | `GaitResultView` | 200 | 404 | — | — | — | STEP 12 |
| POST | `/consultations` | T(asg) | `{ patientId, startedAt?, recording?: { contentType, sizeBytes } }` | Consultation + 업로드 URL | 201 | 403(AUDIO_RECORDING 동의 없음), 404 | — | — | ○ | STEP 14 |
| POST | `/consultations/:id/transcribe` | T(asg) | id | `{ jobId, status }` | 202 | 404, 409(녹음 없음·진행 중) | — | ✔ | ✔ | STEP 14 |
| GET | `/consultations/:id` | T(asg) | id | Consultation + Transcript(최신 버전·세그먼트) | 200 | 404 | — | — | — | STEP 14 |
| POST | `/therapy-notes/generate` | T(asg) | `{ consultationId }` | `{ jobId, status }` (+ DRAFT note id) | 202 | 403(EXTERNAL_LLM_PROCESSING 동의), 409(원문 미확인), 429 | — | ✔ | ✔ | STEP 15 |
| GET | `/therapy-notes/:id` | T(asg) · P(own, APPROVED+공유분) | id | `TherapyNoteView` | 200 | 404 | — | — | — | STEP 15 |
| PATCH | `/therapy-notes/:id` | T(asg) | `UpdateTherapyNoteRequest` (DRAFT만. APPROVED 수정 요청은 새 버전 생성) | `TherapyNoteView` | 200 | 404, 409 | — | — | — | STEP 15 |
| POST | `/therapy-notes/:id/approve` | T(asg) | id | `TherapyNoteView`(APPROVED, 이전 버전 SUPERSEDED) | 200 | 404, 409(이미 승인·잘못된 상태) | — | — | — | STEP 15 |
| POST | `/knowledge/documents` | T (org) | `{ title, audience, sourceType, mediaAssetId? \| sourceUri? }` | KnowledgeDocument(DRAFT) | 201 | 400, 413 | — | — | ○ | STEP 16 |
| POST | `/knowledge/documents/:id/approve` | T (org) | id | KnowledgeDocument(APPROVED) | 200 | 404, 409 | — | — | — | STEP 16 |
| POST | `/knowledge/documents/:id/index` | T (org) | id | `{ jobId, status }` | 202 | 404, 409(미승인·진행 중) | — | ✔ | ✔ | STEP 16 |
| POST | `/ai/assistant/query` | P · T (org, own/asg 데이터만) | `{ question }` | `{ answerType, answer, citations[], blockedReason }` | 200 | 403(동의), 429, 503 | — | 동기(≤30s) | — | STEP 16~17 |
| GET | `/ai-jobs/:id` | 요청자 · T(asg) · A(org, 메타) | id | `AIJobView` | 200 | 404 | — | — | — | STEP 07 |
| POST | `/reports/generate` | T(asg) | `{ patientId, reportType, periodStart, periodEnd }` | `{ jobId, status }` | 202 | 404, 409, 429 | — | ✔ | ✔ | STEP 19 |
| GET | `/reports/:id` | T(asg) · P(own, APPROVED+공유분) | id | `AIReportView` | 200 | 404 | — | — | — | STEP 19 |
| POST | `/reports/:id/approve` | T(asg) | id | `AIReportView`(APPROVED) | 200 | 404, 409 | — | — | — | STEP 19 |

**HTTP 상태 코드 기준**: 400 입력 검증 실패(`VALIDATION_ERROR`) · 401 인증 없음·만료 · 403 역할·동의 불충족 · 404 없음 **또는 접근 범위 밖**(존재 여부 비노출) · 409 상태·중복 충돌(활성 배정 중복, 진행 중 작업, 승인된 기록 수정 등 — DB 유니크·트리거 오류를 매핑) · 422 형식은 맞지만 처리 불가(측정 품질 미달 등) · 429 요청 제한 · 500 내부 오류(상세 비노출) · 503 의존 서비스 불가.

**DB 오류 → API 오류 매핑(STEP 05~06 구현 예정)**: Prisma `P2002`(유니크) → 409 `CONFLICT` · `P2003`(FK, 교차 기관 포함) → 404 · CHECK 위반(`23514`) → 400 `VALIDATION_ERROR` · 트리거 `REMOVE_INVALID_STATE_TRANSITION` / `REMOVE_APPROVED_NOTE_IMMUTABLE` → 409.

---

## 2. REST API

> 아래 상세 예시는 STEP 01 초안입니다. 경로·필드가 §1.5와 다르면 §1.5를 따릅니다.

### 2.1 인증 (`/auth`)

| Method | Path | 권한 | 비동기 | 설명 |
|---|---|---|---|---|
| POST | `/auth/register` | @Public | — | 초대 코드 기반 가입 |
| POST | `/auth/login` | @Public | — | 로그인 |
| POST | `/auth/refresh` | 쿠키 | — | 토큰 회전 |
| POST | `/auth/logout` | 인증 | — | 로그아웃 |
| GET | `/auth/me` | 인증 | — | 내 정보·역할·기관 |

**POST /auth/register**
```json
// Request
{ "invitationCode": "RM-7KQ2-9XHD", "email": "demo.patient1@example.com",
  "password": "********", "displayName": "환자A", "consents": [ { "type": "VIDEO_ANALYSIS", "policyVersion": "2026-12" } ] }
// 201
{ "data": { "user": { "id": "usr_...", "role": "PATIENT", "organizationId": "org_..." }, "accessToken": "..." } }
```
오류: `INVITATION_INVALID`(400), `INVITATION_EXPIRED`(400), `EMAIL_TAKEN`(409), 비밀번호 정책 위반 `VALIDATION_ERROR`
- 비밀번호 정책: 10자 이상, 문자·숫자 포함, 유출 비밀번호 목록 상위 N개 차단(STEP 05).

**POST /auth/login**
```json
// Request
{ "email": "...", "password": "..." }
// 200 (+ Set-Cookie: rm_rt=...; HttpOnly; Secure; SameSite=Strict)
{ "data": { "accessToken": "...", "expiresIn": 900, "user": { "id": "...", "role": "THERAPIST", "organizationId": "..." } } }
```
오류: `INVALID_CREDENTIALS`(401, 계정 존재 여부 비노출), `ACCOUNT_LOCKED`(423 또는 401+code), `ACCOUNT_INACTIVE`(401)

**POST /auth/refresh** → 200 `{ accessToken, expiresIn }` + 새 쿠키. 오류: `REFRESH_INVALID`(401), 재사용 탐지 시 `REFRESH_REUSED`(401, 패밀리 폐기)
**POST /auth/logout** → 204, 쿠키 삭제·토큰 폐기

### 2.2 사용자·기관·배정 (ADMIN)

| Method | Path | 권한 | 설명 |
|---|---|---|---|
| POST | `/organizations` | PA | 기관 등록 |
| GET | `/organizations/:id` | A(org), PA | 기관 조회 |
| PATCH | `/organizations/:id` | A(org), PA | 기관 정보·설정 수정 |
| GET | `/admin/users` | A(org) | 사용자 목록(메타) `?role=&status=` |
| POST | `/admin/invitations` | A(org), T(환자 초대만) | 초대 코드 발급 `{role, patientId?, expiresInDays}` |
| PATCH | `/admin/users/:id/status` | A(org) | 활성/비활성 `{status, reason}` |
| PATCH | `/admin/users/:id/role` | A(org) | 역할 변경(감사 로그 필수) |
| GET | `/admin/care-assignments` | A(org) | 배정 목록 |
| POST | `/admin/care-assignments` | A(org) | 배정 `{therapistId, patientId, isPrimary}` |
| PATCH | `/admin/care-assignments/:id` | A(org) | 종료 `{status: "ENDED"}` |
| GET | `/admin/audit-logs` | A(org) | 감사 로그 `?actorUserId=&patientId=&action=&from=&to=` |
| GET | `/admin/ai-jobs` | A(org) | AI 작업 목록(메타) `?status=&type=` (E2) |
| POST | `/admin/ai-jobs/:id/retry` | A(org) | 실패 작업 재시도 (E2) |

### 2.3 환자 (`/patients`)

| Method | Path | 권한 | 설명 |
|---|---|---|---|
| GET | `/patients` | T(assigned), A(org: 메타 DTO) | 목록 `?q=&cursor=` |
| GET | `/patients/:id` | P(own), T(assigned) | 상세 |
| POST | `/patients` | T, A | 환자 등록 + 초대 코드 발급 |
| PATCH | `/patients/:id` | P(own: 제한 필드), T(assigned) | 수정 |
| GET | `/patients/me` | P | 내 프로필(담당 치료사 포함) |
| GET | `/patients/:id/timeline` | P(own), T(assigned) | 측정·운동·피드백 통합 타임라인 |

**POST /patients**
```json
// Request (THERAPIST)
{ "pseudonym": "환자A", "birthYear": 1968, "sex": "M", "focusAreas": ["SHOULDER_RIGHT"], "therapistMemo": "..." }
// 201
{ "data": { "patient": { "id": "pat_...", "pseudonym": "환자A", ... },
            "invitation": { "code": "RM-....", "expiresAt": "..." } } }
```
- THERAPIST가 생성하면 본인과의 `CareAssignment(ACTIVE, isPrimary=true)`가 자동 생성된다.
- 실명·연락처 필드는 DTO에 존재하지 않는다(whitelist로 거부).

**GET /patients (THERAPIST)** 항목:
```json
{ "id": "pat_...", "pseudonym": "환자A", "birthYear": 1968,
  "lastSessionAt": "...", "weeklyAdherence": 0.67, "pendingReviewCount": 1 }
```
`weeklyAdherence` = 이번 주 완료 세션 수 / 이번 주 계획된 세션 수 (계획 없으면 null)

### 2.4 동의 (`/consents`)

| Method | Path | 권한 | 설명 |
|---|---|---|---|
| GET | `/consents/me` | P | 내 동의 현황 |
| POST | `/consents` | P | 동의 `{type, policyVersion}` |
| POST | `/consents/:type/withdraw` | P | 철회 → 관련 진행 작업 취소, 원본 파일 삭제 트리거 |
| GET | `/patients/:id/consents` | T(assigned), A(org: 유형·상태) | 환자 동의 상태 |
| POST | `/me/deletion-request` | P | 개인정보·데이터 삭제 요청 → 30일 유예 |
| DELETE | `/me/deletion-request` | P | 유예 기간 내 취소 |

### 2.5 측정 (`/assessments`)

| Method | Path | 권한 | 비동기 | 설명 |
|---|---|---|---|---|
| POST | `/assessments` | P(own), T(assigned) | — | 측정 결과 저장 |
| POST | `/assessments/:id/analyze` | P(own), T(assigned) | 동기 (AI 서버 호출, timeout 5s) | 서버 재계산·지표 확정 |
| GET | `/assessments/:id` | P(own), T(assigned) | — | 측정 상세 + 직전 측정 비교 |
| GET | `/patients/:id/assessments` | P(own), T(assigned) | — | 측정 이력 `?view=&metricKey=` |

**POST /assessments** (동의 `VIDEO_ANALYSIS` 필요)
```json
{
  "patientId": "pat_...",
  "view": "FRONT",
  "capturedAt": "...",
  "device": { "width": 1280, "height": 720, "poseModel": "pose_landmarker_full", "avgFps": 24.1 },
  "cameraLevelConfirmed": true,
  "frames": {
    "count": 87, "validCount": 80,
    "representative": [[0.51,0.22,-0.1,0.99], "... 33 entries"],
    "aggregates": { "SHOULDER_TILT_DEG": { "mean": 1.8, "std": 0.4 }, "...": {} }
  },
  "landmarkSamples": "최대 90프레임 × 33 × 4 (서버 재계산용, 정밀도 소수 4자리)"
}
```
→ 201 `{ assessment: { id, status: "CREATED" } }`
오류: `CONSENT_REQUIRED`, `PAYLOAD_TOO_LARGE`(> 1MB)

**POST /assessments/:id/analyze** → 200
```json
{ "data": { "id": "asm_...", "status": "ANALYZED", "quality": "GOOD", "validFrameRatio": 0.92,
  "algorithmVersion": "posture-1.0.0",
  "metrics": [ { "metricKey": "SHOULDER_TILT_DEG", "side": "NONE", "mean": 1.7, "std": 0.4, "unit": "deg" } ],
  "comparison": { "previousAssessmentId": "asm_...", "deltas": { "SHOULDER_TILT_DEG": -0.6 } },
  "disclaimer": "참고용 측정값이며 의학적 진단이 아닙니다." } }
```
오류: `UNPROCESSABLE`(quality POOR → 저장 안 함, `details.reasons: ["LOW_VISIBILITY_LOWER_BODY"]`), `AI_SERVER_UNAVAILABLE`(503 — 클라이언트 계산값으로 임시 표시, 이후 재시도)

### 2.6 재활 계획 (`/rehab`)

| Method | Path | 권한 | 설명 |
|---|---|---|---|
| GET | `/rehab/templates` | T(org), P(계획 포함분) | 운동 템플릿 목록 |
| POST | `/rehab/templates` | T | 템플릿 생성 |
| PATCH | `/rehab/templates/:id` | T(org) | 수정(버전 증가) |
| GET | `/rehab/plans` | P(own), T(assigned) | 계획 목록 `?patientId=&status=` |
| GET | `/rehab/plans/:id` | P(own), T(assigned) | 계획 상세(항목 포함) |
| POST | `/rehab/plans` | T(assigned) | 계획 생성 |
| PATCH | `/rehab/plans/:id` | T(assigned) | 계획 수정(버전 증가, `changeReason` 필수) |
| GET | `/rehab/plans/:id/revisions` | T(assigned) | 변경 이력 |
| GET | `/rehab/today` | P | 오늘의 운동 목록·완료 여부 |
| POST | `/rehab/feedback` | T(assigned) | 피드백 `{motionSessionId? , rehabPlanId?, body}` |
| GET | `/rehab/feedback` | P(own), T(assigned) | 피드백 목록 |

**POST /rehab/plans**
```json
{
  "patientId": "pat_...",
  "title": "우측 어깨 재활 1단계",
  "startDate": "2027-01-04", "endDate": "2027-01-31",
  "status": "ACTIVE",
  "items": [
    { "exerciseTemplateId": "tpl_shoulder_abd", "sets": 3, "repsPerSet": 10, "restSec": 60,
      "daysOfWeek": [1,3,5], "angleOverride": { "targetAngle": 120 }, "instruction": "통증 없는 범위에서 천천히" }
  ]
}
```
오류: `PATIENT_NOT_FOUND`(범위 밖), `TEMPLATE_NOT_FOUND`, `INVALID_STATE`(환자에게 ACTIVE 계획 중복 — MVP 정책: 환자당 ACTIVE 계획 1개)

### 2.7 운동 세션 (`/motion`)

| Method | Path | 권한 | 비동기 | 설명 |
|---|---|---|---|---|
| POST | `/motion/sessions` | P(own) | — | 세션 시작 |
| POST | `/motion/sessions/:id/complete` | P(own) | 저장 동기 + 재분석 비동기 | 세션 완료 업로드 |
| POST | `/motion/sessions/:id/abandon` | P(own) | — | 중단 |
| GET | `/motion/sessions/:id` | P(own), T(assigned) | — | 세션 상세(반복 지표, 서버 분석 결과) |
| GET | `/patients/:id/motion/sessions` | P(own), T(assigned) | — | 세션 목록 `?from=&to=&templateId=` |
| GET | `/patients/:id/motion/progress` | P(own), T(assigned) | — | 템플릿별 ROM·횟수 추이 |

**POST /motion/sessions** (동의 `VIDEO_ANALYSIS` 필요)
```json
// Request
{ "rehabPlanItemId": "rpi_...", "client": { "poseModel": "pose_landmarker_lite", "userAgentClass": "mobile" } }
// 201
{ "data": { "sessionId": "mss_...", "templateSnapshot": { "motionType": "ELBOW_FLEXION", "view": "SIDE", "side": "RIGHT",
  "direction": "DECREASING", "startAngle": 160, "targetAngle": 60, "hysteresis": 10, "minRepMs": 800 },
  "target": { "sets": 3, "repsPerSet": 10 }, "planVersion": 2 } }
```
- `rehabPlanItemId` 없이 자유 운동 세션은 MVP 미지원.

**POST /motion/sessions/:id/complete**
```json
{
  "endedAt": "...",
  "clientRepCount": 28, "partialReps": 3, "avgFps": 22.7, "algorithmVersion": "motion-ts-1.0.0",
  "reps": [ { "setIndex": 0, "repIndex": 0, "startMs": 1200, "endMs": 3100, "minAngle": 58.2, "maxAngle": 158.9, "rom": 100.7, "reachedTarget": true } ],
  "series": { "hz": 10, "angle": [158.1, 157.9, "..."], "validMask": "base64 bitset" },
  "keypoints": null
}
```
→ 200 `{ session: { status: "COMPLETED" }, jobId: "job_..." }`
- 본문 최대 2MB. 초과 시 Presigned 업로드 경로 사용(E2).
- 오류: `INVALID_STATE`(이미 완료), `SESSION_NOT_FOUND`
- 재분석 완료 시 Socket `motion:analyzed` 및 `status = ANALYZED`, `serverRepCount`, `countDiscrepancy` 갱신.

### 2.8 보행 (`/gait`, E2)

| Method | Path | 권한 | 비동기 | 설명 |
|---|---|---|---|---|
| POST | `/gait/upload-url` | P(own), T(assigned) | — | Presigned PUT 발급 |
| POST | `/gait/analyze` | P(own), T(assigned) | **비동기** | 분석 작업 생성 |
| GET | `/gait/results/:id` | P(own), T(assigned) | — | 결과 조회 |
| GET | `/patients/:id/gait/results` | P(own), T(assigned) | — | 이력 |

**POST /gait/upload-url** `{ patientId, contentType: "video/mp4", sizeBytes }` → `{ uploadUrl, objectKey, expiresAt }` (5분, 200MB 제한, 허용 MIME만)
**POST /gait/analyze** `{ patientId, objectKey, walkingDirectionHint?: "LEFT_TO_RIGHT" }` → 202 `{ jobId }`
**GET /gait/results/:id** →
```json
{ "data": { "id": "gai_...", "quality": "GOOD", "validFrameRatio": 0.88, "stepCount": 8, "cadence": 104.2,
  "strideTime": { "mean": 1.15, "std": 0.06 }, "stepTime": { "left": 0.58, "right": 0.57 }, "symmetryIndex": 1.7,
  "rom": { "knee": { "left": 58.1, "right": 55.0 }, "ankle": { "left": 24.3, "right": 22.9 } },
  "series": { "hz": 15, "kneeLeft": [], "kneeRight": [], "heelStrikes": [ { "side": "LEFT", "t": 0.42 } ] },
  "limitations": ["카메라 보정이 없어 거리·속도는 산출하지 않습니다."] } }
```
(값은 형식 예시이며 실측값이 아님)
오류: `CONSENT_REQUIRED`, `OBJECT_NOT_FOUND`, 결과 `quality=INSUFFICIENT_DATA` 시 200 + 사유

### 2.9 상담 (`/consultations`)

| Method | Path | 권한 | 비동기 | 설명 |
|---|---|---|---|---|
| POST | `/consultations` | T(assigned) | — | 상담 생성 + 오디오 업로드 URL |
| POST | `/consultations/:id/transcribe` | T(assigned) | **비동기** | STT 작업 생성 |
| GET | `/consultations/:id` | T(assigned) | — | 상담 + Transcript + 관련 TherapyNote |
| PATCH | `/consultations/:id/transcript` | T(assigned) | — | 세그먼트 수정·화자 지정 |
| POST | `/consultations/:id/transcript/confirm` | T(assigned) | — | 원문 확인 완료 → 오디오 삭제 예약 |
| GET | `/patients/:id/consultations` | T(assigned) | — | 상담 목록 |

**POST /consultations** (환자 `AUDIO_RECORDING` 동의 필요)
```json
// Request
{ "patientId": "pat_...", "occurredAt": "...", "title": "2회차 상담",
  "audio": { "contentType": "audio/webm", "sizeBytes": 5242880, "durationSec": 612 } }
// 201
{ "data": { "consultationId": "cns_...", "upload": { "url": "...", "objectKey": "audio/...", "expiresAt": "..." } } }
```
**POST /consultations/:id/transcribe** (`Idempotency-Key` 권장) → 202 `{ jobId }`
오류: `CONSENT_REQUIRED`, `AUDIO_NOT_UPLOADED`(409), `PAYLOAD_TOO_LARGE`

**GET /consultations/:id** 응답의 transcript:
```json
{ "transcript": { "id": "trs_...", "sttModel": "faster-whisper-<size>", "confirmed": false,
  "segments": [ { "id": "s1", "start": 0.0, "end": 4.2, "text": "...", "speaker": "UNKNOWN", "confidence": -0.31, "edited": false } ] } }
```

### 2.10 치료 기록 (`/therapy-notes`)

| Method | Path | 권한 | 비동기 | 설명 |
|---|---|---|---|---|
| POST | `/therapy-notes/generate` | T(assigned) | **비동기** | SOAP 초안 생성 |
| POST | `/therapy-notes` | T(assigned) | — | 수동 작성(DRAFT) |
| GET | `/therapy-notes/:id` | T(assigned), P(own: APPROVED+shared) | — | 조회 |
| PATCH | `/therapy-notes/:id` | T(assigned) | — | DRAFT 편집(`workingContent`) |
| POST | `/therapy-notes/:id/approve` | T(assigned) | — | 승인 |
| POST | `/therapy-notes/:id/amend` | T(assigned) | — | 승인본 정정(새 AMENDMENT DRAFT 생성) |
| POST | `/therapy-notes/:id/share` | T(assigned) | — | 환자 공유 on/off |
| GET | `/therapy-notes/review-queue` | T | — | 검토 대기(DRAFT) 목록 |
| DELETE | `/therapy-notes/:id` | T(작성자, DRAFT만) | — | 초안 삭제 |

**POST /therapy-notes/generate** (동의 `EXTERNAL_LLM_PROCESSING` 필요, Transcript `confirmed=true` 필요)
```json
{ "consultationId": "cns_...", "includeMeasurements": true }
```
→ 202 `{ jobId, therapyNoteId }` (note는 `DRAFT`, 내용은 작업 완료 시 채워짐)
오류: `TRANSCRIPT_NOT_CONFIRMED`(409), `CONSENT_REQUIRED`, `TOO_MANY_REQUESTS`

**GET /therapy-notes/:id** (THERAPIST)
```json
{ "data": {
  "id": "tnt_...", "status": "DRAFT", "kind": "ORIGINAL",
  "aiDraft": {
    "subjective": { "items": [ { "text": "...", "evidence": ["s3","s4"] } ] },
    "objective": { "items": [ { "text": "...", "evidence": ["s7"] }, { "text": "최근 세션 평균 ROM ...", "source": "MEASUREMENT", "ref": "mss_..." } ] },
    "assessment": { "items": null },
    "plan": { "items": [ { "text": "...", "evidence": ["s12"] } ] },
    "unclearPoints": ["..."]
  },
  "workingContent": { "...": "치료사 편집본" },
  "validationWarnings": [ { "section": "assessment", "removedText": "...", "reason": "NO_EVIDENCE" } ],
  "generation": { "llmModel": "...", "promptVersion": "soap_v1", "jobId": "job_..." },
  "labels": { "aiGenerated": true } } }
```
**PATCH /therapy-notes/:id** `{ workingContent: {...} }` — `status=APPROVED`이면 409 `INVALID_STATE`
**POST /therapy-notes/:id/approve** `{ content: {...}, shareWithPatient: false }` → `approvedContent` 고정, `status=APPROVED`, AuditLog `APPROVE`. (E2) LangGraph resume 호출.

### 2.11 지식 문서 (`/knowledge`, E2)

| Method | Path | 권한 | 비동기 | 설명 |
|---|---|---|---|---|
| POST | `/knowledge/documents` | T | — | 메타 생성 + 업로드 URL |
| POST | `/knowledge/documents/:id/submit` | T | — | 업로드 완료 → `PENDING_REVIEW` |
| POST | `/knowledge/documents/:id/approve` | T(org) | **비동기** (인덱싱) | 승인 → ingestion job |
| POST | `/knowledge/documents/:id/reject` | T(org) | — | 반려 |
| POST | `/knowledge/documents/:id/archive` | T(org) | — | 보관 → 벡터 삭제 |
| GET | `/knowledge/documents` | T(org), A(org: 메타) | — | 목록 |

### 2.12 AI 어시스턴트 (`/ai/assistant`, E2)

**POST /ai/assistant/query** — P, T / 동기(timeout 30s) / Rate limit 20/hour/user
```json
// Request
{ "question": "어깨 외전 운동할 때 주의할 점이 있나요?", "conversationId": null }
// 200
{ "data": {
  "answerType": "GROUNDED",            // GROUNDED | NO_ANSWER | BLOCKED | DATA
  "answer": "승인된 자료에 따르면 ... [1]",
  "citations": [ { "index": 1, "documentId": "kdc_...", "title": "...", "page": 3, "chunkId": "..." } ],
  "blockedReason": null,               // DIAGNOSIS_REQUEST | PRESCRIPTION_REQUEST | OUT_OF_SCOPE
  "disclaimer": "의학적 판단은 담당 치료사와 상의하세요." } }
```
오류: `CONSENT_REQUIRED`(외부 LLM), `AI_SERVER_UNAVAILABLE`, `TOO_MANY_REQUESTS`

### 2.13 리포트 (`/reports`, E2)

| Method | Path | 권한 | 비동기 | 설명 |
|---|---|---|---|---|
| POST | `/reports/generate` | T(assigned) | **비동기** | `{patientId, type, periodStart, periodEnd, includeNarrative}` → 202 |
| GET | `/reports/:id` | T(assigned), P(own: REVIEWED+shared) | — | 리포트 조회 |
| POST | `/reports/:id/review` | T(assigned) | — | 검토 완료·공유 설정 |
| GET | `/reports/:id/pdf` | T(assigned), P(조건부) | — | 5분 유효 다운로드 URL |

### 2.14 AI 작업 (`/ai-jobs`)

**GET /ai-jobs/:id** — 요청자, 배정 THERAPIST(환자 관련), ADMIN(메타)
```json
{ "data": { "id": "job_...", "type": "TRANSCRIPTION", "status": "RUNNING", "progress": 40,
  "target": { "type": "Consultation", "id": "cns_..." },
  "createdAt": "...", "startedAt": "...", "finishedAt": null,
  "error": null } }
```
`error`: `{ code: "AI_LLM_TIMEOUT", retryable: true }` — 내부 메시지·스택은 노출하지 않음.

### 2.15 알림 (`/notifications`)

| Method | Path | 권한 | 설명 |
|---|---|---|---|
| GET | `/notifications` | 인증 | 목록 `?unread=true` |
| POST | `/notifications/:id/read` | 인증(own) | 읽음 |
| POST | `/notifications/read-all` | 인증 | 모두 읽음 |

### 2.16 대시보드 (`/dashboard`)

| Method | Path | 권한 | 설명 |
|---|---|---|---|
| GET | `/dashboard/therapist` | T | 담당 환자 수, 7일 활동 환자 수, 검토 대기 수, 최근 활동 |
| GET | `/dashboard/patient` | P | 오늘의 운동, 이번 주 진행, 최근 피드백 |
| GET | `/dashboard/admin` | A | 사용자 수(역할별), 활성 배정 수, AI 작업 상태 요약 |

---

## 3. Socket.IO 이벤트

### 3.1 연결

- URL: `wss://<host>/ws` (Socket.IO path `/ws`), namespace `/realtime`
- 핸드셰이크: `auth: { token: <accessToken> }` → Gateway에서 JWT 검증, 실패 시 `connect_error` (`UNAUTHORIZED`)
- 연결 시 자동 참여 룸: `user:{userId}`
- 토큰 만료: 서버가 `auth:expired` 송신 → 클라이언트가 토큰 갱신 후 재연결
- 멀티 인스턴스 대비 Redis Adapter 사용

### 3.2 룸 정책

| 룸 | 참여 조건 | 용도 |
|---|---|---|
| `user:{userId}` | 본인 자동 | 알림, 본인 요청 작업 상태 |
| `session:{sessionId}` | 세션 소유 환자, 배정 치료사(관찰, E2) | 운동 세션 상태 |
| `job:{jobId}` | 작업 조회 권한 보유자 | AI 작업 진행 |

룸 참여 요청은 REST와 동일한 Scope 검증을 거친다.

### 3.3 이벤트 목록

| 방향 | 이벤트 | Payload | 설명 |
|---|---|---|---|
| C→S | `motion:join` | `{ sessionId }` | 세션 룸 참여 (ack: `{ ok, error? }`) |
| C→S | `motion:state` | `{ sessionId, state: "READY"\|"ACTIVE"\|"PAUSED"\|"RESTING", setIndex, t }` | 세션 상태 변경 보고 |
| C→S | `motion:progress` | `{ sessionId, setIndex, repCount, lastRep: { rom, reachedTarget, durationMs }, t }` | **반복 완료 시마다** 요약 전송(프레임 단위 전송 금지). 서버는 rate limit(≤ 5/s) |
| C→S | `motion:leave` | `{ sessionId }` | 룸 퇴장 |
| S→C | `motion:progress` | 위와 동일 + `patientId` | (E2) 관찰 중인 치료사에게 중계 |
| S→C | `motion:analyzed` | `{ sessionId, serverRepCount, countDiscrepancy }` | 서버 재분석 완료 |
| C→S | `job:subscribe` | `{ jobId }` | 작업 룸 참여 |
| S→C | `job:progress` | `{ jobId, status, progress, stage? }` | 상태·진행률 |
| S→C | `job:completed` | `{ jobId, type, result: { targetType, targetId } }` | 완료(결과 본문 미포함, REST로 조회) |
| S→C | `job:failed` | `{ jobId, errorCode, retryable }` | 실패 |
| S→C | `notification:new` | `{ id, type, title, linkPath }` | 알림 |
| S→C | `auth:expired` | `{}` | 토큰 만료 안내 |

이벤트 타입은 `packages/shared-types/src/socket-events.ts`에 정의해 프론트·백엔드가 공유한다.

---

## 4. AI 내부 API (FastAPI, `/internal/v1`)

### 4.1 공통

| 항목 | 규약 |
|---|---|
| 노출 | Docker 내부 네트워크 전용. Nginx 라우팅 없음 |
| 인증 | `Authorization: Bearer <service-jwt>` (iss=`remove-api`, aud=`remove-ai`, exp ≤ 60s) + claim `ctx`(authContext) |
| 추적 | `X-Request-Id` 전파 |
| 형식 | JSON, 필드명 **camelCase** (STEP 03 확정 — 데이터 계약은 [15-ai-data-contract.md](15-ai-data-contract.md)와 `contracts.py`가 기준. 아래 §4.3 예시의 snake_case 표기는 STEP 01 초안) |
| 오류 | `{ "error": { "code": "AI_INPUT_INVALID", "message": "...", "retryable": false } }` |
| 버전 | 응답에 `algorithm_version` 또는 `model_version` 필수 |

| HTTP | code | retryable |
|---|---|---|
| 400 | `AI_INPUT_INVALID` | false |
| 401/403 | `AI_AUTH_INVALID`, `AI_SCOPE_VIOLATION` | false |
| 422 | `AI_INSUFFICIENT_DATA` | false |
| 500 | `AI_INTERNAL` | true |
| 503 | `AI_MODEL_NOT_READY`, `AI_UPSTREAM_UNAVAILABLE` | true |
| 504 | `AI_LLM_TIMEOUT` | true |

### 4.2 엔드포인트

| Method | Path | 호출 주체 | 처리 시간 | 단계 |
|---|---|---|---|---|
| GET | `/health/live`, `/health/ready` | Docker/NestJS | 즉시 | STEP 02 (구현됨) |
| POST | `/internal/v1/posture/analyze` | NestJS (동기) | < 1s | STEP 09 |
| POST | `/internal/v1/motion/analyze` | Worker | < 3s | STEP 10 |
| POST | `/internal/v1/motion/classify` | Worker | < 1s | STEP 11 |
| POST | `/internal/v1/motion/reference` | NestJS (템플릿 기준 동작 생성) | < 1s | STEP 10 |
| POST | `/internal/v1/gait/analyze` | Worker | 수십 초~ | STEP 12 |
| POST | `/internal/v1/speech/transcribe` | Worker | 오디오 비례 | STEP 14 |
| POST | `/internal/v1/notes/soap` | Worker | 5~30s | STEP 15 (→ STEP 17 워크플로우) |
| POST | `/internal/v1/knowledge/ingest` | Worker | 문서 비례 | STEP 16 |
| DELETE | `/internal/v1/knowledge/documents/{id}` | NestJS | < 1s | STEP 16 |
| POST | `/internal/v1/assistant/query` | NestJS (동기) | 2~10s | STEP 16/17 |
| POST | `/internal/v1/workflows/{thread_id}/resume` | NestJS | < 1s | STEP 17 |
| POST | `/internal/v1/reports/narrative` | Worker | 5~20s | STEP 19 |

### 4.3 주요 요청·응답

**POST /internal/v1/posture/analyze**
```json
// Request
{ "view": "FRONT", "image_size": [1280, 720],
  "frames": [ { "t": 0, "lm": [[0.51, 0.22, -0.10, 0.99], "..."] } ],
  "params": { "visibility_threshold": 0.6 } }
// 200
{ "algorithm_version": "posture-1.0.0", "quality": "GOOD", "valid_frame_ratio": 0.92,
  "metrics": [ { "key": "SHOULDER_TILT_DEG", "side": "NONE", "mean": 1.7, "std": 0.4, "min": 1.0, "max": 2.5, "valid_frames": 80, "unit": "deg" } ],
  "unavailable": [ { "key": "KNEE_ANGLE_DEG", "reason": "LOW_VISIBILITY" } ] }
```

**POST /internal/v1/motion/analyze**
```json
// Request
{ "template": { "motion_type": "ELBOW_FLEXION", "direction": "DECREASING", "start_angle": 160, "target_angle": 60,
                "hysteresis": 10, "min_rep_ms": 800, "reference_sequence": null },
  "series": { "hz": 10, "angle": [], "valid_mask": [] },
  "client_reps": [ { "start_ms": 1200, "end_ms": 3100 } ] }
// 200
{ "algorithm_version": "motion-py-1.0.0",
  "rep_count": 28, "partial_reps": 3,
  "reps": [ { "set_index": 0, "rep_index": 0, "start_ms": 1200, "end_ms": 3100, "min_angle": 58.0, "max_angle": 159.0, "rom": 101.0, "reached_target": true, "dtw_similarity": null } ],
  "summary": { "rom_mean": 0, "rom_std": 0, "duration_mean_ms": 0 },
  "client_agreement": { "count_diff": 0, "boundary_mae_ms": 0 } }
```

**POST /internal/v1/gait/analyze**
```json
// Request
{ "video_url": "<presigned GET>", "direction_hint": null, "target_fps": 30 }
// 200
{ "algorithm_version": "gait-1.0.0", "quality": "GOOD", "valid_frame_ratio": 0.88,
  "events": [ { "side": "LEFT", "type": "HEEL_STRIKE", "t": 0.42 } ],
  "metrics": { "step_count": 0, "cadence": 0, "stride_time_mean": 0, "stride_time_std": 0,
               "step_time_left": 0, "step_time_right": 0, "symmetry_index": 0,
               "knee_rom_left": 0, "knee_rom_right": 0, "ankle_rom_left": 0, "ankle_rom_right": 0 },
  "series": { "hz": 15, "knee_left": [], "knee_right": [], "ankle_left": [], "ankle_right": [] },
  "processing_ms": 0 }
```
- NestJS는 응답 수신 후 원본 객체 삭제를 수행한다(AI 서버는 삭제 권한 없음).

**POST /internal/v1/speech/transcribe**
```json
// Request
{ "audio_url": "<presigned GET>", "language": "ko", "vocabulary_hint": ["외전", "굴곡", "가동범위"] }
// 200
{ "model_version": "faster-whisper-<size>-int8", "duration_sec": 612.4, "processing_ms": 0,
  "segments": [ { "id": "s1", "start": 0.0, "end": 4.2, "text": "...", "avg_logprob": -0.31, "no_speech_prob": 0.01 } ] }
```

**POST /internal/v1/notes/soap**
```json
// Request
{ "segments": [ { "id": "s1", "speaker": "THERAPIST", "text": "..." } ],
  "measurements": { "recent_sessions": [ { "ref": "mss_...", "motion_type": "ELBOW_FLEXION", "rom_mean": 0 } ] },
  "options": { "prompt_version": "soap_v1" } }
// 200
{ "model_version": "<llm-model-id>", "prompt_version": "soap_v1",
  "draft": { "subjective": {}, "objective": {}, "assessment": { "items": null }, "plan": {}, "unclear_points": [] },
  "validation_warnings": [ { "section": "assessment", "removed_text": "...", "reason": "NO_EVIDENCE" } ],
  "usage": { "input_tokens": 0, "output_tokens": 0, "cost_estimate_usd": 0 },
  "thread_id": "tnt_..." }
```
- `ctx.purpose`가 `THERAPY_NOTE_GENERATION`이 아니면 403 `AI_SCOPE_VIOLATION`.

**POST /internal/v1/assistant/query**
```json
// Request (authContext는 service JWT의 ctx claim)
{ "question": "...", "allowed_data": { "my_plan": { "...": "NestJS가 인가 후 첨부한 요약" } } }
// 200
{ "answer_type": "GROUNDED", "answer": "...", "citations": [ { "index": 1, "document_id": "...", "chunk_id": "...", "page": 3, "score": 0.82 } ],
  "blocked_reason": null, "route": "KNOWLEDGE", "trace_id": "..." }
```

---

## 5. 상태 전이 요약

```mermaid
stateDiagram-v2
    direction LR
    state AIJob {
        [*] --> QUEUED
        QUEUED --> RUNNING
        RUNNING --> SUCCEEDED
        RUNNING --> FAILED
        FAILED --> QUEUED: retry (ADMIN/자동)
        QUEUED --> CANCELLED: 동의 철회 등
    }
    state TherapyNote {
        [*] --> DRAFT
        DRAFT --> PENDING_REVIEW: 검토 요청
        PENDING_REVIEW --> APPROVED: approve (승인자·시각 필수)
        PENDING_REVIEW --> REJECTED
        APPROVED --> SUPERSEDED: 새 버전 승인 시
        note right of APPROVED: 내용 변경·삭제 불가(DB 트리거)
    }
    state MotionSession {
        [*] --> CREATED
        CREATED --> IN_PROGRESS
        IN_PROGRESS --> COMPLETED
        IN_PROGRESS --> FAILED
        IN_PROGRESS --> CANCELLED
        CREATED --> CANCELLED
        CREATED --> FAILED
    }
```

---

> **STEP 05 구현 반영**: 인증·세션·권한 API의 실제 명세는 [24-auth-api-specification.md](24-auth-api-specification.md)를 따른다(Cookie 기반 인증 — Bearer 미사용, CSRF 헤더 필요, 오류 코드 AUTH_*). 이 문서의 인증 관련 초안과 다른 부분은 24번 문서가 우선한다.
