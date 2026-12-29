# 31. 환자 관리 · 재활 API 명세 (STEP 06)

- Base: `/api/v1` · Swagger: `http://localhost:4000/api/docs` (STEP 06 태그 12개, 전체 108개 작업)
- 인증: HttpOnly Cookie(`remove_at`). Bearer 방식 없음. 모든 API는 기본 보호(`@Public` 제외), 매 요청 세션·사용자·Membership 재검증.
- CSRF: POST·PATCH·DELETE는 Origin 확인 + `x-csrf-token`(= `remove_csrf` Cookie) 필수.
- 응답: `{ success: true, data, requestId }` / 오류 `{ success: false, error: { code, message, details? }, requestId }`.
- 환자 리소스의 없음·다른 기관·비담당·권한 없음은 존재 여부를 숨기기 위해 **404 `RESOURCE_NOT_FOUND`**(+ `ACCESS_DENIED` 감사 로그). 역할 자체가 맞지 않으면 403 `AUTH_ROLE_FORBIDDEN`.
- 예시 수치는 API 검증용 가상 데이터이며 실제 치료 계획이 아니다.

## 1. 환자 CRM

| Method | Endpoint | 권한 | 설명 |
|---|---|---|---|
| GET | `/patients/me` | PATIENT | 본인 상세(SELF). STEP 05 호환(`id`, `therapists`) |
| GET | `/patients` | THERAPIST · ADMIN | 역할별 목록. THERAPIST: 담당 환자 `PatientListEntry`(활성 프로그램 수·최근 활동), ADMIN: `PatientOperationalEntry`(임상 정보 없음). `search`·`status`·`planStatus`(THERAPIST)·`sortBy`(registeredAt/patientCode/displayName)·`sortOrder`·`page`·`limit`(≤100) |
| POST | `/patients` | ADMIN | 환자 등록 초대 `{ email, displayName, patientCode, birthYear? }` |
| GET | `/patients/invitations` | ADMIN | 대기 중 환자 초대 |
| POST | `/patients/invitations/:id/revoke` | ADMIN | 초대 취소 |
| GET | `/patients/:patientId` | THERAPIST(담당) · PATIENT(본인) | CLINICAL / SELF 상세. ADMIN은 404(STEP 05 정책 유지) |
| GET | `/patients/:patientId/operational` | ADMIN | 운영 최소 정보(계정 상태·배정 이력 수) |
| PATCH | `/patients/:patientId` | ADMIN | 표시 이름·환자 코드·출생연도만 |
| PATCH | `/patients/:patientId/status` | ADMIN | `ACTIVE`·`ON_HOLD`·`DISCHARGED`·`ARCHIVED` (+`reasonCode`) |
| GET | `/patients/:patientId/timeline` | 역할별 범위 | `before`(커서)·`limit`(≤100) |
| GET | `/patients/:patientId/assessments` | PATIENT(본인)·THERAPIST(담당) | STEP 05 AI 측정 기록 메타데이터(호환 유지) |
| GET | `/therapists/me/patients` | THERAPIST | STEP 05 간단 목록(호환 유지) |
| GET | `/patients/:patientId/analyses` | THERAPIST·PATIENT | AI 분석 조회 경계 — 현재 `{ integrationStatus: 'NOT_CONNECTED', items: [] }` |
| GET/POST | `/patients/me/consents`, `/patients/me/consents/:type/revoke`, `/patients/:id/consents` | PATIENT / THERAPIST | 기능별 동의·철회·조회 |

## 2. 담당 관계

| Method | Endpoint | 권한 | 설명 |
|---|---|---|---|
| GET | `/therapists` | ADMIN | 배정 가능한 치료사(계정 상태·담당 수) |
| GET | `/patients/:patientId/assignments` | ADMIN · THERAPIST(담당) | 이력(종료 포함) |
| POST | `/patients/:patientId/assignments` | ADMIN | `{ therapistId, replaceAssignmentId? }` — 변경은 한 트랜잭션 |
| PATCH | `/patients/:patientId/assignments/:assignmentId/end` | ADMIN | `{ reasonCode? }` |

## 3. 평가 · 목표

| Method | Endpoint | 권한 | 설명 |
|---|---|---|---|
| GET | `/patients/:patientId/clinical-assessments` | THERAPIST(담당) · PATIENT(본인: 공개·완료만, 내부 메모 제외) | |
| POST | `/patients/:patientId/clinical-assessments` | THERAPIST(담당) | DRAFT 생성 |
| GET | `/clinical-assessments/:id` | 위와 동일 | |
| PATCH | `/clinical-assessments/:id` | 작성 치료사 | DRAFT만, `revision` 필수 |
| POST | `/clinical-assessments/:id/finalize` | 작성 치료사 | 수정본이면 원본 SUPERSEDED |
| POST | `/clinical-assessments/:id/revise` | THERAPIST(담당) | 완료 기록의 수정본(원본 보존) |
| GET | `/patients/:patientId/goals` | THERAPIST(담당) · PATIENT(공개만) | |
| POST | `/patients/:patientId/goals` | THERAPIST(담당) | |
| PATCH | `/rehab-goals/:id`, `/rehab-goals/:id/status` | THERAPIST(담당) | `revision` 필수, ACHIEVED는 치료사 검토 값 |

> 경로 조정: 치료사 평가는 STEP 05의 `/patients/:id/assessments`(AI 측정 기록) 호환을 위해 `/clinical-assessments`로 분리했다.

## 4. 재활 프로그램 · 템플릿

| Method | Endpoint | 권한 | 설명 |
|---|---|---|---|
| GET | `/patients/me/rehab-plans` | PATIENT | 본인 계획(DRAFT 제외, 조회 전용) |
| GET | `/patients/:patientId/rehab-plans` | THERAPIST(담당) | 요약 목록 |
| POST | `/patients/:patientId/rehab-plans` | THERAPIST(담당) | DRAFT 생성 |
| POST | `/patients/:patientId/rehab-plans/from-template` | THERAPIST(담당) | 템플릿 항목 복사 DRAFT |
| GET | `/rehab-plans/:planId` | THERAPIST(담당) · PATIENT(본인, DRAFT 제외) | `allowedTransitions`, 일정 요약 |
| PATCH | `/rehab-plans/:planId` | THERAPIST(담당) | `revision` 필수, ACTIVE/PAUSED는 `changeReason` 필수 → v+1 |
| POST | `/rehab-plans/:planId/{activate,pause,resume,complete,cancel}` | THERAPIST(담당) | `{ revision, reason? }` |
| GET | `/rehab-plans/:planId/versions` | THERAPIST(담당) | 버전 스냅샷 |
| POST | `/rehab-plans/:planId/exercises` | THERAPIST(담당) | `{ revision, changeReason?, exercise }` |
| PATCH | `/rehab-plans/:planId/exercises/reorder` | THERAPIST(담당) | `{ revision, itemIds[] }` |
| PATCH | `/rehab-plans/:planId/exercises/:itemId` | THERAPIST(담당) | `{ revision, changeReason?, changes }` |
| DELETE | `/rehab-plans/:planId/exercises/:itemId?revision=` | THERAPIST(담당) | 현재 계획에서 제거(과거 버전·기록 보존) |
| GET/POST/PATCH | `/rehab-plan-templates`, `/:id`, `/:id/duplicate`, `/:id/archive` | THERAPIST | 수정·보관은 작성자만 |

요청 예시(가상 값):

```json
{
  "title": "데모 재활 프로그램 A",
  "description": "포트폴리오용 합성 재활 계획",
  "startDate": "2027-01-04",
  "endDate": "2027-01-31",
  "exercises": [{ "exerciseVersionId": "exercise-version-id", "orderIndex": 0, "targetSets": 2, "targetRepetitions": 5, "scheduleDays": [1, 3, 5] }]
}
```

## 5. 운동 라이브러리

| Method | Endpoint | 권한 | 설명 |
|---|---|---|---|
| GET | `/exercises` | THERAPIST | `keyword`·`category`·`bodyRegion`·`equipment`·`status`·`page`·`limit` |
| GET | `/exercises/:id`, `/exercises/:id/versions` | THERAPIST | 현재 발행본 + DRAFT, 버전 이력 |
| POST | `/exercises` | THERAPIST | DRAFT v1 |
| PATCH | `/exercises/:id` | THERAPIST | DRAFT에 반영(없으면 새 버전) |
| POST | `/exercises/:id/publish`, `/archive` | THERAPIST | |

## 6. 일정 · 수행 · 자기보고 · 피드백 · 진행률

| Method | Endpoint | 권한 | 설명 |
|---|---|---|---|
| GET | `/patients/me/schedules/today` | PATIENT | `state`: HAS_SCHEDULE / NO_SCHEDULE_TODAY / WAITING_FOR_PLAN |
| GET | `/patients/me/schedules`, `/patients/:id/schedules` | PATIENT / THERAPIST(담당) | `from`·`to`(≤92일) |
| POST | `/exercise-schedules/:id/skip` | PATIENT | 오늘·지난 미수행 일정만, 멱등 |
| POST | `/exercise-sessions/start` | PATIENT | `{ exerciseScheduleId, clientRequestId }` |
| GET | `/exercise-sessions/:id` | PATIENT(본인)·THERAPIST(담당) | 수행 당시 목표 포함 |
| POST | `/exercise-sessions/:id/performances` | PATIENT | `{ rehabPlanItemId, completedSets?, completedRepetitions?, durationSeconds?, completionStatus, clientRequestId }` |
| POST | `/exercise-sessions/:id/complete`, `/abort` | PATIENT | 중단: `{ reason?, discomfortScore?, requestsTherapistReview?, clientRequestId }` |
| GET | `/patients/me/exercise-sessions`, `/patients/:id/exercise-sessions` | PATIENT / THERAPIST(담당) | ADMIN 불가 |
| POST/GET | `/patients/me/check-ins` | PATIENT | 자기보고(0~10 / 1~5 / 메모), 멱등 |
| GET | `/patients/:id/check-ins`, POST `/check-ins/:id/acknowledge` | THERAPIST(담당) | |
| GET | `/patients/me/feedback` | PATIENT | 공개된 피드백만 |
| GET/POST | `/patients/:id/feedback` | THERAPIST(담당) | 초안·내부 기록 포함 |
| PATCH | `/feedback/:id`, POST `/feedback/:id/publish` | 작성 치료사 | 공개 후 수정 불가, 내부 기록 공개 불가 |
| GET | `/patients/me/progress`, `/patients/:id/progress` | PATIENT / THERAPIST(담당) | 이행률·일별·오늘·최근 세션·공개 피드백 |
| GET | `/therapists/me/dashboard` | THERAPIST | 담당 환자 범위 집계 |
| GET | `/organizations/:organizationId/operational-summary` | ADMIN(+OrganizationGuard) | 인원·배정 현황만 |

## 7. 오류 코드(STEP 06 추가, 기존 코드 재사용 포함)

| 코드 | HTTP | 의미 |
|---|---|---|
| `RESOURCE_NOT_FOUND` | 404 | 환자·계획·세션 등 없음/권한 없음(PATIENT_NOT_FOUND·PATIENT_ACCESS_DENIED·REHAB_PLAN_NOT_FOUND·EXERCISE_SCHEDULE_NOT_FOUND 역할) |
| `VALIDATION_ERROR` | 400 | DTO·날짜·목표값 검증 실패(허용되지 않은 필드 포함) |
| `PATIENT_INACTIVE` | 409 | 관리 상태상 허용되지 않는 작업 |
| `PATIENT_CODE_TAKEN` | 409 | 환자 코드 중복 |
| `CARE_ASSIGNMENT_EXISTS` | 409 | 이미 활성 담당 |
| `CARE_ASSIGNMENT_INVALID` | 422 | 다른 기관·비활성 치료사, 비활성 환자 계정, 잘못된 교체 대상 |
| `REHAB_PLAN_INVALID_TRANSITION` | 409 | 허용되지 않은 상태 전환·진행 중 계획 중복 |
| `REHAB_PLAN_VERSION_CONFLICT` | 409 | revision 불일치(동시 수정) |
| `REHAB_PLAN_NOT_READY` | 422 | 활성화 조건 미충족(details에 항목별 사유) |
| `EXERCISE_NOT_AVAILABLE` | 422 | 발행되지 않았거나 보관·다른 기관 운동 버전 |
| `EXERCISE_SCHEDULE_NOT_AVAILABLE` | 409 | 오늘 아님·계획 비활성·이미 종료된 일정 |
| `EXERCISE_SESSION_INVALID` | 422 | 세션에 없는 항목, 기록 없는 완료 등 |
| `EXERCISE_SESSION_ALREADY_COMPLETED` | 409 | 종료된 세션 변경 |
| `EXERCISE_DUPLICATE_REQUEST` | 409 | 같은 멱등성 키로 다른 대상 요청 |
| `RESOURCE_CONFLICT` | 409 | revision 불일치(평가·목표·피드백·템플릿) |
| `INVALID_STATE_TRANSITION` | 409 | 완료된 평가 수정, 진행 중 프로그램이 있는 환자 보관 등 |
| `CONSENT_REQUIRED` | 403 | 기능별 동의 없음(분석 컨텍스트 생성 시) |
