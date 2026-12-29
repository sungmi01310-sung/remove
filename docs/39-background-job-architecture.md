# 39. 백그라운드 작업 아키텍처 — Outbox · BullMQ · Worker

## 1. 왜 비동기로 분리했는가

분석 요청을 HTTP 요청 안에서 끝까지 처리하면 (1) AI 서버 지연이 API 응답 지연·타임아웃으로 번지고, (2) 재시도·취소·장애 복구를 요청 단위로는 안전하게 할 수 없으며, (3) 장시간 모델 추론(STEP 08+)을 수용할 수 없다. 그래서 API는 작업을 **기록만 하고 202로 즉시 반환**, 실행은 별도 Worker 프로세스가 맡는다.

## 2. 프로세스 분리

| 프로세스 | 진입점 | 역할 | 공개 포트 |
|---|---|---|---|
| API | `src/main.ts` (`yarn dev:backend`) | 인증·권한·동의·Idempotency·AIJob+Outbox 기록·상태/결과 조회·취소·파일 | 4000 |
| Worker | `src/worker.main.ts` (`yarn dev:worker`, compose `worker`) | Outbox 발행, BullMQ 소비, FastAPI 호출, 결과 저장, 복구·정리 | 없음(내부 지표 9464만) |

API 프로세스는 Redis에 쓰지 않는다. DB 커밋과 Queue 발행이 어긋나는 문제를 구조적으로 없애기 위해서다.

## 3. 전체 Sequence

```mermaid
sequenceDiagram
  autonumber
  participant FE as Next.js
  participant API as NestJS API
  participant PG as PostgreSQL
  participant PUB as Worker: OutboxPublisher
  participant R as Redis/BullMQ
  participant W as Worker: AnalysisProcessor
  participant AI as FastAPI
  FE->>API: POST /dev/ai/pipeline-check (Idempotency-Key)
  API->>API: 인증·역할·Feature Flag·입력 검증
  API->>PG: BEGIN; INSERT ai_jobs(PENDING); INSERT outbox_events(PENDING); INSERT audit_logs; COMMIT
  API-->>FE: 202 {job: PENDING}
  loop 1초 폴링
    PUB->>PG: SELECT … FOR UPDATE SKIP LOCKED (PENDING, available_at<=now)
    PUB->>R: Queue.add(jobId = outbox id)
    PUB->>PG: outbox PUBLISHED, ai_jobs PENDING→QUEUED
  end
  R->>W: 작업 전달 {aiJobId, organizationId, requestId, schemaVersion}
  W->>PG: 작업 재조회(종료·취소면 건너뜀)
  W->>PG: BEGIN; INSERT ai_executions(RUNNING); UPDATE ai_jobs QUEUED→RUNNING, current_attempt_id, lease; COMMIT
  W->>PG: 실행 직전 재검증(Membership·담당 관계·동의)
  W->>AI: POST /internal/v1/analysis/execute (Bearer, X-Request-Id)
  AI-->>W: 200 결과
  W->>W: 응답 계약 재검증(fencing·모델 정보 규칙)
  W->>PG: BEGIN; SELECT ai_jobs FOR UPDATE; current_attempt_id 일치 확인; INSERT 결과; ai_jobs SUCCEEDED; COMMIT
  FE->>API: GET /analysis/jobs/:id (폴링)
  API-->>FE: SUCCEEDED, resultAvailable
  FE->>API: GET /analysis/jobs/:id/result
```

## 4. DB와 Queue 사이의 일관성 (Transactional Outbox)

| 장애 | 결과 | 처리 |
|---|---|---|
| AIJob 생성 후 Redis 장애 | Outbox PENDING 유지 | Publisher가 지수 백오프(0.5s×2ⁿ, 최대 60s)로 재시도, 20회 실패 시 이벤트 FAILED·작업 FAILED(`QUEUE_PUBLISH_FAILED`) |
| Queue.add 성공 후 Publisher 종료(커밋 전) | 이벤트가 다시 PENDING으로 보임 | 같은 이벤트 → 같은 BullMQ jobId → **Queue 중복 없음** |
| Publisher 여러 개 | — | `FOR UPDATE SKIP LOCKED`로 이벤트를 나눠 가짐 |
| 발행 전에 작업 취소 | — | 종료 작업은 Queue에 넣지 않음(`SKIPPED_TERMINAL`) |
| Worker가 결과 저장 후 BullMQ 완료 처리 전 종료 | BullMQ가 작업 재전달 | 작업이 이미 SUCCEEDED → `skipped_terminal`, 결과 고유 제약으로 중복 저장 불가 |
| 같은 작업이 두 번 실행 | — | 시도 생성 시 조건부 UPDATE(`status IN (QUEUED,RETRYING) AND attempts = n`) + `ai_executions(ai_job_id, operation, attempt_number)` 고유 제약 → 한쪽만 실행 |

## 5. Idempotency

- 클라이언트 `Idempotency-Key`(영문·숫자·`-_` 8~100자)를 **Membership과 함께 SHA-256**으로 저장(원문 미저장) → 범위: 기관 × 사용자(Membership) × 키. 작업 종류는 입력 해시에 포함.
- 입력은 정렬된 키로 정규화해 `payload_hash`(SHA-256) 비교.
  - 같은 키 + 같은 입력 → 기존 작업 반환(`replayed: true`, 202)
  - 같은 키 + 다른 입력 → 409 `IDEMPOTENCY_KEY_REUSED`
  - 동시 요청 → 고유 제약 위반을 잡아 먼저 커밋된 작업 반환
- Worker 측: SUCCEEDED·CANCELLED 작업 재실행 금지, 결과는 작업당 1행(`(organization_id, ai_job_id)` 고유), 이전 시도의 늦은 응답은 fencing으로 폐기.

## 6. Retry · Backoff · Timeout

| 분류 | 예 | 처리 |
|---|---|---|
| 재시도 가능 | 연결 실패(`AI_SERVER_UNREACHABLE`), HTTP timeout(`AI_SERVER_TIMEOUT`), FastAPI 503/504·retryable=true(`CAPACITY_EXCEEDED`, `INFERENCE_TIMEOUT`, `STORAGE_UNAVAILABLE`), Worker 내부 일시 오류 | 시도 FAILED(retryable) → 작업 RETRYING → BullMQ 지수 백오프(`AI_JOB_BACKOFF_MS`×2ⁿ) |
| 재시도 불가 | 잘못된 입력, 미지원 엔진, 권한·동의 철회, 입력 파일 없음, 응답 계약 위반(`AI_OUTPUT_INVALID`), 내부 인증 설정 오류(`AI_AUTH_FAILED`) | 즉시 FAILED(`UnrecoverableError`로 BullMQ 재시도 중단) |

- 최대 시도: `AI_JOB_MAX_ATTEMPTS`(기본 3, 최초 포함). BullMQ attempts = 남은 시도 수. DB CHECK `attempts <= max_attempts`.
- Timeout: Worker HTTP `AI_INFERENCE_TIMEOUT_MS`(35s) > FastAPI 실행 제한(30s). HTTP 클라이언트 자동 재시도 없음(중첩 방지).
- Worker 종료: SIGTERM → 새 작업 수신 중지, 진행 중 작업 완료 대기(compose `stop_grace_period: 40s`).

## 7. 취소와 장애 복구

| 상황 | 처리 |
|---|---|
| PENDING/QUEUED/RETRYING 취소 | 즉시 CANCELLED. Queue에 남은 작업은 Worker가 꺼낸 뒤 상태를 보고 건너뜀 |
| RUNNING 취소 | CANCEL_REQUESTED → Worker 감시 루프(0.5초)가 감지해 진행 중 HTTP 요청을 AbortSignal로 중단 → CANCELLED. 이미 도착한 결과도 저장 전 상태를 다시 확인해 폐기 |
| 늦은 결과 | 저장 트랜잭션에서 `SELECT … FOR UPDATE` 후 `current_attempt_id`가 현재 시도와 다르면 폐기(`STALE_ATTEMPT`) |
| Worker 비정상 종료 | (1) BullMQ stalled 감지(잠금 30초)로 재전달 → 처리기가 임대(`lease_expires_at`) 만료를 확인하고 이전 시도를 `WORKER_LOST`로 닫은 뒤 새 시도로 이어받음. (2) 임대 만료 + 60초 후에도 RUNNING이면 복구 배치가 RETRYING + 재발행 Outbox(시도 소진 시 FAILED `WORKER_LEASE_EXPIRED`) |
| 임대 중 중복 전달 | 다른 Worker가 임대 중이면 건너뜀(AI 서버 호출 없음) |
| Queue 유실(Redis 데이터 손실) | QUEUED/RETRYING이 `AI_JOB_REQUEUE_AFTER_MS`(10분) 이상 정체하면 재발행 |
| CANCEL_REQUESTED 후 Worker 소실 | 복구 배치가 CANCELLED로 마무리 |

```mermaid
sequenceDiagram
  participant W1 as Worker A
  participant PG as PostgreSQL
  participant R as BullMQ
  participant W2 as Worker B
  W1->>PG: 시도 #1 RUNNING (lease 120s)
  W1--xW1: 프로세스 종료
  R->>W2: stalled 작업 재전달
  W2->>PG: RUNNING + lease 만료 확인
  W2->>PG: 시도 #1 FAILED(WORKER_LOST), RUNNING→RETRYING→RUNNING, 시도 #2
  W2->>PG: 결과 저장(current_attempt_id = #2)
  Note over W1,PG: 시도 #1의 응답이 늦게 와도 current_attempt_id 불일치로 폐기
```

## 8. 권한·동의 재검증 시점

| 시점 | 내용 |
|---|---|
| 요청 생성 | 역할(@Roles), 기관, 환자 담당 관계(PatientAccessPolicy), 동의(ConsentPolicy), 엔진 가용성 |
| Worker 실행 직전 | 요청자 Membership·사용자 활성, 환자 활성, 담당 관계 유지(`CARE_ASSIGNMENT_ENDED`), 동의 유지(`CONSENT_REVOKED`) → 위반 시 AI 호출 없이 FAILED |
| 결과 조회 | 작업 접근 정책(요청자/담당 치료사), 환자 역할은 검토·공개 흐름 전까지 결과 비공개, ADMIN은 환자 분석 결과 조회 불가 |
| 파일 다운로드 | 파일 접근 정책(docs/41) |

## 9. 현재 동기 실행 엔진 vs 향후 장시간 추론

| 항목 | STEP 07 (PIPELINE_CHECK) | STEP 08+ 장시간 추론 |
|---|---|---|
| 실행 시간 | 밀리초 | 수 초~수 분 |
| 취소 | HTTP 중단 + 결과 폐기(연산은 이미 끝남) | 작업별 격리 프로세스 종료, 진행률 이벤트 |
| Timeout 후 연산 | thread가 끝날 때까지 실행될 수 있음 | 격리 프로세스 kill |
| 상태 전달 | 폴링 | Socket.IO(STEP 13) |
