# 24. 인증·권한 API 명세 (STEP 05)

> Base: `/api/v1` · Swagger: `http://localhost:4000/api/docs` (`SWAGGER_ENABLED`, production 기본 false)
> 인증: HttpOnly Cookie(`remove_at`) — **Bearer 토큰 방식은 사용하지 않는다**.
> CSRF: POST·PATCH·PUT·DELETE는 허용 Origin + `X-CSRF-Token`(= `remove_csrf` Cookie 값) 필요. 먼저 `GET /auth/csrf`.

## 1. 공통 응답

```json
// 성공
{ "success": true, "data": { }, "requestId": "…" }
// 실패
{ "success": false, "error": { "code": "AUTH_INVALID_CREDENTIALS", "message": "이메일 또는 비밀번호를 확인해주세요.", "details": [ { "field": "password", "reason": "passwordPolicy" } ] }, "requestId": "…" }
```

운영 응답에는 스택 트레이스·SQL·환경변수·내부 경로를 포함하지 않는다(전역 예외 필터).

## 2. 오류 코드

| 코드 | HTTP | 의미 |
|---|---|---|
| AUTH_INVALID_CREDENTIALS | 401 (비밀번호 변경 시 400) | 이메일/비밀번호 불일치(구분하지 않음) |
| AUTH_UNAUTHORIZED | 401 | 인증 없음·잘못된 토큰 |
| AUTH_TOKEN_EXPIRED | 401 | Access 만료 → `/auth/refresh` |
| AUTH_SESSION_REVOKED | 401 | 세션 폐기·만료·기관 전환 전 토큰 |
| AUTH_REFRESH_INVALID | 401 | Refresh 없음·만료·폐기 |
| AUTH_REFRESH_REUSED | 401 | 사용된 Refresh 재제출 → 세션 폐기됨 |
| AUTH_ACCOUNT_INACTIVE | 403 | 계정·Membership·기관 비활성 |
| AUTH_FORBIDDEN | 403 | 권한 없음(본인 Membership 변경 등) |
| AUTH_ROLE_FORBIDDEN | 403 | 역할 불일치 |
| AUTH_ORGANIZATION_FORBIDDEN | 403 | 다른 기관 |
| AUTH_CSRF_INVALID | 403 | Origin·CSRF 토큰 검증 실패 |
| AUTH_RATE_LIMITED | 429 | "요청이 너무 많습니다. 잠시 후 다시 시도해주세요." |
| AUTH_INVITATION_INVALID | 400 | 초대 무효·만료·사용됨 |
| AUTH_EMAIL_TAKEN | 409 | 가입된 이메일 |
| AUTH_REGISTRATION_DISABLED | 403 | 공개 가입 비활성화 |
| RESOURCE_NOT_FOUND | 404 | 리소스 없음 또는 접근 불가(존재 여부 비공개) |
| VALIDATION_ERROR | 400 | DTO 검증 실패·허용되지 않은 필드 |
| SERVICE_UNAVAILABLE | 503 | 요청 제한 저장소 장애(fail closed) |
| AUTH_PATIENT_ACCESS_DENIED | — | 예약(현재 환자 접근 거부는 404 RESOURCE_NOT_FOUND로 응답) |

## 3. Authentication

| Method | Endpoint | 인증 | CSRF | 요청 제한 | 설명 |
|---|---|---|---|---|---|
| GET | `/auth/csrf` | 공개 | — | — | 현재 세션(없으면 anon)에 결합된 CSRF 토큰 Cookie 설정, `{ csrfToken }` |
| POST | `/auth/register` | 공개 | ✅ | register | 환자 가입. Body `{ name, email, password, agreeToTerms:true, agreeToPrivacy:true }` → 201 `{ user }`. 추가 필드 400 |
| POST | `/auth/login` | 공개 | ✅ | login + 실패 제한 | Body `{ email, password }` → 200 `AuthSessionResponse` + Cookie 3종 |
| POST | `/auth/refresh` | `remove_rt` | ✅(Refresh 세션 결합) | refresh | Rotation → 200 `{ expiresAt }` + 새 Cookie |
| POST | `/auth/logout` | Access 또는 `remove_rt` | ✅ | — | 현재 세션 폐기(멱등) → 200 `{ revoked }` |
| POST | `/auth/logout-all` | ✅ | ✅ | — | 본인 전체 세션 폐기 → `{ revokedSessions }` |
| GET | `/auth/me` | ✅ | — | — | `AuthSessionResponse` |
| PATCH | `/auth/password` | ✅ | ✅ | password | `{ currentPassword, newPassword }` → `{ reauthenticationRequired:true, revokedSessions }`, 모든 세션 폐기 |
| POST | `/auth/switch-organization` | ✅ | ✅ | — | `{ membershipId }` → 새 `AuthSessionResponse` + 토큰 교체 |

`AuthSessionResponse`:

```json
{
  "user": { "id": "uuid", "email": "patient01.demo@example.test", "name": "가상 환자 01", "status": "ACTIVE" },
  "activeMembership": { "id": "uuid", "organizationId": "uuid", "organizationName": "…", "role": "PATIENT", "status": "ACTIVE", "patientId": "uuid", "therapistId": null },
  "memberships": [ { "…": "전환 가능한 활성 Membership" } ],
  "session": { "id": "uuid", "expiresAt": "2027-01-05T00:00:00.000Z" }
}
```

passwordHash·tokenHash·토큰 원문은 어떤 응답에도 없다(테스트로 확인).

## 4. Sessions

| Method | Endpoint | 설명 |
|---|---|---|
| GET | `/auth/sessions` | `[{ id, device, createdAt, lastSeenAt, expiresAt, current, expired }]` — 토큰·해시 없음 |
| DELETE | `/auth/sessions/:id` | 본인 세션만. 다른 사용자 세션 ID → 404. 현재 세션이면 Cookie 정리 |

## 5. Users

| Method | Endpoint | 설명 |
|---|---|---|
| GET | `/users/me` | `{ id, email, name, status, createdAt, lastLoginAt, passwordChangedAt }` |
| PATCH | `/users/me` | Body `{ name }`만. `role`·`organizationId`·`status`·`passwordHash`·`email`을 보내면 400(Mass Assignment 차단) |

## 6. Organizations (ADMIN, 자기 기관)

| Method | Endpoint | 설명 |
|---|---|---|
| GET | `/organizations/:organizationId` | 기관 상태, 역할·상태별 Membership 수, 활성 세션 수 |
| GET | `/organizations/:organizationId/members` | 이름·이메일·역할·소속 상태·최근 로그인(임상 정보 없음) |
| PATCH | `/organizations/:organizationId/members/:membershipId/status` | `{ status: "ACTIVE"|"INACTIVE" }`, 본인 불가, 타 기관 대상 404, 비활성화 시 세션 폐기 |
| GET | `/organizations/:organizationId/audit-logs` | 최근 100건 |

`:organizationId`가 현재 기관과 다르면 403 `AUTH_ORGANIZATION_FORBIDDEN`. PATIENT·THERAPIST는 403 `AUTH_ROLE_FORBIDDEN`.

## 7. Invitations

| Method | Endpoint | 인증 | 설명 |
|---|---|---|---|
| POST | `/organizations/:organizationId/invitations` | ADMIN | `{ email, role:"THERAPIST" }` → `{ id, organizationId, email, role, expiresAt, devInvitationToken? }`. 같은 이메일의 이전 대기 초대는 폐기 |
| GET | `/organizations/:organizationId/invitations` | ADMIN | 최근 50건(상태 PENDING·ACCEPTED·REVOKED·EXPIRED) |
| POST | `/auth/invitations/preview` | 공개 | `{ token }` → `{ organizationName, email, role, expiresAt, accountExists }` |
| POST | `/auth/invitations/accept` | 공개(기존 계정은 그 계정 로그인 필요) | 신규 `{ token, name, password }` / 기존 `{ token }` → `{ organizationId, organizationName, role, accountCreated }` |

- 이메일 발송은 **미연동**이다. `EXPOSE_DEV_INVITATION_TOKEN=true`(개발 전용, production에서는 시작 실패)일 때만 응답에 토큰이 포함되며 프론트엔드가 `/invite#token=…` 링크를 보여 준다. 토큰은 URL fragment로 전달해 서버 접근 로그에 남지 않게 한다.
- 초대 토큰 원문은 DB·로그에 남지 않는다(SHA-256만 저장, 테스트로 확인).
- 초대로 기존 계정의 비밀번호·이름을 바꿀 수 없다. 수락은 원자적으로 한 번만 가능하다.

## 8. Authorization (환자 접근 정책 적용 API)

| Method | Endpoint | PATIENT | THERAPIST | ADMIN |
|---|---|---|---|---|
| GET | `/patients/me` | 본인 | 403 | 403 |
| GET | `/patients/:patientId` | 본인만 | 활성 담당만 | 404 |
| GET | `/patients/:patientId/assessments` | 본인만 | 활성 담당만 | 404 |
| GET | `/therapists/me/patients` | 403 | 담당 목록 | 403 |

`patientId`가 UUID 형식이 아니면 400. 거부는 404(+ACCESS_DENIED 감사 로그).

## 9. Swagger 예시 정책

Swagger의 예시 값은 `<사용자 비밀번호>`, `patient@example.test` 같은 자리표시자만 사용한다. 실제 비밀번호·토큰·개인정보를 넣지 않는다. 보안 스키마는 Cookie(`remove_at`) 하나만 등록되어 있다(실제 문서에서 확인).
