# 83. 모델 성능 벤치마크

측정: CI ML Training(52663944956) `model:benchmark --repeats 50 --warmup 5` · Linux(Azure) x86_64 · Python 3.11.18 · PyTorch 2.16.0+cpu · torch threads 2 · **CPU만**(CUDA 미사용 — GPU 수치 없음). 결과 원본: [assets/step11/benchmark-inference.json](assets/step11/benchmark-inference.json)

## 서빙 모델(1D CNN, 가중치 269,589 B)

| 항목 | 값 |
|---|---|
| Cold start(패키지 검증 + 로드 + Warm-up) | 7.09 ms |
| 가중치 로드 | 4.31 ms |
| Warm-up 1회 | 1.13 ms |

## 세션 요청(Synthetic 20초 녹화, 463 프레임 → 9 Window, 반복 50)

| 단계 | p50 | p95 |
|---|---|---|
| 전처리(Feature·Sequence·정규화) | 5.52 ms | 5.68 ms |
| Forward | 0.97 ms | 1.06 ms |
| 후처리(판정·집계) | 0.14 ms | 0.17 ms |
| **전체** | **6.66 ms** | **7.00 ms** |

전처리가 대부분이다(Forward의 약 5.7배). 저장소 읽기·gzip·JSON 파싱·HTTP·Queue 시간은 포함하지 않았다(CI 파이프라인 E2E 시간은 `classification-pipeline-timings` 아티팩트).

## 배치 Forward(1D CNN, 반복 50)

| batch | p50 | p95 | 처리량 |
|---|---|---|---|
| 1 | 0.269 ms | 0.295 ms | 3,720 windows/s |
| 8 | 0.720 ms | 0.731 ms | 11,108 |
| 16 | 1.030 ms | 1.055 ms | 15,533 |
| 32 | 1.705 ms | 1.754 ms | 18,773 |

## 구조 비교(같은 Feature 차원 78, 반복 50 — 계산 시간은 가중치 값과 무관하므로 같은 구성의 새 모델로 측정)

| 구조 | 파라미터 | state_dict | batch 1 p50 | batch 32 p50 |
|---|---|---|---|---|
| LSTM | 76,101 | 309,049 B | 0.538 ms | 2.764 ms |
| 1D CNN | 66,757 | 269,781 B | 0.227 ms | 1.671 ms |

1D CNN이 LSTM보다 작고 batch 1에서 약 2.4배 빠르다(LSTM은 시점 순차 계산).

## 학습(CI, CPU)

| 실험 | 학습 시간 | Epoch(Best) | Python 할당 peak(tracemalloc) |
|---|---|---|---|
| LSTM COORDS | 13.1 s | 19 (12) | 68.2 MB(첫 PyTorch 실험 — 라이브러리 초기화 포함) |
| LSTM ANGLES | 21.3 s | 29 (22) | 0.6 MB |
| LSTM COORDS_ANGLES | 18.9 s | 26 (19) | 0.4 MB |
| LSTM FULL | 14.7 s | 20 (13) | 0.4 MB |
| 1D CNN FULL | 5.5 s | 12 (5) | 0.5 MB |
| Random Forest | 1.4 s | — | — |

tracemalloc은 Python 할당만 잰다(PyTorch C++ 텐서 메모리·프로세스 RSS 아님). 데이터셋 생성 약 2분, Window 구축(증강 포함) 포함 전체 ML Training 잡은 약 6분.
