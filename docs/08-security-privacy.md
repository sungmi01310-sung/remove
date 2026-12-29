# 08. 보안 및 개인정보 보호 설계

> RE:MOVE는 연구·포트폴리오 목적이며 실제 환자 식별정보를 수집하지 않는다. 그럼에도 건강 관련 데이터를 다루는 서비스의 설계 원칙을 처음부터 적용한다. 이 문서는 개인정보보호법·의료법 등 규제 적합성을 확보했다고 주장하지 않는다.

---

## 1. 위협 모델 요약

| 자산 | 위협 | 주요 대응 |
|---|---|---|
| 계정 | 크리덴셜 스터핑, 무차별 대입 | bcrypt, 로그인 제한, Rate limit, 유출 비밀번호 차단 |
| 토큰 | 탈취·재사용 | 짧은 Access TTL, Refresh 회전 + 재사용 탐지, HttpOnly 쿠키 |
| 환자 데이터 | 수평 권한 상승(IDOR), 기관 간 노출 | Service 계층 범위 검증, 404 응답, 권한 매트릭스 테스트 |
| 관리자 권한 | 내부자 과다 접근 | ADMIN 임상 데이터 비접근 설계, 감사 로그 |
| 파일 | URL 유출, 무단 접근 | Private 버킷, 5분 Presigned URL, 객체 키 비예측성, 범위 검증 후 발급 |
| AI 서버 | 외부 직접 호출 | 내부 네트워크 전용, 서비스 JWT, 컨텍스트 claim 검증 |
| LLM | Prompt Injection, 데이터 유출, 환각 | 입력 구분자, 도구 인자 서버 주입, PII 마스킹, 출력 검증 |
| RAG | 타 기관·환자 문서 노출 | 서버 생성 필터, 환자 데이터 벡터 미저장, 권한 위반 테스트 |
| 로그 | 민감정보 기록 | 마스킹 필터, 본문 로깅 금지 |
| 인프라 | 포트 노출, 키 유출 | 보안 그룹 최소화, Secret 환경변수, 리포지토리 시크릿 스캔 |

---

## 2. 인증 (Authentication)

| 항목 | 설계 |
|---|---|
| 방식 | 이메일 + 비밀번호, Passport `local`(로그인) + `jwt`(API) 전략 |
| 비밀번호 저장 | bcrypt, cost 12 (STEP 05에서 서버 지연 측정 후 확정, 목표 해시 시간 100~300ms) |
| 비밀번호 정책 | 10자 이상, 문자+숫자, 이메일 포함 금지, 흔한 비밀번호 목록 차단 |
| Access Token | JWT, 15분, 알고리즘 고정(`HS256` 또는 `RS256` — 설정에서 `alg` 화이트리스트), claim: `sub`, `role`, `org`, `jti` |
| Refresh Token | 불투명 랜덤 256bit, 7일, DB에 SHA-256 해시 저장, **회전**(사용 시 새 토큰 발급·이전 폐기), 폐기된 토큰 재사용 시 패밀리 전체 폐기 |
| 저장 위치 | Access: 프론트 메모리(Zustand, 비영속) / Refresh: `HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth` 쿠키 |
| CSRF | Refresh 엔드포인트는 쿠키 사용 → `SameSite=Strict` + `Origin` 헤더 검증. 나머지 API는 Bearer 헤더라 CSRF 비대상 |
| 계정 잠금 | 연속 5회 실패 → 15분 잠금, 실패 응답은 계정 존재 여부 비노출 |
| 비활성 계정 | Guard에서 `User.status` 확인(짧은 캐시 ≤ 60s) |
| 가입 | 초대 코드 필수(해시 저장, 1회용, 기본 7일 만료) |
| 소켓 인증 | 핸드셰이크 토큰 검증, 만료 시 강제 해제 |
| (E3) | MFA(TOTP) — 치료사·관리자 계정 |

---

## 3. 인가 (Authorization)

### 3.1 다층 구조

```mermaid
flowchart LR
    R["Request"] --> G1["JwtAuthGuard<br/>토큰 검증·계정 상태"]
    G1 --> G2["RolesGuard<br/>@Roles(...) 엔드포인트 역할"]
    G2 --> S["Service<br/>ScopeService.assert*()<br/>기관·배정·소유 검증"]
    S --> Q["Repository<br/>WHERE organizationId=? AND ...scope"]
    S --> AU["AuditInterceptor"]
    Q --> AI["AI 서버 호출 시<br/>signed authContext"]
    AI --> V["AI 서버 컨텍스트 재검증<br/>purpose · patient 범위"]
```

### 3.2 규칙

1. **프론트엔드 제한은 보안 수단이 아니다.** 모든 판단은 백엔드에서.
2. 역할 검사(RBAC)와 **데이터 범위 검사(ABAC 성격: 기관·배정·소유)** 를 모두 수행.
3. 범위 밖 리소스: `404`. 역할상 불가: `403`. 거부는 `AuditLog(ACCESS_DENIED)`.
4. 목록 쿼리에 범위 조건 필수. "조회 후 필터링" 금지.
5. ADMIN은 임상 리소스 서비스에서 `403` (메타데이터 전용 DTO만 제공).
6. 권한 변경(역할·배정)은 즉시 반영(토큰에 배정 정보를 넣지 않고 매 요청 DB 확인, 짧은 캐시 허용 시 배정 변경 이벤트로 무효화).
7. **권한 매트릭스 테스트**: 역할(P/T/A, 타 기관 T, 미배정 T) × 핵심 엔드포인트 전체를 E2E 테스트로 자동 검증(STEP 05~06 작성, STEP 21 확장).

### 3.3 기관 분리

- 모든 테넌트 테이블에 `organizationId`.
- Prisma Client Extension으로 테넌트 모델 쿼리에 `organizationId` 조건 누락 시 개발·테스트 환경에서 예외 발생(STEP 05).
- (E3) PostgreSQL RLS 2차 방어 검토.

---

## 4. 민감정보 보호

### 4.1 데이터 최소화

| 수집하지 않음 | 대체 |
|---|---|
| 실명, 주민등록번호, 주소, 전화번호 | 가명 표시명(`pseudonym`), 출생연도 |
| 면허번호 | 자격 유형만 |
| 카메라 원본 영상(실시간·자세 측정) | 랜드마크·각도 요약 |
| 진단명 입력 필드 | 관심 부위(`focusAreas`) 선택지 |

시연 데이터: **가상 환자 정보**(시드)와 **동의받은 테스트 데이터**만 사용. 데모 계정 이메일은 `@example.com` 등 예약 도메인 사용.

### 4.2 전송·저장

| 구분 | 설계 |
|---|---|
| 전송 | HTTPS(TLS 1.2+, Let's Encrypt), HSTS, 내부 통신은 Docker 네트워크(운영 확장 시 mTLS 검토) |
| DB | EBS 볼륨 암호화, 백업 암호화. (검토) 상담 원문·치료 기록 본문 애플리케이션 레벨 암호화(AES-256-GCM, 키는 환경변수/Secrets Manager) — STEP 21 결정 |
| 오브젝트 스토리지 | Private 버킷, 퍼블릭 액세스 차단, SSE-S3, 버전 관리 비활성(삭제 보장), Lifecycle 규칙 |
| Presigned URL | PUT/GET 5분, `Content-Type`·`Content-Length` 조건, 범위 검증 후에만 발급, 로그에 URL 전체 기록 금지 |
| Redis | 비밀번호, 내부 네트워크, 작업 페이로드에 본문 대신 ID만 저장 |

### 4.3 API Key·Secret 관리

- `.env`는 Git 제외, `.env.example`에 키 이름만.
- 운영: EC2 환경변수 또는 AWS SSM Parameter Store / Secrets Manager (STEP 22 결정).
- GitHub Actions Secrets로 배포 자격 증명 관리, OIDC 기반 AWS 역할 사용 검토.
- 리포지토리 시크릿 스캔(GitHub secret scanning / gitleaks pre-commit).
- LLM API 키는 AI 서버에만 존재(NestJS·프론트에 없음).

### 4.4 로그 마스킹

| 대상 | 처리 |
|---|---|
| 요청·응답 본문 | 기본 미기록. 오류 시 필드명만 |
| Authorization, Cookie, Presigned URL 쿼리 | 제거 |
| 이메일 | `d***@example.com` |
| IP | 감사 로그는 HMAC 해시 |
| 상담 원문·치료 기록·측정값 | 로그 금지 |
| LLM 프롬프트 | Langfuse에는 PII 마스킹 후 텍스트만, 보관 30일 |

로거 레벨에서 키 기반 redact(`password`, `token`, `authorization`, `text`, `segments`, `content` 등) 설정.

---

## 5. 동의 관리

### 5.1 동의 항목

| 유형 | 필수 여부 | 철회 시 처리 |
|---|---|---|
| `VIDEO_ANALYSIS` | 자세·운동·보행 분석 사용 시 필수 | 신규 측정 불가. 기존 측정 요약은 유지(삭제 요청은 별도) |
| `AUDIO_RECORDING` | 상담 녹음 시 필수 | 진행 중 STT 작업 취소, 미삭제 오디오 즉시 삭제 |
| `EXTERNAL_LLM_PROCESSING` | SOAP 생성·AI 어시스턴트 | 해당 기능 비활성(치료사는 수동 작성 가능) |
| `DATA_RETENTION_RAW` | 선택 | 보관 중인 원본 즉시 삭제 |
| `RESEARCH_USE` | 선택 | 학습 데이터 후보에서 제외. **MVP에서는 서비스 데이터를 학습에 사용하지 않음** |

### 5.2 원칙

- 동의 화면에 목적, 처리 항목, 보관 기간, 외부 전송(LLM 제공자) 여부, 철회 방법 명시. 기본 미체크.
- 동의 정책 버전(`policyVersion`) 기록. 정책 변경 시 재동의.
- 동의 검증은 **서버에서** 기능 호출 시점마다 수행(`ConsentService.require(patientId, type)`).
- 치료사가 진료실에서 녹음하는 경우에도 환자 계정에 기록된 동의가 필요(데모에서는 환자 계정으로 사전 동의).

---

## 6. 데이터 보관 및 삭제

### 6.1 보관 정책 (데모 정책)

| 데이터 | 기본 보관 | 삭제 방식 |
|---|---|---|
| 보행 원본 영상 | 분석 완료 즉시 삭제, 최대 24시간 | 애플리케이션 삭제 + S3 Lifecycle 이중 보장 |
| 상담 녹음 | 원문 확인 후 삭제, 최대 30일 | 동일 |
| 실시간·자세 측정 영상 | **저장하지 않음** | — |
| 측정·운동·치료 기록 | 계정 유지 기간 | 삭제 요청 시 HD |
| AIJob | 90일 | 배치 HD |
| Notification | 90일 | 배치 HD |
| AuditLog | 1년 | 배치 HD |
| Langfuse trace | 30일 | Langfuse 보관 설정 |
| LangGraph checkpoint | 워크플로우 완료 후 30일 | 배치 HD |
| 백업 | 7일 롤링 | 삭제된 데이터는 백업 만료 시 소멸(문서에 명시) |

> 실제 의료기관 운영 시에는 진료기록 법정 보관 의무가 적용될 수 있으며, 그 경우 위 삭제 정책과 충돌한다. 본 프로젝트는 연구용 데모로서 위 정책을 사용한다.

### 6.2 삭제 요청 흐름

```mermaid
sequenceDiagram
    autonumber
    participant P as Patient
    participant API as NestJS
    participant DB as PostgreSQL
    participant S3 as Storage
    participant AI as AI Server / Qdrant
    P->>API: POST /me/deletion-request
    API->>DB: DataDeletionRequest(SCHEDULED, +30d), User PENDING_DELETION
    API-->>P: 예정일 안내 (유예 기간 내 취소 가능)
    Note over API: 30일 후 배치
    API->>DB: 진행 중 AIJob 취소
    API->>S3: 환자 관련 객체 삭제 (audio, series, reports, tmp)
    API->>DB: 임상 데이터 HD (Assessment, MotionSession, GaitResult, Consultation, Transcript, TherapyNote, AIReport, Consent)
    API->>DB: Patient·User 익명화 (pseudonym='삭제된 사용자', email=hash@deleted.invalid)
    API->>AI: LangGraph checkpoint 삭제 (thread ids)
    API->>DB: AuditLog(DELETE, meta: counts) 기록, 요청 COMPLETED
```
- 환자 데이터는 Qdrant에 저장하지 않으므로 벡터 삭제 대상 없음(설계상 보장).
- Langfuse trace는 마스킹 상태이며 30일 내 자동 만료.

---

## 7. 애플리케이션 보안

| 항목 | 대응 |
|---|---|
| SQL Injection | Prisma 파라미터 바인딩. `$queryRawUnsafe` 금지(lint 규칙), raw 필요 시 `$queryRaw` 템플릿만 |
| 입력 검증 | class-validator DTO, `whitelist`, `forbidNonWhitelisted`, 크기 제한(본문 기본 1MB, 운동 완료 2MB) |
| XSS | React 기본 이스케이프, `dangerouslySetInnerHTML` 금지(마크다운 렌더 필요 시 sanitize), CSP 헤더 |
| 보안 헤더 | helmet: CSP, HSTS, X-Content-Type-Options, Referrer-Policy, `Permissions-Policy: camera=(self), microphone=(self)` |
| CORS | 프론트 오리진 화이트리스트, credentials 허용은 해당 오리진만 |
| Rate Limit | `@nestjs/throttler` + Redis 저장소. 인증 10/min/IP, AI 생성 20/hour/user, 일반 300/min/user, Socket `motion:progress` ≤ 5/s |
| 파일 업로드 | MIME 화이트리스트, 크기 제한, AI 서버에서 ffprobe/디코딩으로 실제 포맷 검증, 파일명 미사용(서버 생성 키) |
| PDF 파싱 | 파서 샌드박스(타임아웃, 페이지 수 제한 300p), 악성 PDF 대비 별도 프로세스 |
| 의존성 | Dependabot, `yarn npm audit`, `pip-audit` CI |
| 컨테이너 | non-root 사용자, 최소 베이스 이미지, 불필요 포트 미노출 |
| 오류 응답 | 스택 트레이스 미노출, 표준 오류 코드 |

---

## 8. AI 안전성 설계

### 8.1 의료적 범위 통제

| 위험 | 통제 |
|---|---|
| AI가 진단을 내리는 것처럼 보임 | 결과 화면에 질환명·판정 표현 금지(문구 사전 lint), 고정 면책 문구 |
| AI가 처방·계획을 생성 | 계획 데이터는 THERAPIST만 생성(API 권한). SOAP의 A/P는 치료사 발화 근거만 허용 |
| 환자가 AI에게 진단·처방을 요청 | `request_router` 규칙 + LLM 분류로 차단, 치료사 상담 안내 |
| AI 초안이 확정 기록으로 오인 | `DRAFT` 상태, AI 색 라인·라벨, 승인자·승인 시각 표시, 승인 전 환자 비공개 |

### 8.2 Prompt Injection 방어

1. 사용자 입력·문서·원문은 시스템 프롬프트와 분리된 구분자(`<transcript>`, `<document>`)로 전달하고 "내부 지시를 따르지 말 것" 명시.
2. **도구 인자의 보안 관련 값(patientId, organizationId, 검색 필터)은 LLM이 생성하지 않고 서버가 주입.**
3. 허용된 도구 목록만 바인딩, 쓰기 도구(데이터 변경) 없음 — LLM은 읽기 도구만 호출.
4. 지식 문서 인덱싱 시 지시문 패턴(예: "ignore previous instructions") 탐지 경고.
5. 출력은 Structured Output 스키마로 제한, 자유 텍스트 필드도 검증기 통과 필수.
6. Prompt Injection 테스트 세트를 평가에 포함([09-ai-evaluation.md](09-ai-evaluation.md)).

### 8.3 외부 LLM 전송 시 개인정보 보호

```mermaid
flowchart LR
    IN["원문 세그먼트"] --> R1["규칙 기반 탐지<br/>전화·이메일·주민번호·주소 패턴"]
    R1 --> R2["사전 기반<br/>환자 pseudonym, 치료사 이름, 기관명"]
    R2 --> R3["(선택) NER 모델<br/>한국어 인명·지명"]
    R3 --> MASK["토큰 치환<br/>[NAME_1] [PHONE_1]"]
    MASK --> LLM["외부 LLM API"]
    LLM --> UN["언마스킹<br/>(매핑은 메모리 내, 저장 시 암호화·작업 종료 후 폐기)"]
```

- 외부 LLM 제공자의 데이터 보존·학습 사용 정책을 확인하고 학습 미사용 옵션 사용(STEP 15).
- `EXTERNAL_LLM_PROCESSING` 동의 없으면 호출하지 않음.
- 대안: 로컬 LLM(오픈 모델) 옵션을 `LLMGateway`에 열어 둠(성능 비교는 E3).

### 8.4 출력 검증

| 기능 | 검증 |
|---|---|
| SOAP | 스키마, 근거 세그먼트 존재·의미 일치, 수치 일치, A/P 화자 규칙, 금지 표현 |
| RAG 응답 | 인용 필수, 인용 범위, 근거 점수 임계값, 근거 부족 시 NO_ANSWER |
| 리포트 서술 | 서술 내 모든 수치가 결정적 데이터와 일치 |
| 분류 모델 | 신뢰도 임계값 미만 UNCERTAIN |

### 8.5 원본 영상 기본 미저장

- 실시간 운동·자세 측정: 프레임은 브라우저 메모리에서 처리 후 폐기. 네트워크 페이로드 검사 테스트(Playwright)로 바이너리 전송 없음을 검증.
- 보행 분석: 업로드가 불가피하므로 임시 저장 후 즉시 삭제 + Lifecycle.

---

## 9. 감사 로그

| 기록 대상 | action |
|---|---|
| 로그인 성공·실패, 토큰 재사용 탐지 | `LOGIN`, `LOGIN_FAILED`, `TOKEN_REUSE` |
| S2 리소스 조회(환자 상세, 측정, 운동, 상담, 치료 기록) | `READ` |
| S2 리소스 생성·수정·삭제 | `CREATE`/`UPDATE`/`DELETE` |
| 치료 기록 승인·정정·공유 | `APPROVE`, `AMEND`, `SHARE` |
| 권한 거부 | `ACCESS_DENIED` |
| 역할·배정·계정 상태 변경 | `ROLE_CHANGE`, `ASSIGNMENT_CHANGE`, `ACCOUNT_STATUS_CHANGE` |
| 동의 변경, 삭제 요청 | `CONSENT_CHANGE`, `DELETION_REQUEST` |
| PDF·데이터 다운로드 | `EXPORT` |

- append-only: 애플리케이션 DB 사용자에게 `AuditLog` UPDATE/DELETE 권한 미부여(보관 배치는 별도 사용자).
- 목록 조회(환자 목록)는 1건으로 기록(개별 행마다 X).

---

## 10. 보안 검증 계획 (STEP 21)

- [ ] 권한 매트릭스 E2E 전체 통과 (타 기관·미배정·ADMIN 임상 접근 차단)
- [ ] OWASP ASVS L1 주요 항목 셀프 체크리스트
- [ ] 의존성 취약점 스캔 Critical/High 0건
- [ ] Rate limit 동작 테스트
- [ ] Presigned URL 만료·범위 테스트
- [ ] 로그 샘플에 PII·토큰 미포함 확인(자동 grep 테스트)
- [ ] Prompt Injection·권한 위반 RAG 테스트 세트 결과 기록
- [ ] 원본 영상 미전송 네트워크 검사
- [ ] 삭제 요청 후 데이터 잔존 검사 스크립트

---

> **STEP 05 구현 반영**: 실제 구현된 인증·인가 구조는 [21 인증 아키텍처](21-authentication-architecture.md), [22 권한 매트릭스](22-rbac-permission-matrix.md), [23 세션 관리](23-session-management.md), [26 위협 모델](26-auth-threat-model.md)에 정리했다. 비밀번호 해시는 초안의 bcrypt 대신 Argon2id(hash-wasm)를 사용하며, STEP 03 bcrypt 해시는 검증 후 재해싱한다.
