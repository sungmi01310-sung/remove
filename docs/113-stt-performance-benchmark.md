# 113. STT 성능 측정 — RTF·Latency·Memory·동시 처리

> 측정 환경: 개발 PC(Windows 11, AMD Ryzen 5 5600 6코어/12스레드), faster-whisper 1.2.1 / CTranslate2 4.9.5, **CPU int8**, `cpu_threads=2`.
> 다른 작업(테스트·빌드)이 없을 때 다시 측정한 값이다. 처음 측정은 백엔드 테스트와 겹쳐 오염되어 버렸다.
> GPU는 측정하지 않았다. CTranslate2가 CUDA 장치 1개를 인식했지만, CUDA 런타임 라이브러리(cuBLAS, cuDNN)를 설치하지 않았다. 대용량 패키지를 추가하지 않는다는 원칙에 따랐다.

## 정의

- **RTF**: 전체 STT 처리 시간(디코딩·VAD·추론·후처리) ÷ 음성 길이. 1보다 작으면 음성 길이보다 빨리 끝난다. 스트리밍 STT라는 뜻은 아니다. 녹음이 끝난 뒤 일괄 처리한다.
- **추론 시간**: `model.transcribe()` 생성기를 끝까지 소비한 시간. 생성기는 lazy라서 소비 전에 재면 추론 시간이 빠진다.
- **모델 적재**: 프로세스에서 처음 `WhisperModel`을 만드는 시간(cold). 이후 요청은 Cache를 쓴다.
- **최대 RSS**: 평가 Worker 프로세스의 최대 상주 메모리(psutil로 샘플링). 모델, 런타임, 평가 데이터가 포함된다.

## 모델별(평가 세트 52개 항목, 총 음성 224.5초, 기본 설정)

| 모델 | model.bin | 적재(cold) | 전체 RTF | 항목 RTF p50 | 항목 RTF p95 | 추론 p50 | 추론 p95 | 최대 RSS |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| tiny | 75.5 MB | 0.19 s | 0.274 | 0.129 | 2.007 | 455 ms | 6150 ms | 294 MB |
| base | 145.2 MB | 0.35 s | **0.206** | 0.253 | 0.533 | 870 ms | 1163 ms | 347 MB |
| small | 483.5 MB | 0.94 s | 0.624 | 0.761 | 1.601 | 2711 ms | 3191 ms | 693 MB |

- **tiny의 전체 RTF가 base보다 느렸다.** tiny는 잡음 샘플에서 반복 출력과 temperature fallback(재디코딩)이 일어나 일부 항목이 오래 걸렸다(항목 RTF p95 2.0, 추론 p95 6.2초). 작은 모델이 항상 빠르지는 않다.
- 짧은 항목은 고정 비용(인코더 30초 창, VAD) 때문에 항목 RTF가 1을 넘을 수 있다. small p95 1.6이 그 예다. 긴 음성에서는 RTF가 낮아진다(아래 32.2초 음성에서 small 0.32).
- 설정별 비교(전체 RTF):

| 모델 | 기본 | VAD 끔 | 용어 Prompt |
|---|---:|---:|---:|
| tiny | 0.274 | 0.354 | 0.875 |
| base | 0.206 | 0.234 | 0.845 |
| small | 0.624 | 0.610 | 0.723 |

  - 용어 Prompt는 모든 모델에서 느려졌다. Prompt 토큰이 추가되고, tiny와 base에서는 반복 출력 때문에 fallback이 늘었다.

![성능](assets/step14/charts/step14-performance.png)

## 기존 AI와 동시 처리(자원 격리 시나리오)

`apps/ai-server/scripts/stt_resource.py`의 결과를 `docs/assets/step14/evaluation/resource/scenarios.json`에 저장했다.
- 보행 분석: STEP 12 엔진을 직접 호출했다. 입력은 합성 좌표 300프레임이다.
- STT: whisper-small이 생성 음성 D_LONG 3개를 이어 붙인 32.2초 음성을 전사했다.
- 각 역할은 별도 프로세스에서 돌렸다. 운영에서는 STT가 FastAPI 프로세스 안의 스레드로 돌기 때문에, 이 측정은 GIL 경합까지 재현하지 않는다. CPU 경합만 재현한다.

| 시나리오 | 보행 분석 1회 p50 / p95 | STT RTF |
|---|---:|---:|
| A 보행 분석 단독(25초 동안 337회) | 70.2 / 92.1 ms | — |
| B STT 단독 | — | 0.318 (10.23 s) |
| C 보행 + STT 동시(STT 실행 구간 안의 111회만 집계) | 95.6 / 116.6 ms | 0.328 (10.55 s) |
| D STT 2개 동시 | — | 0.367 / 0.367 (각 11.82 s) |
| E 실시간 WebSocket + STT | **NOT_RUN** | 로컬에 Redis와 Node 실시간 스택이 없어 실행하지 않음 |

- STT가 돌면 기존 보행 분석의 p95가 92 → 117 ms(+27 %)로 늘었다. 분석은 멈추지 않고 계속 처리되었다.
- STT 2개를 동시에 돌리면 각 RTF가 0.318 → 0.367로 늘었다. 그래도 순차 처리(2 × 10.2 s)보다 전체 완료가 빠르다. 다만 기본 동시성 1을 유지했다. 이유는 다음과 같다.
  1. 운영 서버의 CPU 코어 수를 모른다.
  2. 메모리가 동시 작업 수만큼 늘어난다(small 약 0.7 GB).
  3. 기존 분석 지연에 주는 영향이 커진다.
- 운영에서 이 영향을 줄이는 장치:
  - BullMQ speech Queue 분리(동시성 `AI_SPEECH_WORKER_CONCURRENCY`, 기본 1)
  - FastAPI STT Semaphore(`AI_STT_MAX_CONCURRENCY`, 기본 1)
  - `AI_STT_CPU_THREADS`(기본 2)
  - STT 전용 Timeout
- STEP 13 실시간 분석은 NestJS(Node) 프로세스에서 돌고 FastAPI STT와 프로세스가 다르다. 같은 서버에서 CPU를 나누면 영향이 있을 수 있지만 측정하지 않았다(E).

![자원 격리](assets/step14/charts/step14-resource-isolation.png)

## CI 실제 인프라 측정

- CI(ubuntu-latest, GitHub Actions Runner)는 whisper-tiny로 실제 인프라 파이프라인 E2E를 돈다.
  - 경로: PostgreSQL → Outbox → speech Queue → Worker → FastAPI → RustFS
  - 작업 생성부터 완료까지의 시간을 `stt-pipeline-timings` artifact로 남긴다.
- 값은 문서 114에 기록한다. Runner 성능은 개발 PC와 다르므로 위 표와 직접 비교하지 않는다.

## 해석의 한계

- 측정 대상은 생성 음성(TTS 1명), 단일 PC, CPU int8이다. 실제 15분 상담, 여러 동시 사용자, GPU 서버의 수치가 아니다.
- RTF와 지연은 실행할 때마다 몇 % 흔들린다. 반복 측정 평균이 아니라 한 번 실행한 값이다. 처음(오염된) 측정과 다시 측정한 값의 차이는 tiny RTF 0.287 → 0.274, base 0.240 → 0.206 정도였다.
