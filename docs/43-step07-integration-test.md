# 43. STEP 07 통합 테스트 — 구성 · 실행 결과 · 장애 시나리오

> 표기: ✅ 실제 실행·통과 / ⏳ 작성 완료·실행 대기(환경) / ⛔ BLOCKED. 실행하지 않은 항목을 통과로 표기하지 않는다.
> Mock 테스트(스텁·테스트 더블)와 실제 인프라 테스트를 구분해 기록한다.

## 1. 테스트 구성

| 계층 | 명령 | 인프라 | 대상 |
|---|---|---|---|
| Python 단위·API | `cd apps/ai-server && python -m pytest` | 없음(ASGI TestClient, 저장소는 가짜 S3 클라이언트) | geometry, schema, engine/model registry, 내부 인증, API, storage, 동시성·timeout·크기 제한, 지표 |
| 계약 | `python scripts/export_contract_schema.py --check` + `yarn test:shared` | 없음 | Pydantic ↔ JSON Schema ↔ TS 키·enum, 정상/오류 fixture |
| NestJS 단위 | `yarn workspace @remove/backend test` | 없음(fetch 스텁) | AI 클라이언트(Token·Request ID·timeout·취소·오류 해석), 응답 계약 검증, 오류 분류, env 검증, 파일 정책 |
| 파이프라인 DB 통합 | `yarn workspace @remove/backend test:pipeline-db` | **실제 PostgreSQL**(`remove_test`) | API 202·Outbox 트랜잭션·Idempotency·권한·취소 / Publisher(Queue는 기록용 테스트 더블) / Worker 처리기(AI 호출 스텁) fencing·재시도·계약 위반·권한·동의 재검증 / 복구 배치 / DB 제약 |
| 파이프라인 E2E | `yarn workspace @remove/backend test:pipeline` | **실제 PostgreSQL + Redis(BullMQ) + FastAPI(uvicorn) + RustFS** | 전 구간, 재시도·백오프·timeout·취소·동시 20건·AI 서버 장애 복구·파일 업로드/검증/다운로드/삭제·기관 간 차단 |
| Frontend 단위 | `yarn test:frontend` | 없음 | 폴링 간격·중단, SHA-256 |
| Frontend E2E | `PLAYWRIGHT_CHANNEL=msedge yarn workspace @remove/frontend test:e2e` | 실제 NestJS(4100) + PostgreSQL | AI 작업 화면: 요청→접수→취소→폴링 종료, 환자 403 + 기존 STEP 04~06 시나리오 |
| CI | `.github/workflows/ci.yml` | GitHub Actions 서비스 컨테이너 | 위 전부 + `pipeline-e2e` 잡(Redis·RustFS·uvicorn 실제 실행) |

파이프라인 E2E 실행 환경변수(값은 로그에 출력하지 않음):

```powershell
$env:PIPELINE_REDIS_URL="redis://127.0.0.1:6379"
$env:PIPELINE_AI_SERVER_URL="http://127.0.0.1:8000"
$env:PIPELINE_AI_TOKEN="<ai-server와 같은 내부 Token>"
$env:PIPELINE_STORAGE_ENDPOINT="http://127.0.0.1:9000"
$env:PIPELINE_STORAGE_ACCESS_KEY="<저장소 계정>"; $env:PIPELINE_STORAGE_SECRET_KEY="<저장소 비밀번호>"
yarn workspace @remove/backend test:pipeline
```

## 2. 로컬 실행 결과 (2026-12-29, Windows 11, Docker 미동작)

| 테스트 | 결과 | 비고 |
|---|---|---|
| Python pytest | ✅ 156 passed | ruff check·format 통과, 계약 스키마 up to date |
| shared-types 계약 | ✅ 55 passed | |
| NestJS 단위 | ✅ 199 passed, 3 skipped | skipped 3 = 실제 Redis가 필요한 STEP 05 요청 제한 테스트(로컬 Redis 없음) |
| DB 통합(STEP 03~07 스키마) | ✅ 48 passed | 49개 테이블·최신 마이그레이션 step07 확인 |
| 인증 회귀(STEP 05) | ✅ 94 passed | |
| 재활 회귀(STEP 06) | ✅ 76 passed | |
| **파이프라인 DB 통합** | ✅ **44 passed** | 실제 PostgreSQL. Queue·AI 호출만 테스트 더블 |
| Frontend 단위 | ✅ 81 passed | |
| Frontend E2E | ✅ 25 passed | STEP 07 신규 2 + 기존 23 |
| **파이프라인 E2E(실제 Redis·FastAPI·저장소)** | ⛔ 로컬 BLOCKED → ✅ CI 통과 | 로컬 Docker Desktop 엔진 미동작(WSL 미설치). CI `pipeline-e2e`에서 실제 인프라로 16/16 통과(§4) |
| Docker 이미지 빌드·compose 기동 | ✅ CI 빌드 / ⛔ 로컬 기동 | 로컬은 `docker compose config` 검증만(엔진 불필요). 이미지 빌드는 CI 통과, compose 전체 기동은 로컬 Docker 준비 후 |

## 3. 시나리오별 검증 위치

| 요구 시나리오 | 검증 | 종류 |
|---|---|---|
| 정상 파이프라인(로그인→요청→Job·Outbox 저장→BullMQ 등록→Worker→FastAPI NumPy→90°→응답 검증→결과 저장→COMPLETED→상태·결과 조회) | E2E `PIPELINE_CHECK: 202 → … SUCCEEDED` | 실제 인프라(CI ✅) |
| Job·Outbox 동일 트랜잭션, payload 식별자만 | DB 통합 | 실제 PG |
| Scenario 01 AI 서버 중단 → 재시도 → 복구 | E2E(닫힌 포트로 실제 연결 실패 → RETRYING → 실제 FastAPI로 완료) + DB 통합(오류 분류) | 실제 인프라(CI ✅) |
| Scenario 02 중복 요청(같은 키 2회·동시 10회) | DB 통합(작업·Outbox 1건) + E2E(실행 1회) | 실제 PG / 인프라 |
| Scenario 03 Worker 재시작 | DB 통합(임대 만료 RUNNING 이어받기·이전 시도 WORKER_LOST·중복 결과 없음, 복구 배치) | 실제 PG. **프로세스 강제 종료 실험은 Docker 환경에서 수동 실행 예정** |
| Scenario 04 Redis 일시 장애 | DB 통합(Queue 실패 → Outbox PENDING 유지·백오프 → 복구 후 발행) | 실제 PG + Queue 테스트 더블. **실제 Redis 중지 실험은 Docker 환경에서 수동 실행 예정** |
| Scenario 05 파일 접근 권한(기관 A 업로드 → 기관 B 접근) | E2E(404) + DB 통합 아님 | 실제 인프라(CI ✅) |
| Scenario 06 취소 및 늦은 응답 | DB 통합(실행 중 취소 → AbortSignal → CANCELLED, fencing으로 늦은 결과 폐기) + E2E(DELAY 중 취소) | 실제 PG / 인프라 |
| Scenario 07 동의·권한 변경 | DB 통합(대기 중 동의 철회 → CONSENT_REVOKED, 담당 종료 → CARE_ASSIGNMENT_ENDED, Membership 비활성 → REQUESTER_NOT_AUTHORIZED; AI 호출·결과 생성 없음) | 실제 PG |
| 재시도·지수 백오프·최종 실패 | E2E(TRANSIENT 3회, 간격 증가 확인) + DB 통합 | 인프라 / 실제 PG |
| Timeout | E2E(DELAY 5초 > HTTP 3초) + Python(실행 timeout 504) | 인프라 / 단위 |
| 응답 계약 위반(confidence·모델명·다른 시도) | DB 통합 + NestJS 단위 | 실제 PG / 단위 |
| 결과 중복 저장 방지·불변 | DB 통합(고유 제약·트리거) | 실제 PG |
| 관리자 임상 결과 조회 거부 | DB 통합(404) | 실제 PG |
| 파일: 업로드·크기 초과·형식 거부·미완료 접근·체크섬·magic bytes·삭제 후 차단·정리 | E2E | 인프라(CI ✅) |
| 내부 인증(누락·오류·사용자 JWT·Secret 누락) | Python 단위 + NestJS env 단위 | 단위 |

## 4. CI 실행 결과 (GitHub Actions, ubuntu 러너)

### Run 52477541077 (커밋 b568493, 2026-12-29)

| 잡 | 결과 | 비고 |
|---|---|---|
| **AI Pipeline E2E** (실제 PostgreSQL 17 + Redis 7.4 + FastAPI/uvicorn + RustFS 1.1.0) | ✅ **16/16 passed** (20.1s) | 정상 파이프라인(90°)·Idempotency·재시도/백오프·영구 오류·HTTP timeout·실행 중 취소·Scenario 01(AI 서버 연결 불가 → 복구)·권한 404·동시 20건·파일 업로드 검증/다운로드/기관 간 차단/체크섬·형식 불일치/미업로드/형식·크기 거부/삭제 정리 |
| AI Server (ruff · pytest · 계약 drift) | ✅ | |
| Shared types (계약 테스트) | ✅ | |
| Frontend (lint · typecheck · test · build) | ✅ | |
| Docker (compose config · 이미지 빌드 · worker 진입점) | ✅ | frontend·backend·ai-server 이미지 빌드 성공 |
| Backend | ❌ lint 단계 실패 | type-aware lint 경고 8건(STEP 06 코드의 `sort()` 비교 함수 누락·클래스 인스턴스 spread·불필요한 void 등). 로컬 Windows에서는 type-aware lint 실행 파일이 차단되어 발견하지 못했던 항목 → 수정 후 재실행(아래) |

### 재실행 — Run [52478688718](https://github.com/sungmi01310-sung/remove/actions/runs/52478688718) (커밋 24e069e) ✅ 전체 통과

| 잡 | 결과 |
|---|---|
| Backend | ✅ type-aware lint 경고 0 · typecheck · 단위 **202 passed**(실제 Redis 포함) · migrate deploy · drift 없음 · DB **48** · 인증 **94** · 재활 **76** · 파이프라인 DB **44** · build |
| AI Pipeline E2E | ✅ **17 passed**(E2E 16 + 전 구간 벤치마크 1) + FastAPI HTTP 벤치마크 실행 |
| AI Server | ✅ ruff · **156 passed** · 계약 drift 없음 |
| Shared types | ✅ **55 passed** |
| Frontend | ✅ lint · typecheck · **81 passed** · build |
| Docker | ✅ compose config · frontend/backend/ai-server 이미지 빌드 · worker 진입점 확인 |

출력 발췌: `docs/assets/step07/20-ci-pipeline-e2e-benchmark.png`

## 5. 수동 검증 절차 (Docker 환경)

```powershell
# 0) 준비: Docker Desktop + WSL2, 루트 .env (cp .env.example .env 후 모든 replace_* 값을 무작위로 교체)
docker compose up -d --build
docker compose ps                                   # 모두 healthy
docker compose logs -f worker                       # ANALYSIS_ENQUEUED → STARTED → COMPLETED
# 1) http://localhost:3000 로그인(therapist.demo) → /therapist/ai-jobs → 작업 요청 → 완료·90° 확인
# 2) Redis 장애: docker compose stop redis → 작업 요청(PENDING 유지, outbox attempts 증가) → docker compose start redis → 자동 발행·완료
# 3) Worker 재시작: 지연 10초 작업 요청 → RUNNING 중 docker compose kill worker → docker compose start worker → 이어받아 완료(시도 #1 WORKER_LOST)
# 4) AI 서버 중단: docker compose stop ai-server → 작업 요청 → RETRYING/FAILED(AI_SERVER_UNREACHABLE) → start 후 새 작업 정상
```
