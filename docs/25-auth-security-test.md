# 25. 인증·보안 테스트 결과 (STEP 05)

> 실행일 2026-12-29 · Windows 11 개발 PC · Node 24.20.0 · PostgreSQL 18.6(로컬, 테스트 DB `remove_test`) · Microsoft Edge(Playwright channel)
> 아래 결과는 모두 실제로 실행한 결과다. 실행하지 못한 항목은 §5에 사유와 함께 적었다.

## 1. 실행 요약

| 구분 | 명령 | 결과 |
|---|---|---|
| 타입 검사(전체) | `corepack yarn typecheck` | ✅ |
| Lint | `yarn lint:frontend` (ESLint, 경고 0) · `yarn lint:backend` (oxlint type-aware) | ✅ · ✅ |
| Prisma | `db:validate` · `prisma format --check` · `db:migrate:status` · `db:drift` | ✅ · ✅ · up to date · No difference |
| Shared types | `yarn test:shared` | ✅ 38 |
| Backend 단위·e2e(외부 의존성 대체) | `yarn test:backend` | ✅ 105 통과, 3 건너뜀(Redis 실서버 테스트 — `REDIS_TEST_URL` 없음) |
| DB 통합 | `yarn test:database` | ✅ 48 |
| **인증·권한 통합(실제 PostgreSQL + 전체 Nest 앱)** | `yarn test:auth` | ✅ **94** (8개 파일) |
| Frontend 단위·상호작용 | `yarn test:frontend` | ✅ 71 |
| **E2E(실제 Next.js ↔ NestJS ↔ PostgreSQL)** | `PLAYWRIGHT_CHANNEL=msedge yarn workspace @remove/frontend test:e2e` | ✅ **16** (시연 모드 10 + 실제 인증 6) |
| AI Server | pytest · ruff · 계약 스키마 `--check` | ✅ 53 · ✅ · 최신 |
| Build | `yarn build:backend` · `yarn build:frontend` | ✅ · ✅ (101개 경로) |
| 실제 서버 기동 | `node dist/main.js` + curl/브라우저 | ✅ csrf→로그인→me→refresh→세션→로그아웃, Swagger UI 200·문서 확인 |

## 2. 인증·권한 통합 테스트 상세 (`apps/backend/test/auth`)

### 2-1 회원가입 (`01-register`, 16)
정상 가입(User+PATIENT Membership+Patient, Argon2id 해시, 감사 로그) · 이메일 정규화 · 중복 409 · **동시 4건 중 1건만 성공** · 잘못된 이메일/14자/129자/약관·개인정보 미동의 400 · 공백·한글·특수문자 15자 허용 및 앞뒤 공백 유지 · **ADMIN/THERAPIST 역할·임의 기관·status·isPlatformAdmin 지정 시도 400 + 계정 미생성** · 공개 가입 기관 비활성 시 403

### 2-2 로그인 (`02-login`, 8)
정상(서버 Membership 역할 반환, Cookie HttpOnly·Path·SameSite·Max-Age 확인, 응답에 토큰·해시 없음, DB에는 토큰 해시만, LOGIN 감사) · 잘못된 비밀번호와 없는 이메일 **같은 401·같은 메시지** · 없는 계정도 해시 검증 경로(응답 시간 비율 확인) · SUSPENDED 계정 403 · 비활성 Membership 403 · 비활성 기관 403 · bcrypt 해시 검증 후 Argon2id 재해싱 · **로그·감사 로그에 비밀번호·토큰·이메일 원문 없음**

### 2-3 JWT·세션 (`03-jwt-session`, 16)
정상 토큰(payload 구성·15분) · Cookie 없음 401, **Bearer 헤더 미지원** · 만료 → AUTH_TOKEN_EXPIRED · **payload 변조(ADMIN 상승) / 다른 키 서명 / alg=none / HS512 / iss·aud 불일치 / 형식 오류 → 401** · 서명이 유효해도 role 클레임은 무시(DB 역할) · 세션 폐기 후 401 · 계정 비활성 후 403 · Membership 비활성 후 거부 · 세션 절대 만료 후 거부 · @Public 범위(Health·CSRF만 공개, 보호 API 7개 401)

### 2-4 Refresh (`04-refresh`, 9)
Rotation(Refresh·Access 교체, used_at·replaced_by_id) · 새 Credential 만료 = 세션 절대 만료(연장 불가) · **이전 토큰 재사용 → 401 AUTH_REFRESH_REUSED + 세션 폐기 + 감사 + 새 토큰·Access도 무효** · **동시 Refresh 2건 → 정확히 200 1건·401 1건, 사용 처리 1건** · 만료 Credential 401 · 세션 만료 후 401 · 로그아웃 후 Refresh 거부(재사용 경보 아님)·로그아웃 멱등 · Access 만료 상태에서 Refresh Cookie로 로그아웃 · Refresh Cookie 없음 401

### 2-5 RBAC·데이터 접근 (`05-rbac`, 15)
PATIENT→THERAPIST/ADMIN API 403(+ACCESS_DENIED) · THERAPIST→ADMIN API 403 · 역할별 정상 접근 · 환자 본인 200/타 환자 404 · 치료사 담당 200/**같은 기관 비담당 404** · 담당 종료 즉시 404 · **다른 기관 환자 404(존재 여부 무관)** · **관리자도 환자 임상 기록 404** · patientId 형식 변조 400 · **organizationId 변조 403** · 타 기관 Membership 상태 변경 404 · 관리자 Membership 비활성화 → 대상 세션 즉시 무효 + 본인 변경 불가 · **기관 전환: 컨텍스트 변경, 이전 기관 Access Token 401, 타인 Membership 전환 403** · 세션 목록 토큰 없음·**타인 세션 종료 404**·본인 다른 기기 종료 · logout-all이 타인에 영향 없음

### 2-6 CSRF·CORS (`06-csrf-cors`, 12)
정상 · **허용되지 않은 Origin 403(토큰이 있어도)** · Origin·Referer 없음 403(로그인 포함) · Referer 대체 · Header 누락 403 · Header/Cookie 불일치·위조 HMAC 403 · **다른 세션 토큰 403** · 익명 토큰으로 로그인 세션 변경 불가 · 악성 Origin의 로그아웃·비밀번호 변경 차단 · CORS preflight(허용 Origin, credentials, X-CSRF-Token 허용, Authorization 미허용) · 비허용 Origin에 Allow-Origin 없음 · Helmet 헤더

### 2-7 요청 제한 (`07-rate-limit`, 3)
로그인 실패 3회 후 **올바른 비밀번호도 429**(메시지 확인), 다른 계정 영향 없음 · register 버킷 6회 초과 429 · **저장소 장애 시 503(fail closed)**, 일반 조회 영향 없음

### 2-8 계정·초대 (`08-account-invitation`, 15)
프로필 name 수정+감사 · **Mass Assignment 5종(role·organizationId·status·passwordHash·email) 400, 값 불변** · 비밀번호 변경: 현재 비밀번호 불일치 400(세션 유지)·정책 위반 400·성공 시 모든 기기 세션 폐기·새 비밀번호로만 로그인·감사 로그에 비밀번호 없음 · 초대: 해시만 저장·로그에 토큰 없음 · 비ADMIN 발급 403·ADMIN 역할 초대 400 · 신규 수락 → THERAPIST 로그인, 재사용 불가 · **기존 계정: 비로그인·다른 계정 수락 불가, 초대로 비밀번호 변경 불가**, 본인 로그인 시 소속 추가 · 폐기·만료 초대 400 · 감사 로그 조회에 민감 값 없음

## 3. 단위 테스트 추가분 (`apps/backend/src`)

- `env.validation.spec.ts`(기존 5 + 신규 12 = 17): 기본값, production 기본값(Secure·Redis), Secret 누락·짧음·동일·예시 값·TTL 범위·SameSite=none+Secure=false 시작 실패, production에서 Secure=false·memory·초대 토큰 노출 시작 실패, 오류 메시지에 Secret 없음
- `security-primitives.spec.ts`(17): CSRF 토큰 결합·위조·다른 키·형식, 비밀번호 정책 경계값(14/15/128/129자, 한글, 이모지 512바이트, 제어 문자), Argon2id 파라미터·salt·NFC·공백 유지·bcrypt 72바이트 절단 금지, 토큰 형식
- `rate-limit.store.spec.ts`: 메모리 저장소 계약 3개 + Redis 실서버 계약 3개(`REDIS_TEST_URL` 있을 때만, CI) + Redis 연결 실패 시 예외

## 4. 프론트엔드 테스트

### 4-1 Vitest (`apps/frontend/tests`, 총 71)
- `auth-client.test.ts`(10): credentials·CSRF 자동 첨부, CSRF 없으면 먼저 발급, **401 → Refresh 1회 → 재시도**, **동시 3건 401 → Refresh 1회(Single Flight)**, 403 미Refresh, **Refresh 401 무한 루프 없음 + 만료 콜백**, 재시도 후 401 중단, 세션 폐기 401은 Refresh 없이 만료 처리, 로그인 실패는 만료 아님, 응답 봉투 해제
- `auth-flow.test.tsx`(16): **로그인 성공 → 서버 역할 화면 이동**, 실패 메시지·이동 없음, 로그인 중 버튼 비활성, safeNext(오픈 리다이렉트·다른 역할 영역 차단), **새로고침 복원(확인 전 보호 화면 미렌더링)**, 비로그인·역할 불일치(환자→치료사, 치료사→관리자)·세션 만료·서버 오류 화면, **데모 모드는 인증 API 미호출 / 데모 비활성 배포는 실제 인증 요구 / 로그인 시 시연 세션 종료**, **로그아웃 성공 시 상태·캐시 초기화, 실패 시 상태 유지**, **기관 전환 시 이전 기관 캐시 제거**
- 스키마(비밀번호 정책 경계·공백 유지·동의·변경 규칙) 등

### 4-2 E2E (Playwright, `apps/frontend/e2e`)
- 실제 인증 6: ① 환자 로그인 → /patient, **HttpOnly 토큰이 document.cookie·Storage에 없음**, 새로고침 복원, `/patients/me` 실데이터, 치료사·관리자 화면 권한 없음, 로그아웃 → 보호 화면 로그인 필요 ② 잘못된 비밀번호 공통 메시지 ③ 치료사 → 실제 담당 환자(01·03 포함, 04 미포함), 세션 목록, 관리자 화면 차단 ④ 비로그인 /admin/users → 로그인 → next 경로 복귀 ⑤ **관리자 초대 → 새 브라우저 컨텍스트에서 초대 링크로 계정 생성 → 로그인 시 /therapist** ⑥ **다른 기기에서 모든 세션 종료 → 기존 화면 세션 만료 안내**
- 시연 모드 10: STEP 04 시나리오(데모 세션 사용, API 미호출)

## 5. 실행하지 못한 검증과 사유

| 항목 | 사유 / 대체 |
|---|---|
| Redis 공유 요청 제한 실측 | 개발 PC에 Redis·Docker 없음. Redis 저장소 계약 테스트는 CI(Redis 서비스 컨테이너, `REDIS_TEST_URL`)에서 실행되도록 구성. 로컬은 `RATE_LIMIT_STORE=memory`로 동일 정책 검증, 저장소 장애는 대체 구현으로 fail-closed 검증 |
| Docker Compose 기동 | Docker 없음. compose 설정(`config`)·이미지 빌드는 CI Docker 작업에서 확인 대상 |
| 운영 HTTPS·Secure Cookie 실제 동작 | 배포 환경 없음. env 검증(production에서 Secure=false 거부)과 Cookie 옵션 단위로만 확인 |
| FastAPI 실행 | 이 PC의 스마트 앱 컨트롤 정책으로 uvicorn 실행 불가(이전 단계와 동일). pytest는 통과 |
| 스크린 리더 실기기, Safari·Firefox | 미실행(Chromium 계열 Edge만) |

## 6. 발견·해결한 문제

| # | 문제 | 해결 |
|---|---|---|
| 1 | 초대 수락 시 500 — `accepted_at`만 먼저 기록해 CHECK(`accepted_at`·`accepted_by_user_id` 동시 존재) 위반 | 사용자 생성 후 두 컬럼을 같은 조건부 UPDATE로 기록(통합 테스트가 발견) |
| 2 | 프론트엔드 로그인 성공 후 이동 안 됨 — 응답 봉투를 벗기지 않아 `activeMembership`이 undefined | `unwrap()`으로 `data.data` 반환 + 회귀 테스트(E2E가 발견, 단위 테스트는 모듈 mock으로 놓침) |
| 3 | 세션이 다른 기기에서 폐기돼도 화면이 만료 안내로 바뀌지 않음 | 복구 불가 401(`AUTH_SESSION_REVOKED` 등)도 세션 만료 콜백 호출 |
| 4 | Swagger 보안 스키마 이름(`cookie`)과 엔드포인트 참조(`remove_at`) 불일치 | `addCookieAuth(…, 'remove_at')` |
| 5 | `migrate dev`가 비대화형 환경에서 실행 거부 | `migrate diff --from-migrations … --script`로 SQL 생성·검토 후 `migrate deploy`(비파괴) |
| 6 | 기존 테스트 기대값(테이블 32개, 최신 마이그레이션 이름, 데모 기관 2개, Health e2e의 공개·CSRF) | STEP 05 변경에 맞게 갱신 |
| 7 | 계정 설정의 비밀번호 변경 버튼이 그리드 전체 폭으로 늘어남 | `justify-self-start` |
