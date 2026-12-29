# 26. 인증 위협 모델 (STEP 05)

> 합성 데이터 기반 포트폴리오 프로토타입의 위협 분석이다. 실제 의료기관 보안 인증(ISMS-P 등)이나 의료기기 요건을 충족한다고 주장하지 않는다.

## 1. 보호 대상과 경계

- 자산: 계정 자격 증명, 세션(Access/Refresh), 환자 데이터(가명·측정·상담 — 현재 합성 데이터), 기관 경계, 감사 로그
- 신뢰 경계: 브라우저 ↔ NestJS(HTTP, Cookie) / NestJS ↔ PostgreSQL·Redis / (향후) NestJS ↔ FastAPI
- 공격자: 비로그인 외부인, 다른 환자, 같은 기관 비담당 치료사, 다른 기관 사용자, 탈취한 토큰 보유자, 악성 웹사이트(CSRF)

## 2. 위협별 대응 (포트폴리오 정리)

| 위협 | 시나리오 | 대응 | 검증 테스트 |
|---|---|---|---|
| **Broken Access Control** | 환자가 치료사 API 호출, 치료사가 관리자 API 호출 | 전역 JwtAuthGuard 기본 거부 + `@Roles` RolesGuard(서버 Membership 역할) + 프론트 AuthGate(UX) | 05-rbac 역할 기반 접근, 03 @Public 범위 |
| **IDOR** | URL의 patientId를 다른 환자로 바꿈 | PatientAccessPolicy: 기관 일치 + 본인/활성 담당 확인, 거부는 404(존재 비공개), 서비스 조회도 ctx 기관 범위 | 05-rbac 타 환자·비담당·타 기관·관리자 404 |
| **다른 기관 데이터 접근** | organizationId 경로 값 변조, 타 기관 Membership ID로 상태 변경 | OrganizationGuard(경로 ≠ 현재 기관 → 403), 서비스는 경로 값 대신 ctx.organizationId 사용, DB 복합 FK | 05-rbac 기관 격리 |
| **JWT 탈취·세션 폐기** | 탈취된 Access Token 사용 | HttpOnly(스크립트 접근 불가), 15분 수명, **모든 요청에서 DB 세션 확인** → 로그아웃·세션 종료·비밀번호 변경·비활성화 즉시 무효 | 03 세션 폐기·비활성 후 거부, E2E 다른 기기 로그아웃 |
| **JWT 위조** | role 변조, alg=none, 다른 알고리즘·키, iss/aud 혼동 | HS256 고정, iss·aud 검증, Secret 32자+ 필수·예시 값 거부, role은 판단 근거 아님 | 03 변조·none·HS512·iss·aud, 위조 role 무시 |
| **Refresh Token Replay** | 탈취한 Refresh로 갱신 | 불투명 난수 + 해시 저장, 매회 Rotation, **사용된 토큰 재제출 시 세션 전체 폐기**, 원자적 조건부 UPDATE로 동시 사용 1건만 성공 | 04 재사용·동시 Refresh |
| **CSRF** | 악성 사이트가 로그인된 사용자의 브라우저로 상태 변경 요청 | Origin(Referer) 허용 목록 + 세션 결합 HMAC CSRF 토큰(Header==Cookie, 서명, 세션 일치), SameSite=Lax 보조 | 06-csrf-cors 전부 |
| **Login CSRF** | 공격자 계정으로 피해자를 로그인시킴 | 로그인도 Origin + 익명 CSRF 토큰 필요 | 06 Origin 없음 로그인 403 |
| **Brute Force / Credential Stuffing** | 비밀번호 대입 | 이메일+IP 실패 5회/15분 차단(검증 전 429), 라우트 IP 제한, Redis 공유, 장애 시 fail closed, Argon2id(느린 해시) | 07-rate-limit |
| **계정 열거·타이밍** | 응답 차이로 가입 여부 확인 | 로그인 실패 메시지·코드 통일, 없는 계정도 더미 해시 검증 | 02 같은 401, 응답 시간 비율 |
| **Privilege Escalation** | 가입 시 ADMIN 지정, 프로필 수정으로 역할 변경, 초대 없이 치료사 권한 | 공개 가입은 항상 PATIENT(서버 결정), DTO 화이트리스트, 치료사는 ADMIN 초대(THERAPIST만, DB CHECK), 기관 전환은 본인 활성 Membership만 | 01 역할 지정 400, 08 초대 권한, 05 전환 |
| **Mass Assignment** | PATCH /users/me에 role·status·passwordHash·email 포함 | `forbidNonWhitelisted` 400 + 서비스에서 허용 필드만 명시 매핑(요청 객체를 update에 전달하지 않음) | 08 Mass Assignment 5종 |
| **초대 악용** | 초대 토큰으로 기존 계정 탈취·비밀번호 변경, 토큰 재사용 | 기존 계정은 그 계정 로그인 필요, 이름·비밀번호 변경 불가, 일회성 원자적 수락, 만료·폐기, 토큰 해시 저장·로그 미기록, URL fragment 전달 | 08 초대 |
| **민감정보 노출** | 응답·로그·감사 로그에 비밀번호·토큰·해시 | 명시적 select·Response 매핑, redact, 접근 로그는 경로만, 감사 metadata 제한 | 02 로그 검사, 08 감사 검사, E2E Storage 검사 |
| **세션 고정** | 로그인 전 식별자를 로그인 후 재사용 | 로그인마다 새 세션·새 토큰·새 CSRF(세션 결합) 발급 | 02 로그인 Cookie 재설정 |
| **안전하지 않은 설정** | 운영에서 Secure 끔, 와일드카드 CORS, memory 요청 제한, 초대 토큰 노출 | env 검증이 시작을 거부 | env.validation.spec |

## 3. 남은 위험 (Residual Risk)

| 위험 | 현재 상태 | 향후 |
|---|---|---|
| XSS로 인한 세션 오남용 | 토큰은 HttpOnly라 탈취 불가하지만, XSS가 있으면 사용자 권한으로 요청 가능 | CSP 강화(Next.js nonce), 입력 렌더링 점검 |
| 가입 이메일 존재 노출(409) | 요청 제한으로 완화 | 이메일 인증 도입 시 응답 통일 |
| MFA 없음 | 최소 15자 정책으로 보완 | TOTP/WebAuthn |
| 감사 로그 best-effort 이벤트 누락 가능 | DB 장애 시 서버 로그에만 남음 | 외부 로그 수집(셀프 호스팅) |
| 서비스 간 인증 | 아직 AI 서버 연동 없음 | STEP 07에서 내부 서명 키/mTLS |
| 동시 Refresh 시 세션 폐기(보안 우선 정책) | 같은 탭·탭 간 직렬화로 회피 | 필요 시 짧은 재사용 허용 창(grace) 검토 |
