# STEP 06.5 통합 점검 결과 (Full-Stack Audit & Stabilization)

- 점검일: 2026-12-29 · 대상: STEP 01~06 전체(커밋 전 작업 트리) · 디자인 변경 없음 · 새 AI 기능 없음
- 판정은 실제 실행한 명령·테스트 결과만 근거로 한다. 기능별 상태: [step06-5-feature-matrix](step06-5-feature-matrix.md) · 남은 작업: [development-backlog](development-backlog.md)

## 1. 점검 방법

| 영역 | 방법 |
|---|---|
| 구조·문서 | README·docs 01~35, 모듈·라우트·스키마·마이그레이션·CI·환경변수 확인 |
| 미구현 탐지 | `TODO/FIXME/NotImplemented/Mock/Dummy/Placeholder/Math.random/setTimeout` 검색 후 사용처 판정 |
| Frontend↔Backend | 실제 인증 모드의 모든 보호 페이지(역할 그룹 52개)가 실제 모드를 분리하는지 전수 확인, E2E로 실제 API 흐름 검증 |
| 접근 권한 | 권한 전수 점검 테스트 신규 작성(관계없는 사용자로 STEP 06 읽기 17종·쓰기 18종 직접 호출) |
| DB | migrate status·drift(dev·test), CHECK·트리거·복합 FK 테스트, Seed 멱등 |
| AI 준비 | FastAPI 앱 TestClient·pytest·ruff, uvicorn 실행 시도, NestJS AI 연동 모듈 |
| 인프라 | Docker·Redis·WSL 설치 여부, 포트 확인 |
| 보안 | Secret 대조 검사(값 미출력), 공개 API 목록, CORS·CSRF, 브라우저 저장소, 응답 필드 |

## 2. 발견된 문제

| 우선순위 | 문제 | 원인 | 관련 파일 | 수정 |
|---|---|---|---|---|
| P0 | 없음 — 권한 우회·데이터 노출·데이터 손실 경로를 찾지 못함(권한 전수 점검 2xx 0건) | — | `test/rehab/08-permission-sweep.rehab-spec.ts` | — |
| **P1** | 실제 인증 모드에서 29개 페이지가 STEP 04 시연 데이터를 표시(AI 자세 분석의 가짜 처리 애니메이션, 상담·리포트·지식 검색 가상 결과, 이미 구현된 일정·수행 기록도 가상 데이터) — STEP 06 원칙(합성 AI 데이터는 시연 모드 안에서만) 위반 | STEP 04 페이지에 실제/시연 모드 분리가 없었음 | `app/(patient|therapist|admin)/**/page.tsx` 29개 | ✅ 수정 |
| **P1** | 관리자 운영 요약(`/admin`)이 실제 데이터 아래에 시연 통계·AI 작업·감사 로그 목록을 함께 표시 | `ModeSwitch` 바깥에 시연 컴포넌트 | `app/(admin)/admin/page.tsx` | ✅ 수정 |
| P2 | Redis 미설치 → Redis 요청 제한 저장소 실서버 검증 불가 | 개발 PC 환경 | `rate-limit/rate-limit.store.ts` | 환경 BLOCKED(CI 구성됨) |
| P2 | Docker·WSL 미설치 → Compose·Dockerfile·컨테이너 헬스 검증 불가 | 개발 PC 환경 | `docker-compose.yml`, `apps/*/Dockerfile` | 환경 BLOCKED |
| P2 | uvicorn 실행 불가(`_ctypes` DLL을 애플리케이션 제어 정책이 차단) → FastAPI 프로세스·NestJS↔FastAPI 실통신 검증 불가 | Windows 애플리케이션 제어(Smart App Control) | `apps/ai-server` | 환경 BLOCKED(앱은 TestClient로 검증) |
| P2 | type-aware oxlint(`tsgolint.exe`) 실행 차단 | 동일 정책 | `apps/backend/package.json lint` | 대체 검사(비 type-aware oxlint + tsc)로 통과, 환경 BLOCKED |
| P2 | E2E가 CI에 없음 | STEP 05부터 로컬 실행만 | `.github/workflows/ci.yml` | Backlog |
| P2 | STEP 06 쓰기 API에 요청 제한 없음(인증 라우트만) | 범위 | `rate-limit/*` | Backlog |
| P2 | 인증·세션 재검증이 요청당 약 10 쿼리 | STEP 05 설계(매 요청 DB 검증) | `jwt.strategy.ts`, `session.service.ts` | Backlog(측정값 기록) |
| P2 | 운동 콘텐츠 DRAFT 동시 편집에 OCC 없음(마지막 저장 우선) | 범위 | `exercises.service.ts` | Backlog |
| P2 | 치료사 Membership 비활성화 시 담당 관계는 ACTIVE로 남음(접근은 가드가 차단, 배정 통계에는 포함) | 정책 미정 | `organizations.service.ts` | Backlog(정책 결정 필요) |
| P2 | `GET /patients/me/rehab-plans`가 계획별 상세를 개별 조회(최대 20건) | 구현 단순화 | `rehab-plans.service.ts listMine` | Backlog |
| P3 | 오래된 안내 문구 3곳(실제 모드 배너 "STEP 06 연결 전까지", 시연 배너 "STEP 05에서 연결", 환자 내 정보 "프로필 수정 STEP 05") | 단계 진행 후 미갱신 | `auth-mode-banner.tsx`, `demo-mode-banner.tsx`, `patient/profile/page.tsx` | ✅ 수정 |
| P3 | 환자용 동의 화면·템플릿 생성/수정 화면 없음(API는 있음) | 범위 | — | Backlog |

## 3. 실제 수정 사항

1. **실제 모드 시연 데이터 차단(P1)** — 29개 페이지를 `ModeSwitch(demo, auth)`로 분리. 시연 모드는 STEP 04 화면 그대로(디자인 변경 없음).
   - 미구현 기능 23개(AI 자세·운동·보행, 상담·STT, 치료 일지, RAG, 리포트, 알림, 치료사 일정, AI 작업·모델, 기관·시스템 관리): `PendingFeature` — "실제 연동 미완료 · 기록 없음 · 예정 단계" 표시, 가짜 분석·애니메이션 미실행(`features/rehab/pending-feature.tsx`).
   - 이미 구현된 기능 3개는 실제 API 화면으로 연결: 환자 재활 일정(`MySchedulesReal`), 수행 기록(`MySessionsReal`), 치료사 운동 수행 현황(`RecentSessionsReal`) — `features/rehab/history-real.tsx`.
   - 운동 상세(시연)·자세 측정 상세 등 [id] 페이지도 실제 모드에서는 안내 화면.
2. **관리자 운영 요약(P1)** — 시연 통계·패널을 시연 분기로 이동, 실제 모드는 운영 요약 + 기관 현황만.
3. **문구(P3)** — 배너·프로필 안내를 현재 단계에 맞게 수정.
4. **회귀 방지 테스트**
   - `08-permission-sweep.rehab-spec.ts`(7건): 다른 기관 ADMIN·THERAPIST·PATIENT, 같은 기관 비담당 치료사, 다른 환자, 관리자의 임상 경로로 STEP 06 읽기 17종·쓰기 18종을 직접 호출 → 2xx 0건. 민감 필드 미노출, 비활성 Membership·사용자 차단, CSRF 누락 403.
   - E2E 07: 실제 모드 미구현 화면은 개발 예정 안내만(본문에 시연 표기 없음), 수행 기록은 실제 Seed 데이터, 관리자 요약에 시연 패널 없음.

## 4. 미완료 · 계획적 연기

| 기능 | 연기 이유 | 예정 단계 |
|---|---|---|
| Pose Estimation·자세 분석 | AI 서버·모델 연동 필요 | STEP 07~09 |
| 실시간 운동 분석·Socket.IO | 동일 | STEP 10, 13 |
| 동작 분류 학습 | 데이터·학습 필요 | STEP 11 |
| 보행 분석 | 동일 | STEP 12 |
| Whisper·LLM 일지 | 음성 동의·모델 연동 | STEP 14~15 |
| RAG·LangGraph | 지식 문서·벡터 DB | STEP 16~17 |
| 대시보드 AI 지표·리포트·알림 | 분석 결과 필요 | STEP 18~19 |
| 이메일(비밀번호 찾기·초대 메일) | 이메일 서비스 미도입 | 미정 |
| 동의 화면·템플릿 편집 화면 | STEP 06 범위 밖(API 제공) | STEP 07 전후 보완 가능 |

## 5. 테스트 실행 결과(STEP 06.5 수정 후 최종)

| 명령 | Pass | Fail | Skip |
|---|---|---|---|
| `yarn typecheck` | ✓ | 0 | — |
| `yarn lint:frontend` (ESLint, 경고 0) | ✓ | 0 | — |
| `oxlint --deny-warnings` (backend, 비 type-aware) | ✓ | 0 | — |
| `yarn lint:backend` (type-aware) | — | — | BLOCKED |
| `prisma validate` · `migrate status` · `db:drift`(dev·test) | ✓ | 0 | — |
| `yarn test:backend` | 147 | 0 | 3(Redis) |
| `yarn test:database` | 48 | 0 | 0 |
| `yarn test:auth` | 94 | 0 | 0 |
| `yarn test:rehab` | 76 | 0 | 0 |
| `yarn test:shared` | 38 | 0 | 0 |
| `yarn test:frontend` | 78 | 0 | 0 |
| E2E (Edge) | 23 | 0 | 0 |
| AI Server `pytest` · `ruff` | 53 · ✓ | 0 | — |
| `build:backend` · `build:frontend` | ✓ | 0 | — |

## 6. 인프라 확인 결과

| 항목 | 상태 | 근거 · 사용자 조치 |
|---|---|---|
| PostgreSQL | ✅ 사용 가능 | Windows 서비스 `postgresql-x64-18` Running, dev(`remove_db`)·test(`remove_test`) 마이그레이션 최신·drift 없음 |
| Redis | ❌ 미설치 | `redis-server`/`redis-cli`/Memurai 없음, 6379 연결 거부. 설치 예: Docker(`docker run -p 6379:6379 redis:8`) 또는 Memurai/WSL Redis → `REDIS_TEST_URL=redis://127.0.0.1:6379 yarn test:backend`, `RATE_LIMIT_STORE=redis`로 실행 |
| Docker | ❌ 미설치 | `docker` 없음, WSL 미설치. Docker Desktop 설치(WSL2 필요: `wsl --install`) 후 `docker compose up -d --build`, `docker compose ps`로 헬스 확인. 루트 `.env`에 `JWT_ACCESS_SECRET`·`CSRF_SECRET`·`POSTGRES_PASSWORD` 필요 |
| FastAPI | ⚠ 앱 정상 / 프로세스 차단 | pytest 53·ruff 통과, TestClient `/health/live` 200 + `x-request-id` 전파. uvicorn은 애플리케이션 제어 정책이 `_ctypes` DLL 차단 → Docker 컨테이너 실행 또는 정책 예외(사용자 판단) 필요 |
| CI/CD | ✅ 구성 / ⚠ STEP 06 미실행 | STEP 05 CI 5개 작업 통과 이력. STEP 06에서 `test:rehab` 단계 추가(미푸시라 미실행). E2E 미포함 |

시스템 프로그램은 사용자 승인 없이 설치하지 않았다. 운영 설정(쿠키 Secure·Redis 강제·Secret 필수)을 완화하지 않았다.

## 7. STEP 07 진입 준비 상태: **CONDITIONAL**

코드·데이터 측면은 준비되었다: AI 분석 관계(`MotionSession`↔`ExerciseSession`·`RehabPlanVersion`, 검토 상태 분리), `AnalysisContext`(서버 생성·동의 확인), 결과 계약, AI 서버 계약·테스트(pytest 53), Request ID 전파, `AIJob` 모델이 있다. 권한·무결성 회귀 테스트도 충분하다.

다만 **로컬 실행 검증 조건**이 남아 있다.

| 필수 선행 조건 | 이유 |
|---|---|
| ① FastAPI를 실제 프로세스로 띄울 수 있는 환경 — Docker Desktop(권장) 또는 애플리케이션 제어 정책 조정 | 현재 uvicorn 실행 불가 → NestJS↔FastAPI 실통신·타임아웃·오류 처리 검증 불가 |
| ② Redis(BullMQ 작업 큐) — Docker 또는 로컬 설치 | STEP 07 비동기 분석 작업 큐 |
| ③ 서비스 간 인증 방식 결정(내부 토큰/네트워크 제한) | AI 서버 엔드포인트 보호 |
| ④ STEP 05·06 변경 커밋·푸시 후 CI(`test:rehab` 포함) 통과 확인 | 현재 작업 트리 미커밋 |

①·②가 불가능하면 STEP 07은 "코드·단위 테스트만" 진행하고 통합 검증은 CI(GitHub Actions, Redis 서비스 포함)에서 수행하는 조건부 진행을 권장한다.

## 8. 포트폴리오 기술 어필 포인트(실제 구현·검증 기준)

- **Multi-Tenant 격리를 DB까지**: 모든 자식 엔티티 `(organizationId, parentId)` 복합 FK + 서버 컨텍스트 기반 조회. 권한 전수 점검에서 다른 기관 3역할의 직접 호출 2xx 0건.
- **경쟁 조건을 잠금으로 해결**: 담당 종료와 진행 중 쓰기를 `FOR SHARE`/`UPDATE`로 직렬화, 동시 배정 3건 → 1건만 성공(부분 유니크).
- **State Machine 이중 방어**: 서비스 정책 + PostgreSQL 트리거, 활성화 실패 시 일정·버전·감사 로그 전부 롤백을 테스트로 증명.
- **Optimistic Concurrency + 409 UX**: 동시 수정 200/409, 화면에서 최신 내용 불러오기 안내.
- **Idempotency**: 같은 키 동시 시작 → 세션 1개, 기록 (세션, 항목) 1행.
- **Data Versioning**: 계획 스냅샷(append-only), 수행 기록 목표 Snapshot — 계획 변경 후에도 과거 목표 유지(E2E 06).
- **AI-Ready 설계**: 처리 상태와 검토 상태 분리, 서버 생성 AnalysisContext·동의 확인, 가짜 AI 결과 금지(실제 모드 개발 예정 안내까지 E2E로 고정).
- **측정 기반 성능 분석**: 합성 1,200명·일정 2.4만 건에서 p95 15ms 이하, 쿼리 수 고정(N+1 없음), 통계 미갱신 시 146ms → ANALYZE 후 9ms를 원인 분석으로 기록.
- **실제 DB 통합 테스트 + 실제 업무 E2E**: 단위·통합·E2E 총 500건+ 실행 결과만 기록.
