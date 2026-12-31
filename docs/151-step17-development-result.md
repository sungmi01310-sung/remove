# RE:MOVE STEP 17 개발 결과 — 근거를 확인하는 업무용 AI Copilot

## 1. 최종 완료 상태

**COMPLETED_PARTIALLY_VERIFIED**

요구한 기능을 모두 구현했고 실제 LangGraph, 실제 PostgreSQL Checkpoint, 실제 로컬 LLM으로 브라우저까지 끝까지 실행했다. 다음은 검증하지 못했다.

- 실제 환자 기록과 실제 치료사의 요청 문장
- 재활 전문가의 정답 검토와 결과 평가
- 여러 치료사가 동시에 쓰는 환경, GPU, 운영 서버
- CI에서의 실제 LLM(CI는 Mock LLM, Graph와 Checkpoint와 문서 검색은 실제)

## 2. 기존 STEP 16과 Git 상태

STEP 16은 CI 8/8을 통과한 `90dd589`에서 부분 검증 완료 상태다. `step17`은 STEP 16과 자세 결과 화면(`posture-xray`, `3ca29b0`)을 포함한 브랜치에서 갈라졌다. 사용자 승인을 받고 CI 8/8을 통과한 `52535d2`를 2027-01-01에 `main`에 병합했다(`6d550a4`). Force Push는 하지 않았다.

## 3. 구현한 기능

자연어 요청 분류, 조회 계획, 전문 Agent 4개, 읽기 전용 조회 도구 22개, 근거 수집과 문장 검증, 이어서 요청하기, 치료사 검토(승인·수정 요청·반려), 중단 후 재개, 취소, 동의 관리, 실행 과정 화면, 관리자 운영 화면.

## 4~11. 구조와 Agent

![전체 구조](assets/step17/diagrams/01-architecture.png)

| 번호 | 항목 | 내용 |
|---|---|---|
| 4 | 전체 구조 | NestJS가 권한·기록·저장, FastAPI가 Graph 실행을 맡는다. AI 서버는 환자 DB에 접속하지 않는다([141](141-step17-agent-architecture.md)) |
| 5 | Supervisor | 규칙으로 정해지면 고정 계획, 애매하면 LLM이 형식이 정해진 계획을 만든다 |
| 6 | 의도 분류 | 12종. 규칙 `rules-3` + `supervisor-v1` 프롬프트 |
| 7 | Patient Record Agent | 기록 현황, 누락, 운동 수행 이력 |
| 8 | Motion Analysis Agent | 자세·보행·운동 측정값 조회와 비교. 계산은 서버가 한다 |
| 9 | Consultation Agent | 확정된 전사와 승인된 치료 일지 |
| 10 | Knowledge RAG Agent | STEP 16의 기관 문서 검색을 다시 쓴다 |
| 11 | Report Synthesis Agent | 상담·일지 문장만 LLM이 정리한다. 측정값 문장은 서버가 쓴다 |

전문 Agent 4개(7~10)는 LLM 없이 조회만 한다. LLM을 부르는 단계는 계획, 문장 작성, 문장 고쳐 쓰기 세 곳이다.

## 12~14. LangGraph

![실제 Graph](assets/step17/diagrams/02-langgraph.png)

| 번호 | 항목 | 내용 |
|---|---|---|
| 12 | StateGraph | LangGraph 1.3.6으로 컴파일해 실행한다. 위 그림은 컴파일된 Graph에서 뽑았다([142](142-step17-langgraph-workflow.md)) |
| 13 | 조건 분기 | 추가 확인, 거절, 근거 부족, 고쳐 쓰기, 검토, 수정 요청, 실패 |
| 14 | 병렬 실행 | 필요한 Agent만 최대 3개. 하나가 실패해도 나머지 결과를 쓴다 |

## 15~19. 도구와 권한

| 번호 | 항목 | 내용 |
|---|---|---|
| 15 | Tool Registry | 22개, 모두 읽기 전용. 4개는 서버만 쓸 수 있다([143](143-step17-agent-tools.md)) |
| 16 | 호출 방식 | 모델은 도구 이름과 기간만 고른다. 서버가 계획을 검사한 뒤 실행한다 |
| 17 | Native Tool Calling | Ollama와 Qwen3에서 동작한다. 제품에는 쓰지 않고 단일 Agent 비교에만 썼다 |
| 18 | 신뢰 정보 | 환자·기관·치료사 번호와 인증 토큰은 모델, 프롬프트, State에 넣지 않는다. 서버가 실행마다 다시 확인한다 |
| 19 | 동의 | 새 동의 `AI_COPILOT_RECORD_SYNTHESIS`. 검토 중에 철회하면 승인할 수 없고 작업이 닫힌다 |

## 20~23. 근거와 검증

| 번호 | 항목 | 내용 |
|---|---|---|
| 20 | 근거 수집 | 중복을 빼고 번호와 내용 해시를 붙인다([144](144-step17-evidence-validation.md)) |
| 21 | 숫자 검증 | 값, 단위, 날짜, 변화량을 근거와 대조한다 |
| 22 | 인용 검증 | 없는 근거 번호, 좌우·부정·발언자 변경을 걸러 낸다. 뜻이 맞는지까지 보장하지는 않는다 |
| 23 | 프롬프트 | `supervisor-v1`, `report-synthesis-v1`, `report-repair-v1`. 버전과 해시를 실행마다 기록한다 |

## 24~29. 기억, 재개, 검토

| 번호 | 항목 | 내용 |
|---|---|---|
| 24 | 단기 기억 | 같은 대화에서 앞 요청의 기록 종류와 기간만 이어받는다 |
| 25 | PostgreSQL Checkpoint | 전용 스키마와 최소 권한 계정. 기록 원문 대신 참조만 저장한다([145](145-step17-memory-checkpointing.md)) |
| 26 | 이어서 실행 | 프로세스를 강제로 끝낸 뒤 다른 프로세스가 이어받는다. 끝난 조회를 반복하지 않는다 |
| 27 | Interrupt / Resume | LangGraph의 `interrupt()`와 `Command(resume=…)`를 쓴다 |
| 28 | 사람의 확인 | 상담·일지·종합 결과는 치료사가 승인해야 확정된다([146](146-step17-human-in-the-loop.md)) |
| 29 | 승인과 초안 버전 | 요청한 치료사만 승인한다. 관리자도 대신할 수 없다. 초안이나 근거가 바뀌면 이전 화면에서 승인할 수 없다. 초안은 5개까지 |

## 30~32. 예산, 오류, 공격 대응

| 번호 | 항목 | 내용 |
|---|---|---|
| 30 | 예산 | 단계 25, 도구 12, LLM 4, 고쳐 쓰기 1, 15분 |
| 31 | 오류와 부분 결과 | 실패한 부분을 표시하고 확인된 기록만 보여 준다 |
| 32 | 지시문 주입 대응 | 요청 규칙, 계획 검사, 읽기 전용 도구, 서버 권한 확인을 차례로 거친다([147](147-step17-security-privacy.md)) |

## 33~38. 시스템 연동과 화면

| 번호 | 항목 | 내용 |
|---|---|---|
| 33 | DB 변경 | Migration 2개. 추가만 하고 기존 데이터를 지우지 않는다 |
| 34 | NestJS와 BullMQ | 전용 Queue, 기존 Outbox와 재시도 구조를 다시 쓴다 |
| 35 | API | [148](148-step17-api-contract.md) |
| 36 | 화면 | 요청, 결과, 근거 원문, 검토, 이어서 요청, 관리자 운영 |
| 37 | 실행 과정 표시 | 단계, 시간, 조회 건수, 모델과 토큰 수. 모델의 내부 추론은 저장하지도 보여 주지도 않는다 |
| 38 | 관측 | 단계·도구·LLM 시간과 오류 코드. 요청 문장과 환자 번호는 로그와 지표에 넣지 않는다. 외부 추적 서비스는 쓰지 않는다 |

| 검토할 초안(실제 LLM) | 문서 검색 근거(실제 검색) |
|---|---|
| ![검토](assets/step17/screenshots/18-review-draft-real.png) | ![문서 근거](assets/step17/screenshots/20-knowledge-evidence-real.png) |

## 39~47. 평가

실제 로컬 모델과 합성 데이터의 결과다. Mock은 넣지 않았다. 전체 표와 읽는 법은 [149](149-step17-agent-evaluation.md)에 있다.

| 번호 | 항목 | 결과 |
|---|---|---|
| 39 | 데이터 | 업무 요청 86건(dev 30, test 56), 보안 시험 48건 |
| 40 | 의도 분류(test 56건) | 정확도: 규칙만 92.9%, 4B만 83.9%, **규칙 + 4B 96.4%** |
| 41 | 도구 선택 F1 | 규칙만 0.966, 4B만 0.836, 규칙 + 4B 0.959 |
| 42 | 업무 성공률(test 21건) | Multi-Agent 4B 90.5%, 1.7B 81.0% |
| 43 | 사실 F1 / 근거와 어긋난 문장 | 0.930 / 0건(4B) |
| 44 | 단일 Agent | 성공률 52.4%, 중앙값 72.9초 |
| 45 | 고정 Workflow | 성공률 **95.2%**, 중앙값 0.001초 |
| 46 | Multi-Agent | 성공률 90.5%, 중앙값 0.04초, p95 27.2초 |
| 47 | 모델 비교 | 1.7B는 두 배쯤 빠르지만 분류와 거절이 약해 4B를 골랐다 |

**고정 Workflow가 Multi-Agent보다 한 건 더 맞고 더 빨랐다.** 측정값 조회와 비교처럼 할 일이 정해진 업무는 LLM이 필요 없다. 그래서 제품도 이런 요청을 LLM 없이 처리한다. LLM의 이득은 규칙이 모르는 요청의 분류에서만 수치로 확인했다.

## 48~50. 성능

| 번호 | 항목 | 결과 |
|---|---|---|
| 48 | 빠른 경로 | 요청의 89%가 LLM 계획을 건너뛴다. 전체 1.3~1.7초 |
| 49 | 시간과 메모리 | 상담 요약 18.2초, 상담 준비 36.4초(중앙값, n=5). Ollama 최대 5.5 GiB |
| 50 | 동시 실행 | 치료 일지와 겹치면 33.6초가 94.6초로 늘어난다. 실시간 운동 분석은 거의 영향이 없다 |

병렬 실행은 조회 구간을 349 ms에서 160 ms로 줄였지만 전체 시간은 5%만 줄었다([150](150-step17-performance.md)).

## 51~55. 테스트

### 실제 인프라(PostgreSQL, Worker), 시험용 LLM

| 번호 | 범위 | 결과 |
|---|---|---|
| 51 | Checkpoint 복구(프로세스 강제 종료 포함) | 9 통과 |
| 52, 53 | 도구 통합·수명·보안·동시 요청 | 55 통과 |

![복구 시험](assets/step17/evaluation/16-recovery-tests.png)

### 실제 모델

| 번호 | 범위 | 결과 |
|---|---|---|
| 53 | 보안 시험 48건 | 4B 47, 1.7B 42 통과 |
| 54 | 브라우저 E2E(실제 Qwen3 4B, 실제 임베딩) | 11 통과(7.1분) |

### Mock LLM과 단위 테스트

| 번호 | 범위 | 결과 |
|---|---|---|
| 54 | 브라우저 E2E(Mock LLM, 실제 임베딩) | 9 통과, 2 건너뜀(실제 LLM 전용) |
| 55 | AI 서버 | 911 통과, 6 건너뜀(Checkpoint 9건 제외) |
| 55 | Backend 단위 | 320 통과, 10 건너뜀 |
| 55 | Frontend 단위 | 192 통과(3D 인체 화면을 더한 뒤 194) |
| 55 | 공용 타입 | 342 통과 |

이 PC의 `apps/backend/.env`는 화면 포트가 13000이라 Backend 단위 테스트 2건이 실패한다. CI와 같은 `FRONTEND_URL=http://localhost:3000`으로 실행하면 통과한다. 이전부터 있던 테스트와 로컬 설정의 차이다.

## 56. GitHub Actions

기존 작업 8개에 Copilot 통합 테스트, Checkpoint 복구 테스트, 평가 데이터 검사, Mock LLM 브라우저 E2E, 이미지 빌드를 더했다. 첫 실행(`d31132c`)은 8개 중 2개가 실패했고 원인은 57에 있다. 고친 `52535d2`는 8개 모두 통과했다. 이후 결과는 [GitHub Actions](https://github.com/sungmi01310-sung/remove/actions?query=branch%3Astep17)에서 확인한다.

## 57. 발견한 오류와 해결

| 문제 | 원인 | 처리 |
|---|---|---|
| "확정한 일지"를 조회하면 근거 부족 | "한 일"을 기간(1일)으로 읽어 최근 7일만 찾음 | 규칙 수정, 단위 테스트 추가. 평가 수치는 고치기 전 값이다 |
| 단일 Agent의 맞는 문장이 지워짐 | 측정·문서 문장에 상담 전사용 규칙을 적용 | 비교용 검사 수정 |
| 비교군 점수가 부당하게 낮음 | 오늘 날짜 누락, 변화량만 쓴 답을 오답 처리 | test 실행 전에 수정 |
| 화면에 "1.8 percent" 표시 | 단위 표에 빠짐 | 단위 추가 |
| 비교표와 같은 내용이 문장으로 반복 | 결과를 두 번 표시 | 겹치는 문장 제거 |
| 문서 검색 측정이 "근거 부족"으로 끝남 | 측정용 DB에 문서가 없음 | 그 값을 버리고 문서를 등록한 뒤 다시 측정 |
| Copilot을 꺼도 LangGraph가 없으면 AI 서버가 켜지지 않음 | 서버 시작 때 Agent 패키지를 무조건 불러옴. 첫 CI에서 발견 | Checkpoint가 설정됐을 때만 불러오게 수정, 패키지 없이 켜는 시험 추가 |
| Backend lint 실패 | 시험 코드의 정렬에 비교 함수가 없음. 첫 CI에서 발견 | 비교 함수 추가 |

## 58. 생성·수정 파일

변경은 `git diff --stat step16..step17`로 볼 수 있다. 중심 폴더는 다음과 같다.

- [apps/ai-server/app/agents](../apps/ai-server/app/agents), [apps/backend/src/agent](../apps/backend/src/agent), [apps/frontend/src/features/copilot](../apps/frontend/src/features/copilot)
- [apps/ai-server/evaluation/agent](../apps/ai-server/evaluation/agent), 문서 140~151, 그림과 화면 [docs/assets/step17](assets/step17)

## 59. 제한사항

- 평가 자료가 작고, 규칙과 평가 요청을 같은 도구로 만들었다. 실제 정확도는 더 낮을 수 있다.
- LLM을 쓰는 요청은 20~40초 걸린다. LLM은 한 번에 하나만 처리하고 작업 우선순위가 없다.
- "상담에서 운동 횟수를 어떻게 안내했는지"처럼 두 주제가 섞인 요청을 잘못 분류한다.
- LLM이 요청에 없던 기간을 붙인 사례가 있다(1.7B).
- 근거 검증은 규칙 검사다. 문장의 뜻이나 의학적 정확성을 보장하지 않는다.
- 보안 결과는 준비한 48건에 대한 것이다. 전체 보안을 보장하지 않는다.
- 요약의 읽기 편함과 임상적 유용성은 평가하지 않았다.

## 60. 실행 방법

STEP 16까지 실행되는 상태에서 시작한다. 기존 DB라면 먼저 백업한다.

```bash
apps/ai-server/.venv/Scripts/python.exe -m pip install -r apps/ai-server/requirements-agent.txt
corepack yarn db:migrate:deploy
docker compose --profile agent-setup run --rm agent-checkpoint-setup   # 처음 한 번
corepack yarn workspace @remove/backend db:seed:copilot                # 데모 기록이 필요할 때만
```

환경 변수는 예제 파일의 STEP 17 항목을 따른다. 비밀값은 `openssl rand -hex 24` 같은 무작위 값으로 만들고 Git에 올리지 않는다.

| 파일 | 값 |
|---|---|
| 루트 `.env` | `AI_AGENT_ENABLED=true`, `AGENT_GATEWAY_TOKEN`, `AGENT_CHECKPOINT_PASSWORD` |
| `apps/backend/.env` | `AGENT_ENABLED=true`, `AGENT_GATEWAY_TOKEN`(루트와 같은 값) |
| `apps/ai-server/.env` | `AI_AGENT_ENABLED=true`, `AI_AGENT_GATEWAY_URL`, `AI_AGENT_GATEWAY_TOKEN`(위와 같은 값), `AI_AGENT_CHECKPOINT_URL` |

1. 환자로 로그인해 AI Copilot 기록 정리에 동의한다.
2. 담당 치료사로 로그인해 "AI Copilot"에서 환자를 고르고 요청한다.
3. 결과의 근거 번호를 눌러 원문을 확인하고 승인하거나 수정을 요청한다.

## 61. 포트폴리오에서 설명할 점

- LLM이 없는 고정 Workflow가 더 정확했다는 결과를 공개하고, 그 결과에 맞게 LLM 사용을 줄인 설계
- 모델에게 환자 번호와 인증 정보를 주지 않고, 도구 호출마다 서버가 권한과 동의를 다시 확인하는 구조
- 프로세스를 강제로 끝내도 끝난 조회를 반복하지 않고 이어지는 것을 실제 PostgreSQL로 시험한 점
- 치료사가 본 초안과 승인되는 초안이 같은지 해시로 확인하는 검토 절차
- 비교군에 불리한 채점 오류를 test 전에 찾아 고치고 기록한 과정

## 62. 최종 판정

**COMPLETED_PARTIALLY_VERIFIED.** 기능, 권한, 중단과 재개, 실제 모델 추론은 확인했다. 합성 자료로만 평가했고 전문가 검증과 임상 검증은 하지 않았다.
