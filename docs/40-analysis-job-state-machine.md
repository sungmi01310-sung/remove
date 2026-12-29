# 40. 분석 작업 상태 머신 · 데이터 모델

## 1. 상태

기존 STEP 03 `ai_job_status`(QUEUED/RUNNING/SUCCEEDED/FAILED/CANCELLED)를 **비파괴적으로 확장**했다(값 추가, 기존 값 유지). 문서·화면 용어와의 대응:

| DB 값 | 문서 용어 | 의미 | 화면 표시 |
|---|---|---|---|
| PENDING | PENDING | AIJob·Outbox 기록됨, Queue 발행 전 | 접수 |
| QUEUED | QUEUED | BullMQ 발행 완료 | 대기 |
| RUNNING | PROCESSING | Worker가 실행 중(시도 1개가 current) | 처리 중 |
| RETRYING | RETRYING | 재시도 가능 실패 후 백오프 대기 | 재시도 대기 |
| CANCEL_REQUESTED | CANCEL_REQUESTED | 실행 중 취소 요청 | 취소 요청됨 |
| SUCCEEDED | COMPLETED | 결과 저장 완료(임상 검토 완료가 아님) | 완료 |
| FAILED | FAILED | 최종 실패 | 실패 |
| CANCELLED | CANCELLED | 취소 완료 | 취소 |

종료 상태: SUCCEEDED, FAILED, CANCELLED (변경 불가, Frontend 폴링 종료).

## 2. 전이

```mermaid
stateDiagram-v2
  [*] --> PENDING: API (AIJob + Outbox)
  PENDING --> QUEUED: Publisher 발행
  PENDING --> CANCELLED: 취소
  PENDING --> FAILED: 발행 한도 초과
  QUEUED --> RUNNING: Worker 시도 시작
  QUEUED --> CANCELLED: 취소
  QUEUED --> FAILED: 시도 소진
  RUNNING --> SUCCEEDED: 결과 저장
  RUNNING --> RETRYING: 재시도 가능 실패 / 임대 만료
  RUNNING --> FAILED: 재시도 불가 / 시도 소진
  RUNNING --> CANCEL_REQUESTED: 실행 중 취소
  RETRYING --> RUNNING: 다음 시도
  RETRYING --> CANCELLED: 취소
  RETRYING --> FAILED: 시도 소진
  CANCEL_REQUESTED --> CANCELLED: Worker 중단 / 복구 배치
  FAILED --> QUEUED: (STEP 03 수동 재시도 호환)
  SUCCEEDED --> [*]
  CANCELLED --> [*]
```

- 전이는 DB 트리거 `remove_ai_job_transition()`가 강제한다(위반 시 `REMOVE_INVALID_STATE_TRANSITION`). 애플리케이션은 조건부 UPDATE(`WHERE status IN (…) AND current_attempt_id = …`)로 경쟁을 해소한다.
- `RETRYING → QUEUED`는 사용하지 않는다(재발행 Outbox 이벤트는 상태를 RETRYING으로 둔 채 Queue에만 넣는다).
- 실패 작업을 다시 요청하면 기존 실행을 덮어쓰지 않고 새 작업(새 Idempotency-Key)을 만든다.

TS 동일 표: `packages/shared-types/src/ai-job.ts` `AI_JOB_TRANSITIONS`.

## 3. 데이터 모델

```mermaid
erDiagram
  ai_jobs ||--o{ ai_executions : "시도"
  ai_jobs ||--o| pipeline_check_results : "진단 결과(1)"
  ai_jobs ||--o| analysis_results : "환자 결과(1)"
  ai_executions ||--o| pipeline_check_results : "생성 시도"
  ai_executions ||--o| analysis_results : "생성 시도"
  ai_jobs }o--o| media_assets : "input_file_id"
  analysis_results }o--o| media_assets : "result_artifact_id"
  ai_jobs ||..o{ outbox_events : "aggregate_id (FK 없음)"
```

### ai_jobs (기존 확장)

| 추가 컬럼 | 용도 |
|---|---|
| requested_by_membership_id | 행위 당시 Membership(실행 직전 재검증 기준) |
| max_attempts (1~10) | 최대 시도. CHECK `attempts <= max_attempts` |
| current_attempt_id | **Fencing token** = 현재 유효한 ai_executions.id |
| lease_expires_at | 실행 임대 만료 시각(RUNNING·CANCEL_REQUESTED에서만) |
| payload_hash (sha256) | Idempotency 입력 비교 |
| input_payload (jsonb) | 최소 입력(합성 좌표·시뮬레이션). 개인정보 키 금지 CHECK |
| input_file_id | 입력 파일(media_assets) |
| queued_at / cancel_requested_at / cancelled_at | 시각. CANCEL_REQUESTED·CANCELLED에는 해당 시각 필수(CHECK) |

PIPELINE_CHECK 작업은 **명확히 분리된 레코드 유형**으로 관리한다: `job_type='PIPELINE_CHECK'`이면 대상 FK 0개 + `patient_id IS NULL`, 그 외 유형은 기존 규칙(대상 FK 정확히 1개, 유형-대상 일치)을 그대로 유지한다. 환자 분석 작업의 제약은 완화하지 않았다. 진행 중 작업 1개 제한 부분 고유 인덱스는 새 활성 상태(PENDING/RETRYING/CANCEL_REQUESTED)까지 포함하도록 재생성했다.

### ai_executions (기존 확장) — 시도 기록

`attempt_number`, `status`, `started_at`, `finished_at`, `latency_ms`, `error_code`, `retryable`. 입력 원문·Secret은 저장하지 않는다. 고유 `(ai_job_id, operation, attempt_number)`.

### pipeline_check_results (신규) — 개발용 진단 결과

환자와 연결되지 않고 환자 분석 결과·재활 경과에 포함되지 않는다. **모델 이름·버전 컬럼 자체가 없다**(학습 모델 아님). `schema_version`, `engine_name/version`, `device`, `metrics`, `quality_flags`, `warnings`, `inference_duration_ms`(AI 서버 내부 측정), `total_processing_duration_ms`(Worker 기준). 작업당·시도당 1행 고유, 수정 금지 트리거.

### analysis_results (신규) — 환자 분석 결과 (STEP 08+에서 채움)

`patient_id` 필수, `schema_version`, 엔진·모델 정보, `metrics`, `quality_flags`, `warnings`, `result_artifact_id`, `inference_duration_ms`, `total_processing_duration_ms`, `review_status`(NOT_REVIEWED 기본 — **분석 완료 ≠ 치료사 검토·공개**). CHECK: `analysis_type <> 'PIPELINE_CHECK'`, `engine_kind='NUMERIC_CHECK'`이면 모델 정보 NULL. 작업당 1행 고유, 수정 금지 트리거.

### outbox_events (신규)

`aggregate_type`, `aggregate_id`, `event_type`(AI_JOB_REQUESTED / AI_JOB_REQUEUED), `payload`(식별자만, 개인정보 키 금지 CHECK), `status`(PENDING/PUBLISHED/FAILED), `attempts`, `available_at`, `last_error_code`, `published_at`. 인덱스 `(status, available_at)`.

## 4. 마이그레이션

| 마이그레이션 | 내용 |
|---|---|
| `20261230010000_step07_enum_values` | enum 값 추가만(같은 트랜잭션에서 새 enum 값을 쓸 수 없는 PostgreSQL 제약 때문에 분리) |
| `20261230010100_step07_async_pipeline` | ai_jobs·ai_executions·media_assets 확장, outbox_events·analysis_results 생성, 백필, CHECK, 전이 트리거 교체 |
| `20261230010200_step07_diagnostic_results` | 진단 결과를 pipeline_check_results로 **분리**(기존 합성 결과 행은 삭제하지 않고 이동), analysis_results를 환자 전용으로 강화, media_asset_status에 VERIFYING 추가 |

세 번째 마이그레이션은 "개발용 PIPELINE_CHECK를 환자 분석 결과 테이블에 넣지 않는다"는 요구를 구현 도중 다시 확인하고 추가한 것이다. 이미 적용한 두 번째 마이그레이션은 수정하지 않았다. 모두 `migrate deploy`로 dev·test DB에 적용했고 drift 없음.
