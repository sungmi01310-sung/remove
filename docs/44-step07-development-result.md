# 44. STEP 07 개발 결과 — FastAPI AI Server · 비동기 추론 파이프라인

## 1. 구현 범위

| 영역 | 내용 | 상태 |
|---|---|---|
| AI Server | 내부 API(`/internal/v1/health/live·ready`, `capabilities`, `analysis/execute`, `/internal/metrics`), 엔진 인터페이스·레지스트리, 모델 레지스트리 정책, PIPELINE_CHECK(NumPy), 요청 크기·동시 실행·실행 시간 제한, Server-Timing, 구조화 로그 | 구현·단위 검증 |
| 내부 서비스 인증 | Bearer 내부 Token, 상수 시간 비교, fail-closed, production 필수 | 구현·검증 |
| NestJS AI Client | timeout, 내부 Token, Request ID, 오류 code·retryable 해석, AbortSignal 취소, 응답 재검증 | 구현·검증 |
| 작업 API | `POST /dev/ai/pipeline-check`(Feature Flag·비운영), `POST /analysis/jobs`(권한·동의 확인 후 미구현 엔진 거부), 상태·목록·결과·취소, `GET /ai/capabilities` | 구현·DB 통합·E2E 검증 |
| 비동기 처리 | Transactional Outbox, BullMQ, 독립 Worker 프로세스, Idempotency, 재시도·지수 백오프, timeout, 취소(실행 중 HTTP 중단), fencing, 임대·복구 배치 | 구현·DB 통합 검증, 실제 Redis 경로는 CI/Docker |
| Object Storage | RustFS(S3 호환), 서명 URL 업로드 → 서버 검증(크기·SHA-256·magic bytes) → 최종 키 복사, 서버 경유 다운로드, 삭제·정리 | 구현, 실제 저장소 경로는 CI/Docker |
| 관측성 | 분석 이벤트 로그(ANALYSIS_*), Request ID 전 구간 전달, Prometheus 지표(FastAPI·API·Worker), Prometheus compose 프로필 | 구현 |
| Frontend | `/admin/ai-jobs`·`/therapist/ai-jobs`: 엔진 상태(미구현은 "아직 분석 엔진이 연결되지 않았습니다."), 점검 요청, 상태 폴링(1→2→5초, 종료·오류 시 중단), 취소, 결과, 합성 파일 업로드 | 구현·E2E 검증 |
| Infra | compose: worker·object-storage 기본 서비스, 내부 Token·저장소 주입, worker healthcheck·graceful stop, prometheus 프로필 / CI: pipeline-db·pipeline-e2e 잡, worker 진입점 확인 | 설정 검증(compose config), 실행은 CI |

## 2. 개발 중 실제로 발견한 문제와 해결

| # | 문제(실제 발생) | 발견 경로 | 해결 |
|---|---|---|---|
| 1 | 같은 마이그레이션에서 추가한 enum 값을 CHECK·인덱스에 쓰면 PostgreSQL이 거부(unsafe use of new value) — STEP 06에서 겪은 문제 | 설계 단계에서 재확인 | enum 값 추가 마이그레이션을 분리(`step07_enum_values`) |
| 2 | 개발용 PIPELINE_CHECK 결과를 처음에 `analysis_results`(환자 분석 결과 테이블)에 저장하도록 구현함 — 요구사항("환자 일반 분석 결과 테이블에 포함하지 않음")과 불일치 | 구현 후 요구사항 대조 | 적용된 마이그레이션은 수정하지 않고 3번째 마이그레이션으로 `pipeline_check_results` 분리, 기존 합성 결과 행은 이동(삭제 없음), `analysis_results`는 patient_id 필수·검토 상태·PIPELINE_CHECK 금지로 강화 |
| 3 | 엔진 미구현 유형을 "available=false인 자리표시자 엔진 클래스"로 등록함 — "미구현 엔진을 빈 클래스로 등록하지 않음" 요구와 불일치 | 요구사항 대조 | 레지스트리에는 구현 엔진만 두고, capabilities는 정적 유형 목록으로 NOT_IMPLEMENTED 보고 |
| 4 | 파일 업로드 동시 `complete` 요청이 둘 다 검증을 진행할 수 있음 | 코드 리뷰 | VERIFYING 상태 추가, `PENDING_UPLOAD → VERIFYING` 조건부 전환을 먼저 차지한 요청만 검증 |
| 5 | Windows에서 uvicorn 실행 불가(click → `_ctypes` 확장 모듈이 애플리케이션 제어 정책으로 차단) | 로컬 실행 시도 | FastAPI는 in-process ASGI(TestClient·httpx ASGITransport)로 검증·벤치마크, 실제 프로세스는 Docker·CI에서 실행 |
| 6 | Python 편집 스크립트가 Windows 줄바꿈(CRLF)으로 파일을 저장해 diff 전체가 바뀜 | `git diff --stat` | LF로 되돌리고 이후 바이트 단위 쓰기로 편집 |
| 7 | STEP 05의 production 설정 테스트 2건이 새 필수값(AI_INTERNAL_SERVICE_TOKEN) 때문에 실패 | `yarn test`, `pytest` | 테스트 fixture에 production 필수 Token 추가(검증 의도 유지), Token 관련 검증 테스트 추가 |
| 8 | DB 기본 테스트가 테이블 수(46)·최신 마이그레이션(step06)을 고정 | `test:database` | STEP 07 테이블 3개 반영(49), 최신 step07 |
| 9 | 테스트 DB를 비우는 `test:database`를 다른 통합 테스트와 동시에 실행해 29건 실패 | 회귀 실행 | 테스트 DB 공유 문제 — 순차 실행으로 재확인(전부 통과). 통합 테스트는 순차 실행 |
| 10 | E2E에서 상태 배지 텍스트("– 취소")를 정확 일치로 찾다가 실패 | Playwright | 패널 범위 + 포함 일치로 검증, 진행률(%) 미표시도 함께 확인 |

## 3. 데이터베이스 변경 요약

docs/40 §3~4. 신규 테이블 3개(outbox_events, analysis_results, pipeline_check_results), 기존 ai_jobs·ai_executions·media_assets 비파괴 확장, enum 확장, 마이그레이션 3개(기존 마이그레이션 수정 없음, DB 강제 초기화 없음), dev·test DB drift 없음.

## 4. 제한사항

- 실제 AI 모델·환자 분석 엔진은 없다. `POST /analysis/jobs`는 권한·동의 확인 후 항상 `AI_ENGINE_UNAVAILABLE`.
- 로컬 PC에서 Docker 엔진이 동작하지 않아(WSL 미설치) 실제 Redis·RustFS·FastAPI 프로세스 경로는 **GitHub Actions에서만 검증**했다(pipeline-e2e 16/16, 벤치마크). 로컬 `docker compose up` 전체 기동, Worker 프로세스 강제 종료·Redis 중지 수동 실험은 아직 하지 않았다(docs/43 §5 절차).
- FastAPI timeout은 이미 시작된 CPU 연산을 멈추지 않는다(밀리초 엔진이라 영향 없음, 장시간 추론은 격리 실행 필요).
- 로컬 저장소는 관리자 계정을 앱이 사용한다(운영은 최소 권한 키). 바이러스 검사·트랜스코딩 없음.
- 상태 갱신은 폴링(STEP 13에서 Socket.IO).
- 백엔드 type-aware lint는 Windows에서 실행 파일이 차단되어 로컬에서는 비 type-aware oxlint + tsc로 확인(CI에서 type-aware 실행).
- 사용자 요청으로 STEP 07 진행 중 공개 홈페이지·하위 페이지·헤더 디자인을 변경했다(기능·API와 무관).

## 5. STEP 08 준비 항목

1. 브라우저 MediaPipe Pose(실시간 경로는 Queue를 거치지 않음) + 저장 시점의 서버 분석 작업 연결
2. `SUPPORTED_PATIENT_JOB_TYPES`에 POSTURE_ANALYSIS 추가, 대상(Assessment) 연결, 환자 입력 파일(ANALYSIS_INPUT) 사용
3. FastAPI PostureAnalysisEngine(utils/geometry 재사용) + 모델 레지스트리 등록·체크섬 검증
4. 결과 검토·공개 흐름(review_status) 화면
5. 장시간 추론 격리 실행·진행률
