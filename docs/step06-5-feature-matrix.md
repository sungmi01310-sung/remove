# STEP 06.5 기능 구현 상태 매트릭스

판정 기준: 파일 존재가 아니라 **Controller·Service·DB 접근·Frontend 연결과 실제 테스트 결과**로 판정했다(2026-12-29 기준).

| 상태 | 의미 |
|---|---|
| IMPLEMENTED_VERIFIED | 실제 구현 + 자동 테스트(통합·E2E) 통과 |
| IMPLEMENTED_UNVERIFIED | 구현되었으나 이 환경에서 실행 검증 못함 |
| PARTIAL | 일부만 구현 |
| MOCK_ONLY | 시연 모드 가상 화면만 존재(실제 모드는 개발 예정 안내) |
| DEFERRED | 로드맵상 이후 단계로 계획적 연기 |
| BLOCKED | 환경 문제로 실행·검증 불가 |

## 1. STEP 01~06 핵심 기능

| 기능 | 요구사항 | 구현 | 검증 | 관련 파일 | 비고 |
|---|---|---|---|---|---|
| 회원가입 | 환자 공개 가입(지정 기관), 비밀번호 정책 | IMPLEMENTED_VERIFIED | auth 01(16) · E2E | `auth/auth.service.ts`, `features/auth/register-form.tsx` | 비밀번호 찾기·이메일 인증은 DEFERRED(이메일 서비스 없음) |
| 로그인 | Argon2id, 공통 오류, 실패 제한 | IMPLEMENTED_VERIFIED | auth 02·07 · E2E | `auth/services/password.service.ts`, `rate-limit/*` | Redis 저장소 경로는 로컬 BLOCKED(아래) |
| 로그아웃 | 세션 폐기·전체 로그아웃 | IMPLEMENTED_VERIFIED | auth 04·08 · E2E | `auth/services/session.service.ts` | |
| Refresh Token Rotation | 해시 저장·재사용 감지 | IMPLEMENTED_VERIFIED | auth 04(9) | `session.service.ts` | |
| 사용자 세션 | 서버 세션·매 요청 재검증·세션 목록 | IMPLEMENTED_VERIFIED | auth 03·08, sweep(비활성 차단) | `auth/strategies/jwt.strategy.ts` | 요청당 약 10 쿼리(Backlog) |
| 사용자 권한 | RBAC(기본 거부), PatientAccessPolicy | IMPLEMENTED_VERIFIED | auth 05(15), rehab 01~08 | `authorization/patient-access.policy.ts` | STEP 06 행위 확장, 쓰기 시 FOR SHARE 재검증 |
| 기관별 데이터 격리 | 복합 FK·서버 컨텍스트 | IMPLEMENTED_VERIFIED | db 03, auth 05, rehab 08(다른 기관 3역할 2xx 0건) | 마이그레이션·각 Service | |
| 환자 관리 | 목록·검색·필터·정렬·페이지네이션·상세·등록·수정·상태 | IMPLEMENTED_VERIFIED | rehab 01(18) · E2E 01 | `patients/*`, `features/rehab/therapist/patient-list-real.tsx`, `features/rehab/admin/patients-admin-real.tsx` | 등록은 일회성 초대(강제 연결 없음) |
| 담당 치료사 배정 | 배정·변경·종료·이력·동시성 | IMPLEMENTED_VERIFIED | rehab 02(9) · E2E 01 | `care-assignments/*` | 주 담당 개념 없음(공동 담당) |
| 초기 평가 | 자기보고/관찰 분리, 완료 후 불변·수정본 | IMPLEMENTED_VERIFIED | rehab 03 · E2E 02 | `assessments/*`, `patient-detail-real.tsx` | 경로 `/clinical-assessments`(STEP 05 호환) |
| 재활 목표 | 치료사 작성·상태, 환자 공개 범위 | IMPLEMENTED_VERIFIED | rehab 03 · E2E 02 | `rehab-goals/*` | |
| 재활 프로그램 | 생성·수정·항목·템플릿 | IMPLEMENTED_VERIFIED | rehab 04(13) · E2E 02 | `rehab-plans/*`, `plan-builder-real.tsx`, `plan-detail-real.tsx` | 템플릿 생성·수정 화면은 PARTIAL(API·Seed·목록·복제·불러오기만) |
| 프로그램 버전 | 스냅샷·append-only·과거 목표 보존 | IMPLEMENTED_VERIFIED | rehab 04·05 · E2E 06 | `rehab-plan-version.service.ts` | |
| 프로그램 상태 전환 | 정책 + DB 트리거, 활성화 조건 | IMPLEMENTED_VERIFIED | 단위 26 · rehab 04 | `domain/rehab-plan-state.policy.ts` | |
| 동시 수정 충돌 | revision 조건부 갱신 409 | IMPLEMENTED_VERIFIED | rehab 04(동시 요청 200/409) · FE 단위(409 UX) | `rehab-plans.service.ts`, `features/rehab/common.tsx` | 운동 콘텐츠 DRAFT 편집은 OCC 없음(Backlog) |
| 운동 라이브러리 | 등록·검색·분류·버전·발행·보관 | IMPLEMENTED_VERIFIED | rehab 04 | `exercises/*`, `exercise-library-real.tsx` | 미디어 업로드 DEFERRED(미디어 없음 표시) |
| 운동 일정 | 날짜 단위·요일 규칙·중복 방지·미래만 갱신·시간대 | IMPLEMENTED_VERIFIED | 단위 · rehab 04·05 · E2E 06 | `schedule-sync.service.ts`, `exercise-schedules/*` | |
| 환자 운동 수행 기록 | 시작·기록·완료·중단·건너뛰기, 멱등, Snapshot | IMPLEMENTED_VERIFIED | rehab 05(9) · E2E 03(모바일) | `exercise-sessions/*`, `session-real.tsx`, `today-real.tsx` | 카메라 자동 측정 DEFERRED(STEP 08~10) |
| 환자 상태 입력 | 자기보고 0~10/1~5/메모, 확인 요청 | IMPLEMENTED_VERIFIED | rehab 06 · E2E 03·04 | `patient-check-ins/*`, `progress-real.tsx` | |
| 치료사 피드백 | 초안·공개·내부 기록 | IMPLEMENTED_VERIFIED | rehab 06 · E2E 04 | `feedback/*` | 알림 발송 DEFERRED |
| 운동 이행률 | 서버 집계·분모 규칙·데이터 부족 | IMPLEMENTED_VERIFIED | 단위 · rehab 06 · E2E 03 | `domain/adherence.ts`, `progress/*` | 의학적 회복률 아님 |
| 환자 타임라인 | 실제 이벤트·역할별 범위·N+1 없음 | IMPLEMENTED_VERIFIED | rehab 01 · 성능(쿼리 21 고정) | `patient-timeline.service.ts` | 같은 시각 이벤트 커서 경계(Backlog) |
| 기관 운영 통계 | 인원·배정 현황, 임상 없음 | IMPLEMENTED_VERIFIED | rehab 01·08 · E2E 07 | `progress.service.ts`, `assignments-real.tsx` | |
| 감사 로그 | 같은 트랜잭션·민감 원문 없음·Membership | IMPLEMENTED_VERIFIED | auth · rehab 03·06·08 | `audit/audit.service.ts` | |
| 동의 관리 | 기능별 동의·철회·차단 정책 | PARTIAL | rehab 07(API·정책) | `consents/*` | 환자용 동의 화면 없음(API만). 문구는 프로토타입 |
| AI 분석 데이터 계약 | AnalysisContext·결과 계약·검토 상태·관계 | IMPLEMENTED_VERIFIED(계약) | rehab 07 · shared-types | `analysis/*`, `shared-types/src/rehab-crm.ts` | 분석 실행은 DEFERRED |

## 2. 인프라 · 품질

| 항목 | 구현 | 검증 | 비고 |
|---|---|---|---|
| PostgreSQL 연결·마이그레이션·drift | IMPLEMENTED_VERIFIED | migrate status 최신, diff 차이 없음(dev·test) | 로컬 PostgreSQL 18 서비스 |
| Seed 멱등 | IMPLEMENTED_VERIFIED | db 06, 3회 실행 | |
| Redis 요청 제한 저장소 | IMPLEMENTED_UNVERIFIED / BLOCKED(로컬) | 단위 3건 skip, CI에 Redis 서비스 구성 | Redis 미설치 |
| Docker Compose · Dockerfile | IMPLEMENTED_UNVERIFIED / BLOCKED | 실행 불가 | Docker·WSL 미설치 |
| FastAPI AI Server | IMPLEMENTED_VERIFIED(앱) / BLOCKED(프로세스) | pytest 53, ruff, TestClient `/health/live` 200·Request ID 전파 | uvicorn: Windows 애플리케이션 제어가 `_ctypes` DLL 차단 |
| NestJS → FastAPI 통신 | IMPLEMENTED_VERIFIED(단위) | `ai-integration.service.spec` | 실제 프로세스 간 호출은 BLOCKED |
| GitHub Actions | IMPLEMENTED_VERIFIED(STEP 05 실행) / UNVERIFIED(STEP 06 단계) | STEP 06 `test:rehab` 단계 추가, 미푸시라 미실행 | E2E는 CI에 없음(Backlog) |
| 타입 체크·ESLint·oxlint | IMPLEMENTED_VERIFIED | 통과 | type-aware oxlint는 BLOCKED(tsgolint.exe 차단) |

## 3. 시연 전용 · 연기 기능(실제 모드에서는 개발 예정 안내)

| 기능 | 상태 | 예정 단계 |
|---|---|---|
| AI 자세 분석(환자·치료사 측정 화면) | MOCK_ONLY · DEFERRED | STEP 08~09 |
| 실시간 운동 동작 분석·자동 횟수 | MOCK_ONLY · DEFERRED | STEP 10, 13 |
| 동작 분류 모델·모델 버전 관리 | MOCK_ONLY · DEFERRED | STEP 11, 20 |
| AI 보행 분석 | MOCK_ONLY · DEFERRED | STEP 12 |
| 상담 녹음·Whisper STT | MOCK_ONLY · DEFERRED | STEP 14 |
| LLM 치료 일지 | MOCK_ONLY · DEFERRED | STEP 15 |
| RAG 지식 검색·정보 어시스턴트 | MOCK_ONLY · DEFERRED | STEP 16 |
| LangGraph Workflow | DEFERRED | STEP 17 |
| AI 작업 모니터링(BullMQ) | MOCK_ONLY · DEFERRED | STEP 07 |
| 분석 리포트·PDF | MOCK_ONLY · DEFERRED | STEP 19 |
| 알림 | MOCK_ONLY · DEFERRED | STEP 18~19 |
| 치료사 일정(상담·내원) 관리 | MOCK_ONLY · DEFERRED | STEP 18 |
| 플랫폼 기관 관리·시스템 모니터링 화면 | MOCK_ONLY · DEFERRED | 향후 단계 |
| 비밀번호 찾기·이메일 인증·초대 메일 | DEFERRED | 이메일 서비스 도입 시 |
