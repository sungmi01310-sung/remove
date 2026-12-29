# 22. RBAC 권한 매트릭스 (STEP 05)

> 권한의 근거는 서버가 DB에서 확인한 **활성 Membership(기관·역할)** 이다. 클라이언트가 보낸 role·organizationId·status, JWT payload의 role은 근거가 아니다. 기본은 거부(deny by default).

## 1. 역할 정의

| 역할 | 의미 | 범위 |
|---|---|---|
| PATIENT | 환자 | 자기 자신의 데이터 조회 |
| THERAPIST | 치료사 | 같은 기관 + **활성 담당 관계(CareAssignment)** 환자 |
| ADMIN | 기관 관리자 | 자기 기관의 계정·소속·초대·운영 로그. **임상 기록 자동 열람 권한 없음** |
| (isPlatformAdmin) | 기관 등록 운영자(STEP 03 필드) | STEP 05에서는 사용하지 않음 |

한 사용자는 여러 기관에 Membership을 가질 수 있고(기관당 1개), 세션은 그중 하나를 활성 컨텍스트로 사용한다(`POST /auth/switch-organization`).

## 2. API 권한 매트릭스 (구현된 API 기준)

| API | 비로그인 | PATIENT | THERAPIST | ADMIN | 비고 |
|---|---|---|---|---|---|
| `GET /health/*` | ✅ | ✅ | ✅ | ✅ | 최소 정보 |
| `GET /auth/csrf` | ✅ | ✅ | ✅ | ✅ | |
| `POST /auth/register` | ✅ | ✅ | ✅ | ✅ | 항상 PATIENT로 생성, 역할 지정 불가 |
| `POST /auth/login` · `/refresh` · `/logout` | ✅ | ✅ | ✅ | ✅ | refresh·logout은 Cookie 필요 |
| `POST /auth/invitations/preview` · `/accept` | ✅ | ✅ | ✅ | ✅ | 토큰 보유자. 기존 계정은 그 계정 로그인 필요 |
| `GET /auth/me`, `GET·PATCH /users/me`, `PATCH /auth/password` | ❌ 401 | ✅ 본인 | ✅ 본인 | ✅ 본인 | |
| `GET /auth/sessions`, `DELETE /auth/sessions/:id`, `POST /auth/logout-all` | ❌ | ✅ 본인 세션만 | ✅ 본인 | ✅ 본인 | 타인 세션 404 |
| `POST /auth/switch-organization` | ❌ | ✅ 본인 Membership | ✅ | ✅ | 타인·비활성 Membership 403 |
| `GET /patients/me` | ❌ | ✅ | ❌ 403 | ❌ 403 | |
| `GET /patients/:id` | ❌ | ✅ 본인만(타인 404) | ✅ 담당만(비담당 404) | ❌ 404 | PatientAccessPolicy VIEW |
| `GET /patients/:id/assessments` | ❌ | ✅ 본인만 | ✅ 담당만 | ❌ 404 | VIEW_ANALYSIS |
| `GET /therapists/me/patients` | ❌ | ❌ 403 | ✅ | ❌ 403 | 활성 담당만 |
| `GET /organizations/:orgId` · `/members` · `/audit-logs` · `/invitations` | ❌ | ❌ 403 | ❌ 403 | ✅ 자기 기관(타 기관 403) | OrganizationGuard |
| `PATCH /organizations/:orgId/members/:mid/status` | ❌ | ❌ | ❌ | ✅ 자기 기관 대상만(타 기관 404), 본인 변경 불가 | 비활성화 시 대상 세션 폐기 |
| `POST /organizations/:orgId/invitations` | ❌ | ❌ | ❌ | ✅ THERAPIST 초대만 | |

응답 코드: 인증 실패 401(`AUTH_UNAUTHORIZED`·`AUTH_TOKEN_EXPIRED`·`AUTH_SESSION_REVOKED`), 역할 불일치 403(`AUTH_ROLE_FORBIDDEN`), 기관 불일치 403(`AUTH_ORGANIZATION_FORBIDDEN`), 환자 리소스 거부 404(`RESOURCE_NOT_FOUND`, 존재 여부 비공개). 모든 거부는 `ACCESS_DENIED` 감사 로그를 남긴다.

## 3. 기능(향후 포함) 권한 매트릭스 — 정책 설계

| 기능 | PATIENT | THERAPIST(담당) | THERAPIST(비담당) | ADMIN | 정책 메서드 |
|---|---|---|---|---|---|
| 환자 기본 정보 조회 | 본인 | ✅ | ❌ | ❌(구성원 메타데이터만) | `canViewPatient` |
| 환자 정보 관리 | ❌ | ✅ | ❌ | ❌ | `canManagePatient` |
| AI 분석·측정 결과 조회 | 본인 | ✅ | ❌ | ❌ | `canViewAnalysis` |
| 재활 계획 관리 | ❌(조회는 본인) | ✅ | ❌ | ❌ | `canManageRehabPlan` |
| 상담·치료 일지 관리·승인 | ❌ | ✅ | ❌ | ❌ | `canManageTreatmentNote` |
| 리포트 | 본인(승인본) | ✅ | ❌ | ❌ | `canViewAnalysis`(+STEP 19) |
| 사용자·Membership·초대 관리 | ❌ | ❌ | ❌ | ✅ 자기 기관 | `@Roles('ADMIN')` + `OrganizationGuard` |
| 감사 로그 조회 | ❌ | ❌ | ❌ | ✅ 자기 기관 | 〃 |

## 4. 프론트엔드 화면 접근(UX)

| 경로 | 비로그인 | PATIENT | THERAPIST | ADMIN |
|---|---|---|---|---|
| `/`, `/about` 등 공개, `/login`, `/register`, `/invite` | ✅ | ✅ | ✅ | ✅ |
| `/patient/**` | 로그인 필요 화면 | ✅ | 권한 없음 화면 | 권한 없음 화면 |
| `/therapist/**` | 로그인 필요 | 권한 없음 | ✅ | 권한 없음 |
| `/admin/**` | 로그인 필요 | 권한 없음 | 권한 없음 | ✅ |
| 위 영역 + 데모 진입 | 시연 모드(가상 데이터, API 미호출) | | | |

프론트엔드 Route Guard(`AuthGate`)는 사용자 경험을 위한 것이며, 실제 보안 판단은 모든 API 요청에서 NestJS Guard·Policy가 다시 수행한다(쿠키 존재만으로 인증을 판단하지 않음).

## 5. 데모 계정(Seed, 가상 데이터)

| 이메일 | 기관 | 역할 | 담당 |
|---|---|---|---|
| admin.demo@example.test | A | ADMIN | — |
| therapist.demo@example.test | A | THERAPIST(A1) | 환자 01·02·03 |
| therapist02.demo@example.test | A + **B** | THERAPIST(A2) | 환자 04·05 (기관 전환 시연) |
| patient01~05.demo@example.test | A | PATIENT | |
| admin.b.demo@example.test | B | ADMIN | — |
| therapist.b.demo@example.test | B | THERAPIST(B1) | 환자 B01 |
| patient.b01 · b02.demo@example.test | B | PATIENT | B02는 비담당 |

비밀번호는 `SEED_DEMO_PASSWORD` 환경변수(15자 이상)로만 설정되며 소스에 없다. 미설정이면 데모 계정은 로그인할 수 없다(passwordHash=null). production에서는 Seed가 실행되지 않는다.
