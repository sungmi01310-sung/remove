# 42. AI 파이프라인 관측성 — 구조화 로그 · Request ID · 지표

## 1. Request ID 추적

```mermaid
flowchart LR
  FE[Frontend<br/>x-request-id] --> API[NestJS API<br/>ai_jobs.request_id 저장]
  API --> OB[outbox_events]
  OB --> Q[BullMQ payload.requestId]
  Q --> W[Worker 로그]
  W --> AI[FastAPI<br/>X-Request-Id 헤더 + body.requestId]
  AI --> W2[응답 requestId 에코]
  W2 --> PG[(결과 저장)]
```

- API는 요청 ID를 `ai_jobs.request_id`에 저장하고 Queue payload에 싣는다. Worker는 FastAPI 호출 시 `X-Request-Id` 헤더와 본문 `requestId`로 전달하고, FastAPI 로그·응답에 같은 값이 남는다.
- **jobId**(ai_jobs.id)와 **attemptId**(ai_executions.id)로 한 작업의 모든 로그를 묶을 수 있다.

## 2. 구조화 로그 (JSON Lines)

공통 필드: `timestamp`, `service`(remove-backend / remove-worker / remove-ai-server), `level`, `message`, `event`, `requestId`, `jobId`, `attemptId`, `analysisType`, `status`, `durationMs`, `errorCode`.

| event | 서비스 | 시점 |
|---|---|---|
| ANALYSIS_REQUESTED | backend | AIJob + Outbox 커밋 후 |
| ANALYSIS_ENQUEUED | worker | Outbox → BullMQ 발행 성공 |
| ANALYSIS_STARTED | worker | 시도 시작(RUNNING) |
| ANALYSIS_EXECUTED / ANALYSIS_EXECUTION_FAILED | ai-server | 엔진 실행 종료 |
| ANALYSIS_COMPLETED | worker | 결과 저장 |
| ANALYSIS_RETRY_SCHEDULED | worker | 재시도 가능 실패 |
| ANALYSIS_FAILED | worker | 최종 실패 |
| ANALYSIS_CANCELLED | worker | 취소 완료 |
| ANALYSIS_DUPLICATE_SKIPPED / ANALYSIS_LATE_RESULT_DISCARDED | worker | 중복 전달·늦은 결과 폐기 |
| AI_SERVER_UNAVAILABLE | worker | 연결 실패·타임아웃 |
| STORAGE_UPLOAD_STARTED / STORAGE_UPLOAD_VERIFIED / STORAGE_UPLOAD_REJECTED | backend | 업로드 의도·검증 결과 |

기록하지 않는 것: 비밀번호, Access/Refresh Token, 내부 서비스 Token, Cookie 전체, Storage Secret, 서명 URL 원문, 상담 원문, 영상 원본, 전체 요청 Payload(입력 좌표 포함). NestJS `redact()`와 FastAPI `redact()`·`ALLOWED_EXTRA_FIELDS`가 민감 키 이름을 마스킹하는 이중 장치다. 접근 로그는 쿼리스트링·헤더·본문을 남기지 않는다.

## 3. 지표 (Prometheus)

Label에는 환자·사용자·요청·작업 ID를 넣지 않는다. 서비스·분석 유형·결과·오류 코드(정해진 집합)만 쓴다. 실제 모델이 없으므로 GPU·정확도 지표는 만들지 않는다.

### FastAPI (`GET /internal/metrics`, 내부 Token 필요, `METRICS_ENABLED`)

| 지표 | Label |
|---|---|
| remove_ai_execution_total | analysis_type, outcome |
| remove_ai_execution_duration_seconds (histogram) | analysis_type |
| remove_ai_execution_errors_total | analysis_type, error_code |
| remove_ai_execution_in_flight (gauge) | — |
| remove_ai_capacity_rejections_total | — |
| remove_ai_internal_auth_failures_total | — |
| remove_ai_storage_errors_total | operation |

### NestJS API·Worker (별도 리스너 `METRICS_PORT=9464`, 기본 127.0.0.1 바인딩, compose에서는 내부 네트워크만)

| 지표 | 프로세스 |
|---|---|
| remove_http_requests_total{method, route(템플릿), status_class}, remove_http_request_duration_seconds | API |
| remove_analysis_jobs_created_total{job_type} | API |
| remove_analysis_jobs_completed_total / remove_analysis_jobs_failed_total / remove_analysis_retry_total / remove_analysis_jobs_cancelled_total / remove_analysis_late_results_discarded_total {job_type} | Worker |
| remove_analysis_job_execution_seconds{job_type, outcome}, remove_analysis_queue_wait_seconds{job_type} | Worker |
| remove_analysis_queue_waiting / active / delayed / failed (수집 시점 BullMQ 카운트) | Worker |
| remove_outbox_publish_total{outcome}, remove_outbox_pending_events | Worker |
| remove_analysis_jobs_recovered_total{action} | Worker |
| remove_storage_errors_total{operation} | API·Worker |
| 기본 프로세스 지표(remove_backend_*, remove_worker_*) | 둘 다 |

`route` label은 Express 라우트 템플릿(`/api/v1/analysis/jobs/:jobId`)만 사용한다(실제 ID 포함 URL 금지).

### 수집

`docker compose --profile observability up -d prometheus` → `http://127.0.0.1:9090` (설정 `infra/prometheus/prometheus.yml`). Grafana 대시보드는 STEP 20에서 추가했다([165](165-step20-mlops.md)).

## 4. 서비스 상태

| 확인 | 방법 |
|---|---|
| Backend | `GET /api/v1/health/live`, `/health/ready`(DB·Redis), `/health/ai`(FastAPI) |
| FastAPI | 공개 `/health/live`·`/health/ready`, 내부 `/internal/v1/health/ready`(pipelineCheckReady·storage) |
| Worker | 컨테이너 healthcheck = 지표 리스너 응답 |
| 화면 | `/admin/ai-jobs`, `/therapist/ai-jobs` — AI 서버 연결 상태·분석 유형별 사용 가능 여부 |
