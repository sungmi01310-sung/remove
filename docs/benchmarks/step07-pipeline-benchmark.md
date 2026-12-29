# STEP 07 Pipeline Benchmark — PIPELINE_CHECK

> 이 수치는 **합성 좌표에 대한 NumPy 결정적 기하 연산(PIPELINE_CHECK)** 과 파이프라인 오버헤드를 잰 것이다.
> 실제 PyTorch/MediaPipe 모델 추론 시간이나 실시간 Pose Estimation 성능이 **아니다**.

## 1. 측정 환경

| 항목 | 값 |
|---|---|
| CPU | AMD Ryzen 5 5600 6-Core (12 스레드) |
| RAM | 31.9 GB |
| OS | Windows 11 Home (10.0.26300) |
| Python | 3.11.18 (uv 관리 CPython), FastAPI 0.168.4, NumPy 2.4.6 |
| 입력 | `[[1,0],[0,0],[0,1]]` (기대값 ANGLE_BETWEEN_VECTORS = 90°) — 모든 응답에서 90° 확인, 아니면 실패로 집계 |
| 도구 | `apps/ai-server/scripts/benchmark.py` (요청 300건 × 동시성 1·5·10, 첫 요청은 cold로 별도 기록) |

## 2. FastAPI 단독 (in-process ASGI, 네트워크 없음) — 측정 완료

`python scripts/benchmark.py --inprocess --requests 300` (2026-12-29 실행)

- Cold 첫 요청: **12.49 ms** (앱 생성 직후 첫 요청: 라우팅·Pydantic 스키마·스레드 풀 준비 포함)

| 동시성 | 요청 | 성공 | 실패 | 평균(ms) | 중앙값(ms) | p95(ms) | 최대(ms) | 엔진 연산 평균(ms) | 처리량(req/s) |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 300 | 300 | 0 | 1.57 | 1.47 | 2.17 | 2.88 | 0.352 | 620.9 |
| 5 | 300 | 300 | 0 | 5.98 | 5.95 | 7.87 | 10.75 | 3.633 | 691.0 |
| 10 | 300 | 300 | 0 | 15.17 | 14.41 | 24.12 | 34.65 | 9.252 | 510.4 |

해석:
- 연산 자체는 0.35ms 수준이다. 요청 지연의 대부분은 ASGI·Pydantic 검증·직렬화와 `asyncio.to_thread` 스케줄링이다.
- "엔진 연산 평균"(`execution.durationMs`)은 세마포어 획득 후부터 측정하므로, 동시성이 높을수록 스레드 풀 대기·GIL 경합이 포함되어 커진다. 이 측정은 `AI_MAX_CONCURRENT_EXECUTIONS=16`으로 실행해 세마포어 거절(503)이 생기지 않게 했다(운영 기본값 2에서는 동시성 10 요청 일부가 `CAPACITY_EXCEEDED`로 재시도된다 — 의도된 보호 동작).
- 이 PC에서는 Windows 애플리케이션 제어 정책 때문에 uvicorn 실행이 차단되어(아래 §4), **실제 HTTP 왕복 측정은 Docker 컨테이너에서 수행**한다.

## 3. 전 구간 (API → Outbox → BullMQ → Worker → FastAPI → PostgreSQL)

| 측정 항목 | 방법 | 결과 |
|---|---|---|
| HTTP 요청 왕복(Worker→FastAPI) | `ai_executions.latency_ms` − 결과의 `inference_duration_ms` | Docker 환경 실행 후 기록 |
| Queue 대기 시간 | `remove_analysis_queue_wait_seconds` / `started_at − created_at` | Docker 환경 실행 후 기록 |
| Worker 처리 시간 | `ai_executions.latency_ms` | Docker 환경 실행 후 기록 |
| PostgreSQL 결과 저장 | 저장 트랜잭션 구간 | Docker 환경 실행 후 기록 |
| 전체 E2E | `finished_at − created_at` | Docker 환경 실행 후 기록 |

> 상태: **미측정** — 이 PC의 Docker Desktop 엔진이 아직 동작하지 않는다(WSL 미설치). 측정하지 않은 값을 추정해 적지 않는다.

## 4. 측정 한계

- 로컬 Windows에서 uvicorn 의존성(click → ctypes 확장 모듈)이 애플리케이션 제어 정책으로 차단되어 FastAPI 프로세스를 직접 띄울 수 없었다. 그래서 FastAPI 단독 값은 in-process ASGI(네트워크 계층 제외)로 측정했다.
- 단일 PC·개발용 설정·합성 입력이다. 실제 모델 추론(수 초 단위), 대용량 입력 파일, 다중 Worker 배포의 성능은 별도로 측정해야 한다.
