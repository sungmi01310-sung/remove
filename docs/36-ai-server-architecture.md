# 36. AI Server 아키텍처 (STEP 07)

> 범위: FastAPI AI 서버 구조와 NestJS·Worker와의 책임 분리. 실제 AI 모델(MediaPipe·PyTorch·Whisper 등)은 **아직 로드하지 않는다**.
> STEP 07의 유일한 실행 엔진은 개발·테스트용 `PIPELINE_CHECK`(NumPy 결정적 기하 연산)이며, AI 추론이나 임상 결과가 아니다.

## 1. 전체 구조

```mermaid
flowchart LR
  FE[Next.js Frontend] -- Cookie 인증 REST --> API[NestJS API 프로세스]
  API -- AIJob + OutboxEvent<br/>단일 트랜잭션 --> PG[(PostgreSQL)]
  API -- 서버 경유 다운로드 / 서명 URL 발급 --> S3[(S3 호환 Object Storage<br/>RustFS·MinIO·AWS S3)]
  FE -- 서명 URL PUT(staging) --> S3
  W[NestJS Worker 프로세스] -- Outbox 폴링<br/>FOR UPDATE SKIP LOCKED --> PG
  W -- Queue.add(jobId=outboxId) --> R[(Redis / BullMQ)]
  R -- 작업 소비 --> W
  W -- Bearer 내부 서비스 Token<br/>POST /internal/v1/analysis/execute --> AI[FastAPI AI Server]
  AI -- 입력 파일 읽기(검증된 최종 키만) --> S3
  W -- 결과 저장(fencing) --> PG
```

| 구성 요소 | 책임 | 하지 않는 것 |
|---|---|---|
| Next.js | 화면, 작업 요청, 상태 폴링(TanStack Query) | AI 서버 직접 호출, 내부 Token 보관(`NEXT_PUBLIC_` 금지) |
| NestJS API | 사용자 인증(JWT Cookie)·기관·환자 접근 정책·동의·Idempotency·AIJob/Outbox 기록·파일 권한 | Redis 직접 쓰기, 분석 실행 대기(요청은 202로 즉시 반환) |
| NestJS Worker | Outbox→BullMQ 발행, 작업 소비, 실행 직전 권한·동의 재검증, FastAPI 호출, 재시도·취소·fencing, 결과 저장, 복구·저장소 정리 | 사용자 JWT 전달 |
| FastAPI | 입력 검증, 엔진 레지스트리 조회, 동시 실행 제한, 실행 시간 측정, 구조화 결과 반환 | 사용자 비밀번호·Refresh Token 처리, BullMQ Redis 자료구조 직접 접근, 장시간 백그라운드 작업 |
| PostgreSQL | 작업 상태·결과의 **최종 원본** | — |
| Redis/BullMQ | 작업 대기열·재시도 백오프 | 최종 상태 보관 |

## 2. FastAPI 애플리케이션 구성

```
apps/ai-server/app/
  main.py                  create_app(): Settings·지표·엔진 레지스트리·저장소·추론 서비스 초기화, lifespan
  api/v1/health.py         공개 /health/live, /health/ready (모니터링용, 내부 Token 불필요)
  api/internal/routes.py   /internal/v1/* (Bearer 내부 Token 필수)
  core/config.py           pydantic-settings — production에서 Token 누락 시 기동 실패
  core/security.py         hmac.compare_digest 상수 시간 비교, 미설정 시 내부 API 503(fail-closed)
  core/limits.py           요청 크기 제한(Content-Length + 실제 수신 바이트) → 413
  core/middleware.py       Request ID(x-request-id), Server-Timing(실행 시간), 접근 로그
  core/metrics.py          prometheus-client 지표(앱별 Registry)
  core/exceptions.py       공통 오류 본문 {success:false,error:{code,message,retryable?},requestId}
  engines/base.py          AnalysisEngine ABC: health_check / validate_input / preprocess / execute / postprocess
  engines/registry.py      구현된 엔진만 등록(중복 거부·초기화 실패 격리)
  engines/pipeline_check.py PIPELINE_CHECK (numpy-geometry-check 1.0.0)
  models/registry.py       ModelMetadata·ModelRegistry(허용 경로·SHA-256·직렬화 형식 정책) — 로드된 모델 없음
  services/inference.py    Semaphore 동시 실행 제한, 실행 timeout, 장애 시뮬레이션(비운영)
  services/storage.py      boto3 읽기 전용, 버킷·키·조직 검증, 크기·SHA-256 재검증
  utils/geometry.py        distance / vector / norm / angle_between / joint_angle / path_length
  schemas/internal.py      Worker↔FastAPI 계약(Pydantic, extra="forbid")
scripts/                   export_contract_schema.py, smoke_test.py, benchmark.py
```

기존 STEP 02~03 구조(공개 health, 데이터 계약 `schemas/contracts.py`, JSON 로깅)를 그대로 유지하고 확장했다. 필요 없는 빈 모듈은 만들지 않았다.

### 2-1. Lifecycle

- `create_app()`에서 요청마다 다시 만들지 않을 공통 리소스(Settings, Metrics Registry, Engine Registry, StorageReader, InferenceService)를 한 번 생성한다.
- `lifespan` 시작 시 `initialized=True`, `models_initialized=False`(학습 모델 미로드 사실 그대로). 종료 시 `initialized=False`.
- 모델이 준비되지 않았는데 준비 완료를 반환하지 않는다. `PIPELINE_CHECK` 준비 여부는 모델 로딩과 별개로 `pipelineCheckReady`로 보고한다.

### 2-2. 엔진 인터페이스와 레지스트리

```python
class AnalysisEngine(ABC):
    info: EngineInfo                         # analysis_type, engine_name, engine_version, kind, result_source
    def health_check(self) -> (bool, reason)
    def validate_input(self, payload, file_bytes)
    def preprocess(self, validated)
    def execute(self, processed)
    def postprocess(self, raw) -> EngineOutput
    def run(self, payload, file_bytes)       # 위 순서로 호출
```

- 레지스트리에는 **구현이 끝난 엔진만** 등록한다. 미구현 유형(POSTURE/MOTION/GAIT/TRANSCRIPTION/NOTE_GENERATION/KNOWLEDGE_INDEXING/REPORT_GENERATION)은 엔진 클래스가 없고, capabilities에서 `available=false, unavailableReason=NOT_IMPLEMENTED`로 보고한다.
- 같은 유형 중복 등록은 `DuplicateEngineError`. 엔진 생성 실패는 해당 유형만 `INIT_FAILED`로 비활성화하고 서버는 기동한다.
- 알 수 없는 유형은 Pydantic Enum 검증에서 400, 등록되지 않은 유형은 `ENGINE_UNAVAILABLE`(422, 재시도 불가).

### 2-3. 실행 제한

| 항목 | 설정 | 동작 |
|---|---|---|
| 요청 크기 | `AI_MAX_REQUEST_BYTES`(기본 256KB) | 초과 413 `PAYLOAD_TOO_LARGE` |
| 동시 실행 | `AI_MAX_CONCURRENT_EXECUTIONS`(기본 2) | 슬롯 대기 `AI_CONCURRENCY_WAIT_SECONDS` 초과 시 503 `CAPACITY_EXCEEDED`(재시도 가능) |
| 실행 시간 | `AI_INFERENCE_TIMEOUT_SECONDS`(기본 30) | 초과 504 `INFERENCE_TIMEOUT`(재시도 가능) |
| 장치 | `AI_DEVICE=cpu` | STEP 07은 CPU 전용(GPU 필수 아님) |

Worker 동시성(`AI_WORKER_CONCURRENCY`, 기본 2)과 FastAPI 동시 실행 수(기본 2)를 같게 두어 Worker가 FastAPI를 과도하게 밀어붙이지 않는다. FastAPI가 거절(503)하면 Worker가 백오프 재시도한다.

> 주의: FastAPI 실행 timeout이나 Worker HTTP timeout이 발생해도 이미 시작된 CPU 연산(thread)이 즉시 멈추지 않는다. STEP 07 엔진은 밀리초 단위라 문제가 없지만, 장시간 모델 추론 단계(STEP 08+)에서는 격리된 실행 프로세스(작업별 프로세스·취소 가능 실행기)를 도입한다.

## 3. NestJS 측 구성

| 경로 | 역할 |
|---|---|
| `src/integrations/ai/ai-integration.service.ts` | AI 클라이언트: `checkHealth()`, `getCapabilities()`, `executeAnalysis()` — timeout, 내부 Token, Request ID, 오류 본문의 code·retryable 해석, AbortSignal 취소. HTTP 자동 재시도 없음(재시도는 Worker 책임) |
| `src/integrations/ai/analysis-response.validator.ts` | FastAPI 응답 재검증(fencing·계약 외 필드·모델 정보 규칙) |
| `src/ai-jobs/*` | 작업 생성(202)·조회·결과·취소·capabilities, 개발용 PIPELINE_CHECK API |
| `src/outbox/outbox.publisher.ts` | Transactional Outbox 발행 |
| `src/worker/*` | `worker.main.ts`(독립 프로세스), `WorkerRuntime`, `AnalysisProcessor`, `MaintenanceService` |
| `src/storage/*`, `src/files/*` | S3 호환 저장소, 업로드·검증·다운로드·삭제 |
| `src/metrics/*` | prom-client 지표, 내부 지표 리스너 |

## 4. 실행 방법 요약

| 대상 | 명령 |
|---|---|
| Frontend | `corepack yarn dev:frontend` |
| Backend API | `corepack yarn dev:backend` |
| Worker | `corepack yarn dev:worker` |
| FastAPI | `cd apps/ai-server && python -m uvicorn app.main:app --port 8000` |
| 전체(Docker) | `docker compose up -d --build` (docs/40, docs/43 참고) |

## 5. 현재 구현 범위 / 계획 범위

| 구분 | 내용 |
|---|---|
| 구현 | FastAPI 내부 API, 엔진 인터페이스·레지스트리, 모델 레지스트리 정책, PIPELINE_CHECK, 내부 서비스 인증, 비동기 파이프라인(Outbox·BullMQ·Worker), 재시도·timeout·취소·fencing·복구, 파일 업로드 검증, 지표·구조화 로그 |
| 계획(STEP 08+) | MediaPipe 자세 추론(브라우저), 서버 측 자세·운동·보행 엔진, 모델 파일 로딩·캐시, 장시간 추론 격리 실행, Socket.IO 실시간 상태(STEP 13) |
