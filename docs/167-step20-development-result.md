# RE:MOVE STEP 20 결과 — AI 평가와 성능 개선

상태 표시: **VERIFIED** 실제로 실행해 확인, **PARTIALLY_VERIFIED** 일부만 확인, **NOT_RUN** 실행하지 않음, **BLOCKED** 지금 환경에서 할 수 없음, **FAILED** 실행했으나 목표에 못 미침, **NOT_APPLICABLE** 해당 없음.

## 1. 최종 완료 상태

**COMPLETED_PARTIALLY_VERIFIED**

평가 도구를 만들고 모든 AI 기능을 실제 모델로 다시 쟀으며, 그 과정에서 찾은 문제를 고쳤다. 다음은 확인하지 못했다.

- 실제 사람의 동작과 보행, 실제 상담 음성
- 재활 전문가의 평가
- GPU, 운영 서버, 60분 연속 실행

## 2. 가장 큰 변화

| 엔진 | 지표 | 전 | 뒤 | 차이 | 변화율 | 자료 | 표본 | 검증 범위 |
|---|---|---|---|---|---|---|---|---|
| 운동 분류 | Macro F1 | 0.742 | 0.895 | +0.153 | +21% | 합성 운동 v2 test | 662 | 합성 |
| 운동 분류 | 모르는 동작 오답률 | 46.6% | 33.9% | -12.7%p | -27% | 합성 운동 v2 test | 118 | 합성 |
| 치료 일지 | strict F1 | 0.426 | 0.868 | +0.442 | +104% | 합성 상담 v4 test | 12 | 합성, 독립 시험 |
| 치료 일지 | 건당 시간 중앙값 | 54.7초 | 18.1초 | -36.6초 | -67% | 합성 상담 v4 test | 12 | 개발 PC |
| API | 내 정보 처리량 | 298건/초 | 438건/초 | +140건/초 | +47% | 합성 DB | 동시 50 | 개발 PC |
| API | 환자 목록 p95 | 366ms | 234ms | -132ms | -36% | 합성 DB | 동시 50 | 개발 PC |
| LLM | 짧은 요청 평균 | 8.4초 | 1.9초 | -6.5초 | -77% | 합성 요청 | 5 | 개발 PC |
| 분류 실행기 | p95(선택 기능) | 0.97ms | 0.08ms | -0.89ms | -92% | 합성 입력 | 2500 | 개발 PC |

이 밖에 Redis가 5초 멈춘 뒤 실시간 저장이 계속 거부되던 문제를 고쳐, 지금은 자동으로 다시 저장된다.

치료 일지는 더 많이 찾는 대신 중요한 오류가 0건에서 3건으로 늘었다. 맞게 찾은 항목은 13개에서 39개가 되었다. 치료사 확인이 꼭 필요하다.

환경은 개발 PC 한 대다(i3-14100F 4코어, 16GB, GPU 없음). 원본 수치와 한계는 [163](163-step20-accuracy-results.md)과 [164](164-step20-performance-results.md)에 있다.

## 3. 68개 항목

### 진행과 데이터

| 번호 | 항목 | 상태 | 내용 |
|---|---|---|---|
| 1 | 최종 완료 상태 | PARTIALLY_VERIFIED | 1장 |
| 2 | 기존 Git, STEP 19 | VERIFIED | `main` `86afc24`에서 `step20`을 갈라 작업했다. `main`에는 합치지 않았다 |
| 3 | 우선순위별 결과 | PARTIALLY_VERIFIED | 4장 |
| 4 | 통합 평가 도구 | VERIFIED | 모든 평가가 같은 형식의 결과 파일을 남긴다([162](162-step20-evaluation-framework.md)) |
| 5 | 데이터셋 목록 | VERIFIED | 해시, 라이선스, 분할을 적고 CI에서 검사한다 |
| 6 | 실제 평가 자료 | PARTIALLY_VERIFIED | 실제 사람 자료는 공개 음성(FLEURS)과 예제 사진 1장이다. 동작과 보행은 없다 |
| 7 | 사용 권한 | VERIFIED | 쓴 자료의 라이선스를 확인했다. 확인하지 못한 공개 자료는 받지 않았다 |
| 8 | 누수 검사 | VERIFIED | 운동 분류 자료에서 겹친 항목 0건 |
| 9 | 기준 성능 | VERIFIED | 바꾸기 전에 모든 기능을 재서 파일로 남겼다 |

### 움직임 분석

| 번호 | 항목 | 상태 | 내용 |
|---|---|---|---|
| 10 | MediaPipe | PARTIALLY_VERIFIED | 어깨 기울기 오차 0.57°, 41ms. 사진 1장과 변형만 썼다 |
| 11 | 자세 정확도 | PARTIALLY_VERIFIED | 잡음 1.5px에서 0.25° 이하. 합성 좌표 |
| 12 | 반복 촬영 안정성 | PARTIALLY_VERIFIED | 합성 반복만. 사람을 여러 번 찍지 못했다 |
| 13 | 관절 움직임 | PARTIALLY_VERIFIED | 각도 오차 평균 1.74°. 합성 |
| 14 | 반복 횟수 | PARTIALLY_VERIFIED | F1 0.997. 합성 120건 |
| 15 | 평활 비교 | VERIFIED | 5종을 비교하고 지금 방법을 유지했다 |
| 16 | 특징 비교 | VERIFIED | 6가지 조합을 3번씩 학습해 좌표+각도+속도를 골랐다 |
| 17 | 모델별 분류 성능 | VERIFIED | LSTM, CNN, DS-CNN, Random Forest 등. Random Forest가 0.949로 더 높다 |
| 18 | 합성과 실제 비교 | BLOCKED | 실제 사람 자료가 없다 |
| 19 | 모르는 동작 | PARTIALLY_VERIFIED | 잘못 답한 비율 46.6% → 33.9%. 아직 높다 |
| 20 | 점수 보정 | VERIFIED | 보정 오차 0.137 → 0.035. 새 모델로 바꾼 효과다. 온도 보정 자체는 0.032 → 0.035로 나아지지 않았다. 합성 |
| 21 | ONNX | VERIFIED | 결과가 같은지 확인했고 실제 서버에서 돌렸다. 기본값은 PyTorch다 |
| 22 | 양자화 | VERIFIED | 모델이 작아 INT8의 이득이 없었다. 쓰지 않는다 |
| 23 | 경량화 | VERIFIED | 비교한 CNN 60,997개 대비 파라미터 11,477개 |
| 24 | 보행 정확도 | PARTIALLY_VERIFIED | 걸음 수 평균 오차 0.38. 합성 40건 |
| 25 | 보행 사건 시각 | FAILED | 50ms 허용에서 F1 0.370. 100ms에서는 0.968 |

### 언어 기능

| 번호 | 항목 | 상태 | 내용 |
|---|---|---|---|
| 26 | 실제 음성 | PARTIALLY_VERIFIED | 실제 사람의 낭독 382문장. 상담 대화는 없다 |
| 27 | CER, WER | VERIFIED | small 7.3%, 19.6% |
| 28 | 중요 표현 | PARTIALLY_VERIFIED | 사라진 부정 0/80문장, 빠진 숫자 15/142. 좌우 표현은 자료에 없어 재지 못했다 |
| 29 | 치료 일지 F1 | VERIFIED | strict 0.868, loose 0.940. 합성 상담 12건 |
| 30 | 치료 일지 Recall | VERIFIED | 0.317 → 0.951. 중요한 오류는 0건 → 3건([163](163-step20-accuracy-results.md) 6장) |
| 31 | LLM 속도 | VERIFIED | 초당 6.9토큰, 처음 읽기 14.3초 |
| 32 | LLM 메모리 | VERIFIED | 5.3~5.7GiB |
| 33 | 문서 검색 | VERIFIED | Recall@1 0.963, Recall@3 1.0. 합성 질문 54개 |
| 34 | 문서 답변 | PARTIALLY_VERIFIED | 실제 LLM 시험 5개와 브라우저 시험 7개가 통과했다. 문맥 길이를 8192로 바꾼 뒤 답변 점수를 전체 질문으로 다시 재지는 않았다 |
| 35 | 의도 분류 | VERIFIED | 정확도 0.964 |
| 36 | 도구 선택 | VERIFIED | F1 0.959, 금지된 도구 호출 0건 |
| 37 | 작업 성공률 | VERIFIED | 고정 절차 0.952, 여러 에이전트 0.905, 단일 LLM 0.429. 합성 요청 21개 |
| 38 | 복구 시험 | VERIFIED | 실제 프로세스를 죽이고 이어서 실행. PostgreSQL 저장 시험 9개 통과 |

### 실행과 부하

| 번호 | 항목 | 상태 | 내용 |
|---|---|---|---|
| 39 | 첫 실행 | VERIFIED | AI 서버 5.7초, ONNX를 쓰면 3.9초 |
| 40 | 모델 메모리 관리 | VERIFIED | 쉬는 모델을 내리고 상한을 지킨다. 4.9GiB → 1.3GiB |
| 41 | 동시 AI 작업 | VERIFIED | 5가지 조합. 실패 없이 1.25~1.6배 느려진다 |
| 42 | 실시간 부하 | VERIFIED | 서버 2대, 100개 연결, 오류 0, p95 18.6ms |
| 43 | 오래 실행 | PARTIALLY_VERIFIED | 30분, 89,995건, 오류 0. 60분은 하지 않았다 |
| 44 | REST 부하 | VERIFIED | 7개 API, 동시 요청 1~50, 실패 0 |
| 45 | PostgreSQL | VERIFIED | 로그인 확인 SQL 6번 → 1번 |
| 46 | pgvector | PARTIALLY_VERIFIED | 50,000개까지 비교하고 정확한 검색을 유지했다. 100,000개는 하지 않았다 |
| 47 | Redis | PARTIALLY_VERIFIED | 중단 뒤 복구를 고쳤다. 캐시는 새로 넣지 않았다 |
| 48 | PDF | VERIFIED | 브라우저 재사용 1,501ms → 457ms(STEP 19에서 적용한 것을 확인) |

### 운영

| 번호 | 항목 | 상태 | 내용 |
|---|---|---|---|
| 49 | MLflow | VERIFIED | 실험 11개에 실행 199건을 기록하고 화면으로 확인했다([165](165-step20-mlops.md)) |
| 50 | 모델 목록 | VERIFIED | STEP 11의 목록에 현재 모델, 이전 모델, 이력을 더했다 |
| 51 | 승격 기준 | PARTIALLY_VERIFIED | 8개 통과. 첫 후보에는 사전 기준이 아니었다([165](165-step20-mlops.md)) |
| 52 | 되돌리기 | VERIFIED | 실제 목록에서 되돌렸다가 다시 올렸다 |
| 53 | Prometheus | VERIFIED | API 2대와 AI 서버에서 수집. Worker 지표는 이번에 수집하지 않았다 |
| 54 | Grafana | VERIFIED | 로그인해 실제 지표를 확인했다 |
| 55 | CI 품질 기준 | VERIFIED | 평가 점검과 결과 요약의 일치를 검사한다 |
| 56 | 실제 모델 시험 | VERIFIED | MediaPipe, PyTorch, ONNX, Whisper, 벡터·재순위 모델, Ollama |
| 57 | 실제 인프라 시험 | VERIFIED | PostgreSQL, Redis, 저장소, Worker, 브라우저 |
| 58 | 전체 회귀 | VERIFIED | 5장 |
| 59 | E2E | PARTIALLY_VERIFIED | 아래 5장의 표. 카메라 시험은 사람 영상이 아니라 정지 사진을 썼다 |
| 60 | 전후 비교 | VERIFIED | 2장 |
| 61 | 실패한 실험 | VERIFIED | 6장 |
| 62 | 만든 파일 | VERIFIED | 7장 |
| 63 | GitHub Actions | NOT_RUN | 첫 실행 결과를 기다리는 중 |
| 64 | 알려진 한계 | VERIFIED | 8장 |
| 65 | 실행 방법 | VERIFIED | 9장 |
| 66 | STEP 21 준비 | VERIFIED | [점검표](166-step20-step21-security-readiness.md) |
| 67 | 포트폴리오 | VERIFIED | 10장 |
| 68 | 최종 완료 상태 | PARTIALLY_VERIFIED | 1장과 같다 |

## 4. 우선순위별 결과

- **P0:** 모두 실행했다. 실제 사람의 동작·보행 자료만 구하지 못했다.
- **P1:** 모두 실행했다.
- **P2:** 추가 양자화와 30분 실행만 했다. GPU, 큰 실제 자료, 전문가 평가는 하지 못했다.

## 5. 회귀 시험

| 시험 | 결과 |
|---|---|
| AI 서버 단위·모델 | 877 통과, 1 건너뜀 |
| AI 서버 통합(실제 모델) | 78 통과, 저장 시험 9 통과 |
| 백엔드 단위 | 338 통과, 10 건너뜀 |
| 백엔드 통합(실제 DB) | DB 48, 인증 99, 재활 76, 파이프라인 44, 자세 108, 상담 24, 지식 56, Copilot 55, 실시간 31(6 건너뜀), 통계 33, 리포트 54 통과 |
| 공용 형식, 프론트엔드 | 355, 204 통과 |
| 브라우저 E2E | 77개 시험이 모두 통과. 영역별로 나눠 실행했다 |
| 그중 실제 LLM을 쓴 시험 | 치료 일지·상담 3, 문서 질문 7, 코파일럿 11 통과. Qwen3 4B, Whisper small |

브라우저 시험의 범위는 다음과 같다.

| 흐름 | 실제로 쓴 것 | 확인하지 못한 것 |
|---|---|---|
| A 자세, B 운동 분류, C 보행 | 실제 MediaPipe, PyTorch, Worker, DB | 카메라 입력이 정지 사진이다. 촬영 품질 검사와 화면 흐름만 확인했고, **실제 운동과 보행 인식은 검증하지 않았다** |
| D 상담 → 치료 일지 | 실제 Whisper와 Ollama, 치료사 확정 | 음성은 컴퓨터가 만든 상담이다 |
| E 문서 질문 | 실제 벡터·재순위 모델, pgvector, Ollama | 공개 문서와 합성 질문만 썼다 |
| F 코파일럿 | 실제 LangGraph와 Ollama, 검토 뒤 재개 | 합성 환자 기록만 썼다 |
| G 통계 → 리포트 → PDF | 실제 DB, 브라우저 PDF 생성 | 리포트 시험은 Mock LLM을 썼다 |

CI의 브라우저 시험은 Mock LLM을 쓴다. 실제 LLM 시험은 이 PC에서 실행했다.

리포트 시험은 처음에 1개가 실패했다. 같은 시험 DB에 남아 있던 다른 작업까지 세는 시험이어서, 비운 DB에서 다시 돌려 54개가 통과했다.

## 6. 실패했거나 쓰지 않기로 한 것

| 시도 | 결과 | 결정 |
|---|---|---|
| INT8 양자화 | 더 빨라지지 않음 | 쓰지 않음 |
| HNSW 색인 | 한 기관만 볼 때 느리고 30% 놓침 | 쓰지 않음 |
| 보행 시각 고정 보정 | 합성에서는 25ms F1 0.860 | 실제 보행 근거가 없어 넣지 않음 |
| Whisper 설정 변경 | DEV에서 뚜렷한 이득 없음 | 그대로 둠 |
| 일시정지 뒤 낱말 손실 | 재현되지 않음 | 고쳤다고 적지 않음 |
| 일지 지시문만 고치기(B), 화자별로 나누기(D) | 이전 방식보다 나아지지 않음 | 쓰지 않음 |

재현한 실패와 고친 내용은 [실패 목록](../apps/ai-server/evaluation/failures/failures.json)에 있다.

## 7. 만든 파일

| 위치 | 내용 |
|---|---|
| `apps/ai-server/evaluation/` | 평가 도구, 데이터셋 목록, 결과 파일, 실패 목록 |
| `apps/ai-server/models/exercise_classification/exercise-classifier-syn-v0.2.0/` | 새 분류 모델(PyTorch, ONNX) |
| `apps/ai-server/app/services/model_resources.py` | 모델 메모리 관리 |
| `apps/ai-server/app/llm/plan_rules.py` | 치료 일지의 지시·일정 보완 규칙 |
| `apps/backend/test/bench/` | 실시간, REST, PDF 부하 도구 |
| `infra/grafana/` | 대시보드 |
| `docs/162`~`167`, `docs/assets/step20/` | 문서, 그래프, 화면 |

데이터베이스 변경은 없다.

## 8. 알려진 한계

- 합성 자료의 점수는 실제 환자에서의 정확도가 아니다. 분류 모델은 실험 단계다.
- 모르는 동작의 3분의 1을 아는 운동으로 답한다. 치료사 확인이 반드시 필요하다.
- 시험 자료가 작다. 코파일럿은 21개, 문서 검색은 54개 질문이다.
- 시험 문장과 규칙을 같은 사람이 쓴 자료가 있다.
- 서버와 부하 생성기가 한 PC에서 돌았다.

## 9. 직접 실행하는 방법

```bash
cd apps/ai-server
python -m evaluation.smoke                       # 평가 점검
python -m evaluation.posture.run                 # 기능별 평가. 나머지는 문서 162
python -m evaluation.performance.concurrent rag llm

cd ../.. && docker compose --profile observability up -d   # 모니터링. 문서 165
```

관리자 계정으로 로그인해 **모델 버전 관리**를 열면 평가 결과 표가 보인다.

![관리자 평가 화면](assets/step20/screenshots/step20-01-admin-evaluation.png)

## 10. 포트폴리오에서 보여 줄 점

1. 같은 형식과 같은 자료로 전후를 비교하는 평가 도구를 직접 만들었다.
2. 성능을 재다가 실제 결함을 찾아 고쳤다. Redis 중단 뒤 저장이 막히는 문제, 메모리 상한 초과, "하지 마세요"를 놓치는 검사가 예다.
3. 빠르다고 다 쓰지 않았다. 보안 조건 때문에 HNSW를, 근거가 없어 보행 보정을 쓰지 않았다.
4. 단순한 모델이 더 높게 나온 결과도 그대로 공개했다.
5. 모델 교체와 되돌리기를 기준과 기록으로 관리한다.
