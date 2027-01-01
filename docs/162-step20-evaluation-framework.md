# STEP 20 — 평가 도구와 평가 데이터

이 문서는 AI 성능을 다시 재려는 개발자를 위한 것이다. 결과 수치는 [163](163-step20-accuracy-results.md)과 [164](164-step20-performance-results.md)에 있다.

## 1. 구조

평가 코드는 `apps/ai-server/evaluation/`에 있다. 모든 평가는 같은 형식의 결과 파일 하나를 `evaluation/results/<엔진>/`에 남긴다.

```mermaid
flowchart LR
  D[Dataset Registry<br/>체크섬·라이선스·분할] --> R[엔진별 평가]
  R --> F[결과 JSON·CSV<br/>runId, 모델 해시, 환경]
  F --> S[평가 요약<br/>관리자 화면]
  F --> P[그래프]
  F --> M[MLflow]
  F --> G[모델 승격 기준]
  F --> C[CI 점검]
```

| 폴더 | 하는 일 |
|---|---|
| `common/` | 결과 형식, 통계(중앙값·p95·부트스트랩 신뢰구간), 환경 기록, 누수 검사 |
| `datasets/` | 데이터셋 목록 `registry.json`과 검사 |
| `pose/` `posture/` `motion/` `gait/` | 좌표, 자세 각도, 반복 횟수, 보행 사건 |
| `classification/` | 운동 분류 모델 비교, Unknown 판정, ONNX 변환 |
| `speech/` `soap/` `llm/` | 음성 인식, 치료 일지, 로컬 LLM 비용 |
| `rag/` `agents/` | 문서 검색, 코파일럿 |
| `mlops/` | 승격 기준, 되돌리기, MLflow 기록 |
| `annotation/` `volunteer/` | 정답 입력 도구, 참여자 동의와 삭제 |
| `failures/` | 재현한 실패 목록 |

서버 부하 측정은 `apps/backend/test/bench/`에 있고 같은 형식으로 저장한다.

## 2. 결과 파일 규칙

- 데이터셋 해시와 분할, 모델 버전과 해시, 설정, seed, Git 커밋, CPU와 메모리, 패키지 버전을 함께 적는다.
- 실행하지 않은 평가는 `NOT_RUN`과 이유만 적는다. 수치를 함께 넣으면 저장이 거부된다.
- 이미 있는 결과 파일은 덮어쓰지 않는다.
- 데이터나 환경이 다른 두 결과를 비교하면 어긋난 조건을 함께 알려 준다.
- 분위수는 표본이 모자라면 비워 둔다.

## 3. 데이터셋

| 이름 | 종류 | 크기 | 쓰는 곳 |
|---|---|---|---|
| fleurs-ko | 공개 데이터, 실제 사람 음성(CC BY 4.0) | 608문장 | 음성 인식 |
| synthetic-motion v0.1.0, v0.2.0 | 합성 좌표 | 440, 1,540건 | 운동 분류 |
| therapy-note-ko v1~v4 | 직접 쓴 가상 상담 | 44건 | 치료 일지 |
| knowledge-qa-ko v1, v2 | 직접 쓴 질문 | 124건 | 문서 검색 |
| agent-tasks-ko | 직접 쓴 요청 | 86건 | 코파일럿 |
| pose-static-images | MediaPipe 공식 예제 사진 | 1장과 변형 | 자세 좌표 |
| remove-stt-ko-tts | 합성 음성 | 39건 | 음성 회귀 확인 |
| 생성기 4종 | 실행할 때 만드는 합성 자료 | seed로 고정 | 보행, 반복, 자세, 부하 |

**실제 사람의 자료는 FLEURS 음성과 공식 예제 사진 1장뿐이다.** 동작과 보행에는 실제 사람 자료가 없다.

### 쓰지 않은 공개 데이터

| 데이터 | 이유 |
|---|---|
| REHAB24-6 | CC BY-NC 4.0(비상업). 내려받기 전에 사용자의 결정이 필요하다 |
| Zeroth-Korean | 9.6GiB로 커서 받지 않았다 |
| Fukuchi 2018 보행 | 배포 정보에 라이선스가 비어 있다 |
| UI-PRMD, KIMORE, Schreiber | 사용 조건을 확인하지 못했다 |

## 4. 누수 검사

학습·검증·시험 사이에서 참여자 번호, 세션 번호, 파일 해시, 좌표 내용 해시가 겹치는지 검사한다. 운동 분류 자료에서 실행한 결과 겹친 항목은 없었다. 치료 일지는 프롬프트 안의 예문이 평가 문장과 겹치는지 따로 검사한다.

## 5. 시험 자료 사용 원칙

- 모델, 설정, 기준값은 DEV 또는 Validation에서만 고른다.
- 이전 단계에서 결과를 이미 본 시험 자료는 회귀 확인용으로만 쓰고 이름에 `REGRESSION`을 붙인다.
- 고치고 나서 같은 시험 자료를 다시 독립 평가로 쓰지 않는다.

다음 세 가지는 이 원칙을 완전히 지키지 못했다.

- 승격 기준은 v0.2.0의 시험 결과를 본 뒤에 적었다. 다음 후보부터 사전 기준이 된다.
- 음성의 부정 표현 채점 규칙은 시험 전사를 읽은 뒤에 고쳤다. 전사는 다시 만들지 않고 점수만 다시 냈다.
- 치료 일지 v4 시험 자료와 규칙은 같은 사람이 썼다.

## 6. 실제 자료를 모으는 절차

아직 참여자는 없다. 동의를 받은 성인 자료를 모을 수 있게 도구와 [안내문 초안](../apps/ai-server/evaluation/volunteer/CONSENT.md)만 준비했다.

- 필수 동의가 빠지면 등록되지 않는다. 학습 사용 동의는 평가 사용 동의와 따로 받는다.
- 참여를 그만두면 자료를 지우고 같은 번호로 다시 넣을 수 없게 한다.
- 정답 입력 도구는 모델이 만든 라벨을 정답으로 받지 않으며, 두 사람의 일치도를 계산한다.

사람을 모집하기 전에 IRB 심의가 필요한지와 법률 검토를 먼저 확인해야 한다.

## 7. 실행 방법

`apps/ai-server`에서 가상환경의 Python으로 실행한다.

```bash
python -m evaluation.smoke                                  # 몇 초. CI와 같은 점검
python -m evaluation.posture.run
python -m evaluation.motion.run --split test
python -m evaluation.gait.run
python -m evaluation.classification.export latency
python -m evaluation.speech.run --split dev --model whisper-small   # FLEURS를 먼저 받아야 한다
python -m evaluation.llm.run                                # Ollama 필요
python -m evaluation.summary && python -m evaluation.plots  # 화면 요약과 그래프 다시 만들기
```

시간을 재는 평가는 다른 작업을 멈추고 실행한다.
