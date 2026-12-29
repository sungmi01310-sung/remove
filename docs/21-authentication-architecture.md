# 21. 인증 시스템 아키텍처 (STEP 05)

> RE:MOVE는 **합성 데이터 기반 포트폴리오용 재활 관리 프로토타입**이다. 이 문서의 인증 구조는 실제 의료기관 운영 요건이나 의료기기 인증을 충족한다고 주장하지 않는다.
>
> 관련: [22 RBAC 권한 매트릭스](22-rbac-permission-matrix.md) · [23 세션 관리](23-session-management.md) · [24 인증 API](24-auth-api-specification.md) · [25 보안 테스트](25-auth-security-test.md) · [26 위협 모델](26-auth-threat-model.md)

---

## 1. 구성 요약

| 계층 | 선택 | 이유 |
|---|---|---|
| 자격 증명 | 이메일 + 비밀번호(Argon2id) | MFA·소셜 로그인은 범위 밖. 비밀번호 정책은 NIST SP 800-63B(길이 중심, 최소 15자) |
| 해시 라이브러리 | `hash-wasm` Argon2id (WebAssembly) | 네이티브 바이너리 없이 Windows(스마트 앱 컨트롤 환경)·Linux·Docker에서 동일 동작 |
| Access Token | JWT HS256, 15분, HttpOnly Cookie `remove_at` | 짧은 수명. `iss`·`aud`·알고리즘을 고정 검증 |
| Refresh Token | 256비트 불투명 난수, HttpOnly Cookie `remove_rt`, DB에는 SHA-256만 | 매 사용 시 교체(Rotation), 재사용 감지 시 세션 폐기 |
| 세션 원본 | PostgreSQL `auth_sessions` | 모든 보호 요청에서 세션·사용자·Membership·기관 상태를 다시 확인(즉시 폐기 가능) |
| 권한 | Membership 기반 RBAC + 기관 격리 + 환자 접근 정책 | 클라이언트가 보낸 role·organizationId를 신뢰하지 않음 |
| CSRF | Origin 검사 + 세션 결합 Signed Double-Submit Token | SameSite만으로 대체하지 않음 |
| 요청 제한 | Redis 고정 창 카운터(개발·테스트는 메모리) | 로그인 실패는 이메일+IP 조합으로 제한, Redis 장애 시 기본 거부(fail closed) |
| 감사 로그 | `audit_logs`(append-only 트리거, STEP 03) + `result` 컬럼 | 상태 변경 이벤트는 같은 트랜잭션에서 기록 |
| 프레임워크 | NestJS 12 + Passport(`passport-jwt`) + `@nestjs/jwt`, Helmet, cookie-parser | 요구 기술 스택 유지 |

## 2. 전체 구조

```mermaid
flowchart LR
    subgraph Browser["브라우저 (localhost:3000)"]
        UI["Next.js 화면<br/>AuthGate · AuthProvider 상태(Zustand, 비영속)"]
        AC["api-client<br/>credentials:include<br/>X-CSRF-Token 자동<br/>401→Refresh 1회(Single Flight·Web Locks)"]
        CK[("Cookie<br/>remove_at · remove_rt (HttpOnly)<br/>remove_csrf (JS 읽기 가능)")]
    end
    subgraph API["NestJS (localhost:4000/api/v1)"]
        MW["Helmet · cookie-parser · CORS(명시 Origin)"]
        G1["JwtAuthGuard (전역, 기본 거부)"]
        G2["CsrfGuard (전역, 상태 변경 요청)"]
        G3["RolesGuard (전역, @Roles)"]
        G4["OrganizationGuard (:organizationId)"]
        RL["RateLimitGuard (@RateLimit)"]
        P["PatientAccessPolicy"]
        S["AuthService · SessionService · InvitationService"]
        AU["AuditService"]
    end
    DB[("PostgreSQL<br/>users · memberships · auth_sessions<br/>refresh_credentials · therapist_invitations · audit_logs")]
    R[("Redis<br/>요청 제한 카운터")]
    UI --> AC --> MW --> RL --> G1 --> G2 --> G3 --> G4 --> P --> S
    S --> DB
    AU --> DB
    RL --> R
    CK -. 자동 전송 .-> MW
```

Guard 실행 순서: 컨트롤러 Guard(`RateLimitGuard`, `OrganizationGuard`)와 전역 Guard가 함께 동작한다. 전역은 등록 순서대로 `JwtAuthGuard → CsrfGuard → RolesGuard`, 컨트롤러 Guard는 그 다음에 실행된다(Nest 규칙). 요청 제한은 인증 전에 끝나야 하는 공개 라우트(로그인 등)에만 붙는다.

## 3. 로그인 시퀀스

```mermaid
sequenceDiagram
    autonumber
    actor U as 사용자
    participant FE as Next.js
    participant API as NestJS
    participant RL as RateLimit(Redis)
    participant DB as PostgreSQL

    FE->>API: GET /auth/csrf
    API-->>FE: Set-Cookie remove_csrf(anon 결합)
    U->>FE: 이메일·비밀번호 입력
    FE->>API: POST /auth/login (Origin, X-CSRF-Token)
    API->>API: CsrfGuard: Origin 허용 + Header==Cookie + HMAC + binding=anon
    API->>RL: 이메일+IP 실패 횟수 확인 (초과 → 429)
    API->>DB: users(email) 조회
    API->>API: Argon2id 검증 (계정 없음/해시 없음 → 더미 해시 검증)
    alt 실패
        API->>RL: 실패 +1
        API->>DB: audit LOGIN_FAILED(best-effort)
        API-->>FE: 401 AUTH_INVALID_CREDENTIALS "이메일 또는 비밀번호를 확인해주세요."
    else 성공
        API->>API: 계정 상태·활성 Membership·활성 기관 확인
        API->>DB: TX { auth_sessions + refresh_credentials(hash) + users.lastLoginAt + audit LOGIN }
        API-->>FE: 200 {user, activeMembership, memberships, session} + Set-Cookie remove_at·remove_rt·remove_csrf(세션 결합)
        FE->>FE: 활성 Membership 역할로 이동 (PATIENT→/patient, THERAPIST→/therapist, ADMIN→/admin)
    end
```

## 4. 회원가입 시퀀스 (공개 가입 = 환자 계정만)

```mermaid
sequenceDiagram
    autonumber
    actor U as 사용자
    participant FE as Next.js
    participant API as NestJS
    participant DB as PostgreSQL
    U->>FE: 이름·이메일·비밀번호·필수 동의
    FE->>API: POST /auth/register (CSRF)
    API->>API: ValidationPipe(whitelist + forbidNonWhitelisted)<br/>role·organizationId·status 등 추가 필드 → 400
    API->>API: 이메일 정규화(trim+소문자), 비밀번호 정책(15~128자)
    API->>DB: PUBLIC_SIGNUP_ORGANIZATION_SLUG 기관(활성) 조회 — 없으면 403 가입 비활성화
    API->>API: Argon2id 해시
    API->>DB: TX { users + memberships(PATIENT, ACTIVE) + patients + audit USER_REGISTERED }
    alt 동시 가입 경쟁 / 중복
        DB-->>API: UNIQUE(users.email) 위반
        API-->>FE: 409 AUTH_EMAIL_TAKEN
    else 성공
        API-->>FE: 201 {user}
        FE->>FE: /login?registered=1 (자동 로그인하지 않음)
    end
```

- 치료사는 기관 ADMIN의 **일회성 초대**로만 가입한다([24 §7](24-auth-api-specification.md)). ADMIN은 공개 경로로 만들 수 없다(Seed 또는 기존 운영 절차).

## 5. 인증 세션 ERD

```mermaid
erDiagram
    users ||--o{ memberships : "기관별 역할"
    organizations ||--o{ memberships : ""
    users ||--o{ auth_sessions : "기기별 세션"
    memberships ||--o{ auth_sessions : "활성 기관 컨텍스트 (membership_id, user_id) 복합 FK"
    auth_sessions ||--o{ refresh_credentials : "Rotation 체인"
    refresh_credentials |o--o| refresh_credentials : "replaced_by_id"
    organizations ||--o{ therapist_invitations : ""
    users ||--o{ therapist_invitations : "invited_by / accepted_by"
    users ||--o{ audit_logs : "actor"

    auth_sessions {
        uuid id PK
        uuid user_id FK
        uuid membership_id FK
        varchar user_agent "최대 256자, 표시용"
        timestamptz last_seen_at
        timestamptz expires_at "절대 만료(연장 불가)"
        timestamptz revoked_at
        varchar revoke_reason "LOGOUT·LOGOUT_ALL·SESSION_REVOKED·PASSWORD_CHANGED·REFRESH_REUSE·MEMBERSHIP_CHANGED"
    }
    refresh_credentials {
        uuid id PK
        uuid session_id FK
        char64 token_hash UK "SHA-256, 원문 미저장"
        timestamptz expires_at "= 세션 expires_at"
        timestamptz used_at
        timestamptz revoked_at
        uuid replaced_by_id UK
    }
    therapist_invitations {
        uuid id PK
        uuid organization_id FK
        varchar email "정규화 CHECK"
        user_role role "THERAPIST만 CHECK"
        char64 token_hash UK
        timestamptz expires_at
        timestamptz accepted_at
        uuid accepted_by_user_id
        timestamptz revoked_at
    }
```

추가 DB 제약(마이그레이션 `20261229010000_step05_authentication`, 모두 신규 테이블 대상·비파괴):
- `auth_sessions`: `expires_at > created_at`, `revoked_at`·`revoke_reason` 동시 존재
- `refresh_credentials`: 자기 자신으로 교체 불가, 교체된 Credential은 반드시 `used_at` 존재
- `therapist_invitations`: `role='THERAPIST'`, 이메일 정규화, 수락·폐기 동시 불가, 수락 시각·수락자 동시 존재
- `memberships(id, user_id)` UNIQUE → 세션이 다른 사용자의 Membership을 가리킬 수 없음
- `audit_logs.result`(`SUCCESS`·`FAILURE`) 추가, `audit_action`에 인증 이벤트 12종 추가

## 6. 비밀번호 보안 정책

| 항목 | 값 |
|---|---|
| 길이 | 15~128자(코드 포인트 기준), UTF-8 512바이트 이하 |
| 조합 | 강제하지 않음(영문·한글·숫자·특수문자·공백 모두 허용) |
| 공백 | 앞뒤 공백을 제거하지 않음 |
| 정규화 | Unicode NFC (같은 글자가 다른 바이트 열로 저장되는 문제 방지) |
| 금지 | 제어 문자(U+0000–U+001F, U+007F) |
| 해시 | Argon2id, m=64MiB, t=3, p=1, 32바이트, salt 16바이트. 개발 PC 측정: 해시 1회 약 160ms(중앙값) — RFC 9106 권장 2안 수준 |
| 레거시 | STEP 03 Seed의 bcrypt 해시는 검증만 지원(72바이트 초과 입력은 거부해 묵시적 절단 방지), 로그인 성공 시 Argon2id로 재해싱 |
| 타이밍 | 계정이 없거나 해시가 없는 계정도 더미 Argon2id 검증을 수행 |
| 노출 금지 | 로그·감사 로그·오류 응답·테스트 출력에 비밀번호를 남기지 않음(테스트로 확인) |
| 변경 | 현재 비밀번호 확인 → 정책 검사 → 해시 교체 → **모든 세션 폐기** → 재로그인 |

## 7. 기관별 데이터 접근 구조

1. 권한의 근거는 **서버가 DB에서 다시 읽은 Membership**(활성 상태·활성 기관)이다. JWT의 `role`은 표시용이며 판단에 쓰지 않는다.
2. 기관 범위 API(`/organizations/:organizationId/...`)는 `OrganizationGuard`가 경로 값과 현재 Membership 기관을 비교하고, 서비스 계층은 경로 값이 아닌 `req.auth.organizationId`로만 조회한다.
3. 환자 리소스는 `PatientAccessPolicy`가 판단한다(§8). DB 계층에서도 STEP 03의 `(organization_id, id)` 복합 FK가 교차 기관 연결을 막는다.

## 8. 환자 소유권 검증 방식

```mermaid
flowchart TB
    A["요청: patientId"] --> B{"patient.organizationId == 현재 기관<br/>AND deletedAt IS NULL"}
    B -->|아니오| X["404 RESOURCE_NOT_FOUND<br/>+ ACCESS_DENIED 감사 로그"]
    B -->|예| C{"현재 역할 (DB Membership)"}
    C -->|PATIENT| D{"patient.membershipId == 현재 Membership<br/>AND 조회 행위(VIEW·VIEW_ANALYSIS)"}
    C -->|THERAPIST| E{"활성 CareAssignment<br/>(기관, patientId, 내 therapistId, ACTIVE)"}
    C -->|ADMIN| X
    D -->|예| OK["허용"]
    D -->|아니오| X
    E -->|예| OK
    E -->|아니오| X
```

- 거부는 **404**로 통일해 다른 기관·비담당 환자의 존재 여부를 드러내지 않는다(IDOR 대응).
- 정책 메서드: `canViewPatient`, `canManagePatient`, `canViewAnalysis`, `canManageRehabPlan`, `canManageTreatmentNote`, `assert()`. STEP 06 이후 환자·계획·운동 기록·상담 API가 모두 이 정책을 거친다.
- 현재 정책이 적용된 실제 API: `GET /patients/:patientId`, `GET /patients/:patientId/assessments`(그리고 본인용 `GET /patients/me`, 담당 목록 `GET /therapists/me/patients`).

## 9. Cookie · CORS · CSRF

| Cookie | HttpOnly | Path | Max-Age | 비고 |
|---|---|---|---|---|
| `remove_at` | ✅ | `/api` | 900초 | Access JWT |
| `remove_rt` | ✅ | `/api/v1/auth` | 세션 남은 시간 | refresh·logout·전환 요청에만 전송 |
| `remove_csrf` | ❌ | `/` | 세션 기간 | 프론트엔드가 읽어 `X-CSRF-Token`으로 전송 |

- 공통: `SameSite=Lax`(설정 가능), `Secure`는 production에서 강제(미설정 기본 true, false면 시작 실패), Domain 미지정(host-only).
- 로컬 개발은 `localhost:3000`↔`localhost:4000`이 **같은 사이트(same-site)**이므로 Lax Cookie가 전송된다. 운영은 같은 도메인(리버스 프록시로 `/api` 전달)을 권장한다.
- CORS: `FRONTEND_URL`에 명시한 Origin만, `credentials: true`, 와일드카드 금지(시작 실패), 허용 헤더 `Content-Type`·`X-CSRF-Token`·`x-request-id`(Authorization 없음).
- CSRF(모든 POST·PATCH·PUT·DELETE): ① Origin(없으면 Referer)이 허용 목록 ② Header == Cookie ③ HMAC-SHA256(CSRF_SECRET) 유효 ④ 토큰의 결합 값 == 현재 세션 ID(로그인 전은 `anon`, Refresh·로그아웃은 Refresh Cookie가 가리키는 세션). 다른 세션의 토큰, 익명 토큰으로 로그인 세션 변경, Cookie만 있는 요청을 모두 거부한다.
- 보안 헤더: Helmet 기본값(CSP, nosniff, frameguard 등). Swagger UI 경로만 CSP 예외.

## 10. Rate Limiting 전략

| 대상 | 키 | 기본값 | 초과 시 |
|---|---|---|---|
| 인증 라우트(login·register·refresh·password·invitation) | 버킷 + IP | 60초 / 20회 | 429 `AUTH_RATE_LIMITED` |
| 로그인 실패 | SHA-256(정규화 이메일) 앞 32자 + IP | 900초 / 5회 | 비밀번호 검증 전에 429 |

- 저장소: `RATE_LIMIT_STORE=redis`(production 강제, 인스턴스 간 공유) / `memory`(개발·테스트, 단일 인스턴스). Redis 키 접두사 `remove:rl:`, Lua 스크립트로 INCR+PEXPIRE 원자 처리.
- Redis 장애: `RATE_LIMIT_FAIL_MODE=closed`(기본)면 제한 대상 요청을 503으로 거부, `open`이면 허용하되 오류 로그. 보안 기능을 조용히 끄지 않는다.
- 클라이언트 IP: Express `req.ip`, `TRUST_PROXY` 홉 수만큼만 `X-Forwarded-For` 신뢰(기본 0).
- IP는 Redis 키(창 만료 시 자동 삭제)에만 일시적으로 쓰고 DB에 저장하지 않는다.

## 11. 감사 로그 정책

| 이벤트 | 기록 방식 |
|---|---|
| USER_REGISTERED, LOGIN(=LOGIN_SUCCESS), LOGOUT, LOGOUT_ALL, TOKEN_REFRESHED, SESSION_REVOKED, PASSWORD_CHANGED, PROFILE_UPDATED, MEMBERSHIP_CHANGED, ORGANIZATION_SWITCHED, INVITATION_CREATED, INVITATION_ACCEPTED | **상태 변경과 같은 트랜잭션** — 감사 기록에 실패하면 상태 변경도 롤백(기록 없는 변경 없음) |
| LOGIN_FAILED, ACCESS_DENIED, REFRESH_TOKEN_REUSE_DETECTED, PASSWORD_CHANGED(FAILURE) | best-effort — 실패해도 응답 흐름 유지, 서버 오류 로그에 남김 |

- 저장 필드: actorUserId, organizationId, action, result, resourceType, resourceId, requestId, metadata(필드명·건수·사유 코드), createdAt.
- 저장 금지: 비밀번호, Access/Refresh/초대 토큰 원문, Authorization·Cookie 헤더, 이메일 원문(LOGIN_FAILED), 환자 임상 정보. metadata는 `redact()`로 민감 키 이름을 한 번 더 마스킹한다.
- 조회: 기관 ADMIN이 자기 기관 로그(최근 100건)만. 수정·삭제는 STEP 03 트리거가 막는다.
- 보존: 1년 후 배치 삭제(`remove.audit_purge` 세션 설정 필요, docs/16) — 배치는 아직 미구현.

## 12. 프론트엔드 연동 구조

- `lib/backend-api.ts`의 `api` 클라이언트: Cookie 포함, CSRF 자동, 401(`AUTH_TOKEN_EXPIRED`·`AUTH_UNAUTHORIZED`) → Refresh 1회 → 원 요청 1회 재시도. 동시 401은 하나의 Refresh로 합치고(Single Flight), 여러 탭은 Web Locks(`remove-auth-refresh`)로 직렬화한다. 브라우저가 Cookie를 공유하므로 뒤 탭은 이미 교체된 Refresh Token을 사용한다. 403·Refresh 자체 401은 재시도하지 않는다. 세션 폐기 등 복구 불가 401은 "세션 만료" 상태로 전환한다.
- 상태: `stores/auth-store.ts`(Zustand, **persist 없음**) — 상태(`loading/authenticated/unauthenticated/expired/error`)·사용자·활성 Membership만. 토큰은 JS가 접근할 수 없다(HttpOnly).
- `AuthGate`: 새로고침 시 `GET /auth/me`로 복원, 확인 전에는 보호 화면 대신 "인증 확인 중"만 렌더링, 역할 불일치·로그인 필요·세션 만료·서버 연결 실패 화면.
- 시연 모드(STEP 04 데모)와 실제 인증 모드를 분리: 데모 진입은 화면 상태만 바꾸고 인증 API를 호출하지 않는다. 로그인 성공 시 시연 세션을 종료한다. `NEXT_PUBLIC_DEMO_MODE=false`면 데모 진입 자체가 불가능하다.
- 로그아웃·기관 전환·비밀번호 변경: 서버 응답 확인 후 `queryClient.clear()`로 이전 사용자·기관 데이터를 메모리에서 제거한다.

## 13. 현재 구현한 기능 / 구현하지 않은 기능

| 구현 | 미구현(범위 밖 또는 이후 단계) |
|---|---|
| 이메일 가입(환자)·로그인·로그아웃·전체 로그아웃 | 이메일 인증, 비밀번호 찾기(이메일 미연동) |
| Access/Refresh 분리, Rotation, 재사용 감지 | MFA, 소셜 로그인 |
| 세션 목록·종료, 비밀번호 변경, 프로필 수정 | 관리자에 의한 사용자 계정 생성·삭제 UI, 계정 잠금 해제 UI |
| RBAC·기관 격리·환자 접근 정책 + 실제 보호 API | 환자 관리 CRUD 전체(STEP 06) |
| 치료사 초대(개발용 토큰 노출 옵션) | 초대 이메일 발송, 초대 폐기 API |
| 기관 전환(복수 Membership) | 감사 로그 보존 배치 |
| Redis 요청 제한(+메모리 대체, fail-closed) | 이 PC에서의 Redis 실측(로컬 Redis 없음 → CI에서 검증) |
| 프론트엔드 실제 연동(로그인·가입·초대 수락·계정 설정·관리자 구성원/초대/감사 로그·담당 환자) | 임상 화면(운동·측정·상담)의 실제 데이터(STEP 06~) |

## 14. 알려진 제한사항

- Access Token은 서명이 유효하면 최대 15분 쓸 수 있는 구조이지만, 모든 요청에서 DB 세션을 확인하므로 폐기·비활성화는 즉시 반영된다. 대신 요청마다 세션 조회 1회가 추가된다(인덱스 조회).
- 같은 Refresh Token으로 동시 요청이 오면 하나만 성공하고 **나머지는 재사용으로 보고 세션을 폐기**한다(보안 우선). 같은 브라우저 안에서는 Single Flight·Web Locks로 이런 경쟁을 피한다. Web Locks를 지원하지 않는 브라우저에서 여러 탭이 정확히 동시에 Refresh하면 재로그인이 필요할 수 있다.
- 공개 가입 시 이미 가입된 이메일은 409로 알려 준다(계정 존재 노출). 요청 제한으로 대량 확인을 늦추며, 이메일 인증 도입 시 "확인 메일 발송" 방식으로 바꿀 수 있다.
- 감사 로그 best-effort 이벤트는 DB 장애 시 누락될 수 있다(서버 로그에는 남음).
- 운영 배포(HTTPS·리버스 프록시·Secure Cookie)는 아직 실제로 구성해 보지 않았다. 설정 검증과 테스트로만 확인했다.

## 15. 향후 AI 시스템 연동 구조

```mermaid
sequenceDiagram
    autonumber
    actor U as 치료사/환자
    participant API as NestJS
    participant POL as PatientAccessPolicy
    participant DB as PostgreSQL
    participant Q as Redis BullMQ
    participant AI as FastAPI AI Server
    U->>API: 분석 요청 (Cookie 인증 + CSRF)
    API->>POL: assert(ctx, patientId, VIEW_ANALYSIS / MANAGE_*)
    API->>DB: 동의 확인 + AIJob(QUEUED) 생성 (요청자·기관·대상 ID)
    API->>Q: 작업 메타데이터만 enqueue<br/>{jobId, organizationId, patientId, sessionId, requestedBy, analysisType, requestId}
    Q->>AI: 내부 서비스 인증(별도 서명 키/mTLS 예정)으로 작업 전달
    AI->>AI: 분석 (이름·이메일·연락처 없음)
    AI-->>Q: 결과
    Q->>DB: 결과 저장 + AIJob SUCCEEDED/FAILED
    API-->>U: Socket.IO 또는 GET /ai-jobs/:id (권한 재검사)
```

원칙: 브라우저가 FastAPI에 환자 데이터를 직접 보내지 않는다. AI 서버에는 사용자 비밀번호·Refresh Token·Cookie를 전달하지 않으며, 큐 payload에는 식별자만 넣는다. 서비스 간 인증은 사용자 JWT와 분리된 내부 인증으로 구성한다(STEP 07 이후). 이번 단계에서는 영상·음성을 수집하지 않는다.
