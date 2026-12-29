# 23. 세션 관리 (STEP 05)

## 1. 토큰과 세션의 관계

| 구분 | 저장 위치 | 수명 | 검증 |
|---|---|---|---|
| Access Token (JWT HS256) | HttpOnly Cookie `remove_at` | 15분(`JWT_ACCESS_TTL`, 1분~1시간) | 서명·exp·iss(`remove-api`)·aud(`remove-web`)·HS256만 허용 → DB 세션 상태 |
| Refresh Token (불투명 난수 256비트) | HttpOnly Cookie `remove_rt`(Path `/api/v1/auth`), DB에는 SHA-256 | 세션의 절대 만료까지 | 해시 조회 → 미사용·미폐기·미만료 → 원자적 사용 처리 |
| AuthSession (DB) | `auth_sessions` | 로그인 시점 + 7일(`SESSION_TTL_DAYS`), **연장 불가** | 모든 보호 요청에서 확인 |

JWT payload: `sub`(사용자), `sid`(세션), `membershipId`, `organizationId`, `role`(표시용), `iss`, `aud`, `iat`, `exp`.

## 2. 보호 요청마다 확인하는 항목

`JwtStrategy.validate → SessionService.resolveContext`

1. `sid` 세션 존재, `userId == sub`
2. 세션 미폐기, 절대 만료 전
3. 사용자 `ACTIVE`, 삭제되지 않음
4. 세션의 활성 Membership == JWT `membershipId`, 기관 == JWT `organizationId` (기관 전환 전 토큰 거부)
5. Membership `ACTIVE`, 기관 활성, 역할 프로필(환자·치료사) 삭제되지 않음
6. 역할은 DB `Membership.role` 값 사용 → `AuthContext` 생성
7. `lastSeenAt`은 5분 간격으로만 갱신(매 요청 쓰기 방지)

→ 세션 폐기·계정 비활성화·Membership 비활성화·기관 비활성화가 **다음 요청부터 즉시** 반영된다(Access Token 남은 수명과 무관).

## 3. Refresh Token Rotation

```mermaid
stateDiagram-v2
    [*] --> Active: 로그인 / 회전으로 발급
    Active --> Used: POST /auth/refresh (조건부 UPDATE used_at, 성공 1건)
    Used --> [*]: replaced_by_id → 새 Credential
    Active --> Revoked: 로그아웃·세션 종료·비밀번호 변경·전환·재사용 감지
    Used --> ReuseDetected: 같은 토큰 재제출
    ReuseDetected --> SessionRevoked: 세션 + 남은 Credential 폐기, 감사 로그
    SessionRevoked --> [*]
```

```mermaid
sequenceDiagram
    autonumber
    participant FE as 브라우저
    participant API as NestJS
    participant DB as PostgreSQL
    FE->>API: POST /auth/refresh (remove_rt, CSRF=세션 결합)
    API->>DB: refresh_credentials WHERE token_hash = sha256(rt)
    alt 없음
        API-->>FE: 401 AUTH_REFRESH_INVALID
    else used_at 있음 & 세션 활성
        API->>DB: 세션·Credential 폐기(REFRESH_REUSE) + 감사 REFRESH_TOKEN_REUSE_DETECTED
        API-->>FE: 401 AUTH_REFRESH_REUSED (+ Cookie 초기화)
    else 유효
        API->>API: 세션·만료·사용자·Membership 확인
        API->>DB: TX { UPDATE ... SET used_at WHERE id AND used_at IS NULL AND revoked_at IS NULL (count==1?)<br/>INSERT 새 Credential(expires_at = 세션 expires_at)<br/>UPDATE 이전.replaced_by_id, session.last_seen_at<br/>감사 TOKEN_REFRESHED }
        alt count == 0 (동시 요청이 먼저 사용)
            API->>DB: 재사용 정책 → 세션 폐기
            API-->>FE: 401 AUTH_REFRESH_REUSED
        else
            API-->>FE: 200 + Set-Cookie remove_at·remove_rt·remove_csrf
        end
    end
```

- 이전 Credential은 덮어쓰지 않고 `used_at`·`replaced_by_id`로 이력을 남긴다(교체 체인 추적).
- 새 Credential의 만료는 세션 절대 만료와 같다 → Refresh를 반복해도 세션은 7일을 넘지 않는다.
- 로그아웃 후 이전 Refresh Token은 `revoked_at` 상태 → `AUTH_REFRESH_INVALID`(재사용 경보 아님).

## 4. 세션 종료 경로

| 동작 | API | 폐기 범위 | revoke_reason | 감사 |
|---|---|---|---|---|
| 로그아웃 | `POST /auth/logout` | 현재 세션(Access 또는 Refresh Cookie로 식별), 멱등 | LOGOUT | LOGOUT |
| 모든 기기 로그아웃 | `POST /auth/logout-all` | 본인 전체 | LOGOUT_ALL | LOGOUT_ALL(세션 수) |
| 특정 세션 종료 | `DELETE /auth/sessions/:id` | 본인 소유 세션 1개(타인 404) | SESSION_REVOKED | SESSION_REVOKED |
| 비밀번호 변경 | `PATCH /auth/password` | 본인 전체(현재 포함) | PASSWORD_CHANGED | PASSWORD_CHANGED |
| 재사용 감지 | `POST /auth/refresh` | 해당 세션 | REFRESH_REUSE | REFRESH_TOKEN_REUSE_DETECTED |
| 관리자 Membership 비활성화 | `PATCH /organizations/:o/members/:m/status` | 그 Membership으로 열린 세션 | MEMBERSHIP_CHANGED | MEMBERSHIP_CHANGED |
| 기관 전환 | `POST /auth/switch-organization` | 세션 유지, Refresh Credential 교체, 이전 Access Token 무효 | — | ORGANIZATION_SWITCHED |

Cookie 삭제는 설정 때와 같은 Path·Domain·SameSite·Secure로 수행한다(`AuthCookieService`). 로그아웃 후에는 익명(`anon`) CSRF Cookie를 다시 설정한다.

## 5. 저장하는 세션 정보와 보존

| 항목 | 저장 | 이유 |
|---|---|---|
| User-Agent(최대 256자) | ✅ | 세션 목록의 기기 표시(인증 판단에 사용하지 않음) |
| IP 주소 | ❌ | 필요성이 낮음. 요청 제한 키(Redis, 창 만료 시 자동 삭제)에만 일시 사용 |
| 생성·최근 활동·만료·폐기 시각, 폐기 사유 | ✅ | 세션 관리·감사 |
| 토큰 원문 | ❌ | 해시만 |

보존 정책(계획): 만료·폐기 후 30일이 지난 `auth_sessions`·`refresh_credentials`는 배치로 삭제한다(`expires_at` 인덱스 준비). 배치 작업은 아직 구현하지 않았다.

## 6. 프론트엔드 세션 처리

| 상황 | 동작 |
|---|---|
| 새로고침 | `GET /auth/me` → 필요 시 자동 Refresh 1회 → 복원. 확인 전에는 "인증 확인 중" 화면만 |
| Access 만료 중 여러 API 동시 호출 | 401을 받은 요청들이 하나의 Refresh를 기다림(Single Flight) → 각각 1회 재시도 |
| 여러 탭 | `navigator.locks.request("remove-auth-refresh")`로 Refresh를 직렬화. Cookie는 탭 간 공유되므로 뒤 탭은 새 토큰 사용 |
| Refresh 실패 / 다른 기기에서 세션 폐기 | 인증 상태 `expired` → "세션이 만료되었습니다" 화면 + 로그인 버튼 |
| 403 | Refresh하지 않음(권한 부족) |
| 로그아웃 | 서버 성공 확인 후에만 상태·Query 캐시 초기화 → `/login?loggedOut=1`. 실패 시 오류 토스트, 상태 유지 |
| 기관 전환 | 성공 후 Query 캐시 전체 삭제 → 새 역할 홈으로 이동 |

토큰은 localStorage·sessionStorage·Zustand persist에 저장하지 않는다(E2E에서 `document.cookie`·Storage에 토큰이 없음을 확인).
