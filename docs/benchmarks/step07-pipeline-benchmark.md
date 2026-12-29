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
- 이 PC에서는 Windows 애플리케이션 제어 정책 때문에 uvicorn 실행이 차단되어(아래 §6), **실제 HTTP 측정은 GitHub Actions 러너의 uvicorn에서 수행**했다(§3).

## 3. FastAPI 단독 — 실제 HTTP (uvicorn, GitHub Actions 러너) — 측정 완료

CI `pipeline-e2e` 잡, run [52478688718](https://github.com/sungmi01310-sung/remove/actions/runs/52478688718) — `python scripts/benchmark.py --url http://127.0.0.1:8000 --requests 200` (FastAPI 기본 설정: 동시 실행 2)

- 환경: Linux 7.0.0-1024-azure · Intel Xeon Platinum 8573C × 4 vCPU · Python 3.11.18
- Cold 첫 요청: **21.26 ms**

| 동시성 | 요청 | 성공 | 실패 | 평균(ms) | 중앙값(ms) | p95(ms) | 최대(ms) | 엔진 연산 평균(ms) | 처리량(req/s) |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 200 | 200 | 0 | 1.85 | 1.86 | 2.11 | 2.72 | 0.360 | 529.0 |
| 5 | 200 | 200 | 0 | 7.04 | 5.23 | 6.80 | 283.02 | 0.552 | 672.6 |
| 10 | 200 | 200 | 0 | 19.06 | 14.76 | 36.79 | 188.33 | 0.532 | 496.4 |

동시성 5·10의 최대값(수백 ms)은 FastAPI 동시 실행 슬롯(기본 2)을 기다린 요청이다(거절 없이 대기 후 성공).

## 4. 전 구간 (API → Outbox → BullMQ → Worker → FastAPI → PostgreSQL) — 측정 완료

같은 CI run의 `test/pipeline/03-pipeline-benchmark.pipeline-spec.ts` (실제 PostgreSQL 17 · Redis 7.4 · BullMQ · uvicorn). 측정값은 DB 타임스탬프에서 계산. warm-up 3건 제외, 각 20건.

- 설정: Worker 동시성 2, FastAPI 동시 실행 2, **Outbox 폴링 100ms(테스트 설정, 기본 1000ms)**

| 동시성 | 요청 | 성공 | 실패 | 처리량(job/s) | E2E 평균 | E2E 중앙값 | E2E p95 | E2E 최대 | Queue 대기 평균/p95 | Worker 처리 평균/p95 | HTTP 왕복(추론 제외) 평균 | FastAPI 연산 평균 | DB 저장 평균 |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 20 | 20 | 0 | 4.99 | 158.4 | 158.0 | 179.0 | 180.0 | 149.2 / 169.0 | 9.3 / 11.0 | 3.3 | 1.0 | 5.0 |
| 5 | 20 | 20 | 0 | 19.28 | 184.8 | 168.0 | 230.0 | 234.0 | 175.8 / 221.0 | 9.0 / 10.0 | 3.3 | 0.9 | 4.8 |
| 10 | 20 | 20 | 0 | 31.58 | 201.5 | 196.0 | 227.0 | 229.0 | 192.4 / 217.0 | 9.1 / 10.0 | 3.2 | 0.8 | 5.0 |

(단위 ms. E2E = 작업 생성 → SUCCEEDED, Queue 대기 = 생성 → 시도 시작, Worker 처리 = 시도 시작 → 결과 저장 완료, DB 저장 = Worker 처리 − FastAPI 응답까지 시간)

해석:
- **E2E 시간의 90% 이상이 Queue 대기**다. Outbox 폴링 주기(100ms)의 평균 절반 대기 + BullMQ 전달 지연이 대부분이며, 실제 처리(Worker 9ms = HTTP 왕복 3ms + 연산 1ms + 저장 5ms)는 작다. 기본 폴링 1000ms에서는 대기가 폴링 주기에 비례해 늘어난다(기본값으로는 측정하지 않음).
- 처리량은 동시 요청 수에 비례해 늘었다(Worker 동시성 2의 처리 시간이 짧아 병목이 아님). 이 수치를 실제 모델 추론 작업에 적용할 수 없다.
- 개선 여지(필요 시): 작업 생성 직후 Outbox를 즉시 발행하는 알림(예: PostgreSQL LISTEN/NOTIFY) — 현재 단계에서는 구현하지 않았다.

## 5. 로컬 Docker 전 구간 측정

이 PC의 Docker Desktop 엔진이 동작하지 않아(WSL 미설치) 로컬 컨테이너 측정은 하지 않았다. 측정하지 않은 값을 추정해 적지 않는다.

## 6. 측정 한계

- 로컬 Windows에서 uvicorn 의존성(click → ctypes 확장 모듈)이 애플리케이션 제어 정책으로 차단되어 FastAPI 프로세스를 직접 띄울 수 없었다. 그래서 FastAPI 단독 값은 in-process ASGI(네트워크 계층 제외)로 측정했다.
- 개발용 설정·합성 입력·단일 러너(4 vCPU)다. 실제 모델 추론(수 초 단위), 대용량 입력 파일, 다중 Worker 배포의 성능은 별도로 측정해야 한다.
