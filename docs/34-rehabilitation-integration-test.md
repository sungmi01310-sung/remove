# 34. STEP 06 테스트 · 성능 측정 결과

모든 수치는 2026-12-29 개발 PC에서 **실제로 실행한 결과**다. STEP 06.5 통합 점검에서 권한 전수 점검 7건(`08-permission-sweep`)과 E2E 1건(07 실제 모드 미구현 화면)을 추가해 최종 `test:rehab` **76/76**, E2E **23/23**이다([step06-5-integration-audit](step06-5-integration-audit.md)). 테스트는 독립 테스트 DB(`remove_test`, 이름이 `_test`로 끝나야 실행되는 안전 장치)만 사용했다.

## 1. 실행 결과 요약

| 명령 | 결과 |
|---|---|
| `yarn typecheck` (전체 워크스페이스) | 통과 |
| `yarn lint:frontend` (ESLint, 경고 0) | 통과 |
| `oxlint --deny-warnings` (backend, 비 type-aware) | 통과 |
| `yarn lint:backend` (oxlint `--type-aware`) | **실행 불가(BLOCKED)** — `tsgolint.exe`가 Windows에서 Permission denied(서명되지 않은 실행 파일 차단으로 추정). 같은 규칙의 비 type-aware 검사와 `tsc --noEmit`은 통과 |
| `prisma validate` · `prisma format` | 통과 |
| `migrate deploy`(dev·test) / `migrate status` | 적용 / 최신 |
| `migrate diff` DB↔schema(dev·test), migrations↔schema | 차이 없음 |
| `yarn db:seed` 3회 | 성공, 2·3회차 개수 동일(멱등) |
| `yarn test:backend` (단위) | **147 passed**, 3 skipped(Redis 실서버 — `REDIS_TEST_URL` 없음) |
| `yarn test:database` | **48/48** |
| `yarn test:auth` (STEP 05 회귀) | **94/94** |
| `yarn test:rehab` (STEP 06 신규) | **69/69** |
| `yarn test:shared` | **38/38** |
| `yarn test:frontend` | **78/78** (신규 7) |
| E2E `playwright test` (Edge) | **22/22** (STEP 06 신규 6 + 기존 16) |
| `build:backend` · `build:frontend` | 통과 |
| `yarn test:perf` (합성 데이터 성능) | 통과, 결과 §4 |

## 2. 통합 테스트(실제 PostgreSQL) 구성 — 69건

| 파일 | 건수 | 검증 내용 |
|---|---|---|
| `01-patient-crm` | 18 | 담당 범위 목록·운영 목록(임상 필드 없음)·검색·상태 필터·정렬/limit 검증·페이지네이션, 환자 전체 목록 403, 본인/담당/비담당/다른 기관/임의 ID, 관리자 임상 404+감사, organizationId 변조 403, 초대 등록·수락(신규), **기존 계정 무단 연결 차단**(토큰만으로 401, 다른 사용자 401, 본인만 연결·기존 소속 유지), 코드 중복, Mass Assignment 400, ON_HOLD에서 세션 시작 거부, ARCHIVED 시 담당 종료·기록 보존, 역할별 타임라인 |
| `02-care-assignments` | 9 | 배정·감사(배정자 Membership), 중복 409, **동시 배정 3건 → 201 1건**, 비활성·다른 기관 치료사 422, 환자·치료사 변경 403, 담당자 변경(한 트랜잭션·이력·이전 치료사 즉시 404), 잘못된 교체 롤백, 종료·재종료 409, 치료사 목록 범위 |
| `03-assessments-goals` | 8 | DRAFT→수정→완료, revision 409, 완료 후 덮어쓰기 409 + **DB 트리거 직접 수정·삭제 거부**, 수정본(원본 보존→SUPERSEDED, 중복 수정본 409), 환자 공개 범위·내부 메모 미노출, 비담당 404, 공동 담당 비작성자 403, 감사 로그 원문 없음, 목표 상태·revision·환자 변경 403·다른 기관 404 |
| `04-rehab-plans` | 13 | 생성·활성화(v1·요일 일정·감사), **진행 중 계획 중복 활성화 409 + 일정·버전·감사 롤백**, 활성화 조건 422, 날짜·기간·음수·목표 유형 400, 보관·다른 기관 운동 422, 권한별 생성 거부, pause/resume/complete·종료 후 409·DB 트리거, 재개 시 중복 일정 없음, DRAFT 취소, **활성 변경 v2·이전 버전 보존·미래 일정만 새 버전·스냅샷 append-only**, **동시 수정 200/409**, 항목 추가·순서·제거, 템플릿 복사(이후 템플릿 변경 무영향·작성자 외 보관 403), 운동 버전(발행본 DB 수정 거부·보관 후 검색 제외·ADMIN 403·다른 기관 404) |
| `05-exercise-sessions` | 9 | 오늘 일정(기관 시간대), **같은 키 동시 시작 → 세션 1개**, source=AI·patientId·점수 필드 400, 음수·범위 밖 400·계획에 없는 항목 422, 다른 환자·다른 기관 404·ADMIN 403, **기록 중복 방지(1행)**·부분 완료→PARTIALLY_COMPLETED·완료 멱등·종료 후 409·DB 트리거, **계획 변경 후 과거 Snapshot 유지**, 중단(자기보고 기록·일정 복귀)·건너뛰기(멱등·미래 거부), 일시중지 계획 시작 거부 |
| `06-progress-feedback-audit` | 9 | 데이터 없음 → null(INSUFFICIENT_DATA), 완료·부분·건너뜀·미수행·오늘·미래·취소 분류와 25%/25% 계산·기간 필터, 다른 기관·비담당 집계 제외, 기관 시간대 오늘, 자기보고(멱등·범위·빈 기록), 피드백(초안 비노출·내부 공개 불가·공개 후 수정 불가), 감사 로그 원문 미포함·actorMembershipId, 실패한 전환은 성공 로그 없음, AI 분석 API NOT_CONNECTED |
| `08-permission-sweep` (STEP 06.5) | 7 | 다른 기관 3역할·비담당 치료사·다른 환자·관리자 임상 경로로 STEP 06 읽기 17종·쓰기 18종 직접 호출 → 2xx 0건, 민감 필드(내부 메모·자기보고·피드백 원문·passwordHash·tokenHash) 미노출, 비활성 Membership·사용자 차단, CSRF 누락 403 |
| `07-consent-analysis-contract` | 3 | 동의·철회·재동의 이력, AnalysisContext가 서버 관계로 값 결정(계정 정보 없음), 철회 후 CONSENT_REQUIRED, 다른 환자·비담당 거부 |

시각은 `APP_FIXED_NOW=2027-01-13T03:00Z`(KST 12:00, 수요일)로 고정했다. 날짜 경계(UTC 15:00 = KST 다음 날)는 단위 테스트에서 검증한다.

## 3. 단위 테스트(STEP 06 추가)

- `rehab-plans/domain/rehab-domain.spec.ts` — 26건: 상태 전이 허용 8·거부 8, 종료 상태, 시간대 경계·윤년·요일·월말, 일정 날짜 생성(요일 합집합·fromDate), 이행률(예시 70%·분모 제외 규칙·null·groupBy 가중), 일별 집계, 세션 결과, 항목 정규화.
- `database/enum-sync.spec.ts` — STEP 06 enum 16종 Prisma ↔ shared-types 동기화.
- Frontend `tests/rehab-ui.test.tsx` — 7건: QueryState(404·네트워크·빈 상태 구분), 409 충돌 안내, 활성화 조건 문장화, 오늘의 운동(대기·일정 없음), 세션 시작 멱등 키·중복 클릭 방지, 서버 검색·페이지네이션 파라미터, Query Key의 기관 ID.

## 4. E2E(실제 업무 흐름, Edge)

| 시나리오 | 확인 내용 |
|---|---|
| 01 환자 등록·배정 | 관리자 등록 초대 → 새 브라우저에서 초대 수락(신규 계정) → 운영 목록 검색 → 담당 배정 → 치료사 담당 목록에 표시 |
| 02 프로그램 작성 | 초기 평가 완료 → 목표 등록 → 4단계 작성(목표 연결·운동 2개·일정) → 활성화 → 상세(진행 중·v1) + API로 일정 19건 확인 |
| 03 환자 홈 재활(모바일 390px) | 내 프로그램 → 오늘의 운동 → 세션 시작 → 항목 2개 수동 기록 → 완료 → 자기보고 → 이행률 변경·새로고침 후 유지 |
| 04 피드백 | 수행 기록·자기보고 확인 → 초안(환자 API에 없음) → 공개 → 환자 화면에 표시 |
| 05 접근 권한 | 환자의 치료사 화면·다른 환자 API 404, 치료사의 비담당·다른 기관 계획(화면 "접근할 수 없는 정보" + API 404), 관리자 임상 화면·API 차단(운영 API 200) |
| 06 변경 이력 | 목표 수정 → v2 → 과거 기록 목표 12회 유지 → 미래 일정 v2·과거 v1, 기관 전환 후 화면·API에 이전 기관 환자 없음 |

E2E는 매 실행 테스트 DB를 비우고 Seed한 뒤 시작한다(테스트 간 데이터 의존성 제거, 개발 DB 미사용).

## 5. 성능 측정(합성 데이터)

- 실행: `yarn workspace @remove/backend test:perf` → `apps/backend/test-results/rehab-perf.json`(Git 제외)
- 환경: Windows 11, AMD Ryzen 5 5600(12 스레드), RAM 34GB, Node 24.20.0, 로컬 PostgreSQL 18(앱·DB 동일 PC), 엔드포인트별 30회 **순차** 호출(동시성 부하 아님), 인증 가드·세션 재검증 포함.
- 데이터: 기관 2, 환자 1,200, 진행 중 계획 600, 일정 24,600, 수행 세션 4,800, 수행 기록 4,800, 자기보고 600.
- 쿼리 수 = 요청 1회당 PostgreSQL 왕복 수(pg `Client.query` 호출, 인증·세션 검증 포함).

| 엔드포인트 | 평균(ms) | p95(ms) | 최대(ms) | 쿼리/요청 |
|---|---|---|---|---|
| [기준] GET /auth/me (인증·세션 검증만) | 4.8 | 6.4 | 8.4 | 12 |
| **[ANALYZE 전]** GET /patients (치료사) | **145.8** | **157.4** | 158.7 | 15 |
| GET /patients (치료사, 담당 60명 중 20건) | 9.1 | 15.1 | 65.4 | 15 |
| GET /patients?search= (치료사 검색) | 6.5 | 9.3 | 10.4 | 12 |
| GET /patients (관리자, 600명 중 20건, 5페이지) | 6.2 | 8.8 | 9.6 | 13 |
| GET /patients/:id (임상 상세) | 10.1 | 13.7 | 97.2 | 21 |
| GET /patients/:id/timeline | 7.0 | 13.9 | 14.4 | 21 |
| GET /rehab-plans/:id | 6.4 | 7.6 | 13.9 | 16 |
| GET /patients/me/schedules (14일) | 4.7 | 7.7 | 8.2 | 11 |
| GET /patients/me/schedules/today | 4.3 | 5.3 | 7.3 | 12 |
| GET /patients/me/progress (30일) | 6.6 | 9.4 | 13.2 | 20 |
| GET /therapists/me/dashboard | 6.9 | 10.5 | 10.6 | 20 |
| GET /organizations/:id/operational-summary | 4.6 | 7.2 | 9.7 | 13 |

해석(측정 범위 안에서만):
- 목록·타임라인·대시보드의 쿼리 수는 행 수와 무관하게 고정이다(페이지 ID 묶음 groupBy, 이벤트 종류별 1회 조회) — N+1 없음.
- 변경 전후 비교: 대량 적재 직후 통계가 갱신되지 않아 플래너가 행 수를 1로 추정, 치료사 목록이 평균 145.8ms였다. `ANALYZE` 후 같은 요청이 9.1ms(같은 SQL의 직접 측정 70ms → 3.2ms). 운영에서는 autovacuum이 통계를 갱신하지만, 대량 이관 직후에는 ANALYZE를 실행해야 한다(운영 절차로 기록).
- 인증·세션 재검증이 요청당 약 10개 쿼리를 차지한다(STEP 05 설계상 매 요청 DB 검증). 최적화는 Backlog.
- 개발 PC 측정값이며 운영 환경 성능 보장이 아니다. 동시 접속 부하 테스트는 수행하지 않았다.
