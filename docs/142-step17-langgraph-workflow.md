# 142. STEP 17 LangGraph 실행 흐름

LangGraph 1.3.6의 `StateGraph`를 쓴다. 코드는 [graph.py](../apps/ai-server/app/agents/graph.py), Graph 버전은 `1.0.0`이다.

![실제 Graph](assets/step17/diagrams/02-langgraph.png)

위 그림은 컴파일된 Graph에서 뽑았다.

## 1. State

Checkpoint에 남는 값은 참조뿐이다([state.py](../apps/ai-server/app/agents/state.py)).

| 저장하는 것 | 저장하지 않는 것 |
|---|---|
| 실행·대화 ID, 요청 문장의 해시 | 요청 문장, 환자 이름과 ID |
| 의도, 기간, 도구 이름과 인자(검색어 제외) | 검색어 |
| 근거 번호와 내용 해시 | 근거 내용, 측정값, 전사 문장 |
| 초안 ID, 버전, 해시 | 초안 문장 |
| 사용량, 프롬프트 해시, 모델 이름 | 권한 Token, 접속 정보, 모델 원본 출력 |

권한 Token, Gateway, 모델은 LangGraph의 Runtime Context로 넘기므로 Checkpoint에 들어가지 않는다.

병렬 Node가 같은 항목을 갱신해도 결과가 같도록 `task_results`와 `evidence_refs`는 순서와 무관한 Reducer로 합친다. 같은 결과가 두 번 와도 값이 변하지 않는다.

## 2. Node

| Node | 하는 일 |
|---|---|
| `authorize_request` | 실행과 대화가 맞는지, 권한이 살아 있는지 확인 |
| `classify_intent` | 규칙으로 의도와 기간을 읽는다 |
| `supervisor_plan` | 규칙으로 정해졌으면 정해 둔 계획, 아니면 LLM 계획 |
| `validate_plan` | 도구 이름, 인자, 의도별 허용 범위, 개수를 검사 |
| 전문 Agent 4개 | 자기 담당 도구만 실행 |
| `aggregate_evidence` | 근거를 다시 읽어 중복, 기간 밖, 미검토, 품질 부족을 뺀다 |
| `synthesize_response` | 규칙 문장 + LLM 정리 문장 |
| `verify_response` | 문장마다 근거 확인 |
| `repair_response` | 통과하지 못한 문장을 한 번만 고쳐 쓴다 |
| `persist_draft` | 초안 저장 |
| `human_review` | `interrupt()`로 멈추고 치료사 결정을 기다린다 |
| `revise_plan` | 수정 요청을 반영해 조회부터 다시 한다 |
| `clarification` | 범위 밖이거나 애매한 요청을 안내로 끝낸다 |
| `finalize`, `safe_failure` | 정상 종료, 실패 종료 |

## 3. 분기

- **의도 분기**: 계획의 담당만 실행한다. 보행 비교를 부탁하면 상담 Agent는 실행되지 않는다.
- **Fan-out / Fan-in**: 필요한 전문 Agent를 동시에 최대 3개 실행하고, 모두 끝나야 `aggregate_evidence`로 간다.
- **검증 분기**: LLM 문장이 근거 확인에 걸리면 `repair_response`로 한 번 돌아간다.
- **검토 분기**: 승인은 종료, 수정 요청은 `revise_plan`, 반려는 Graph를 다시 부르지 않고 끝낸다.
- **실패 분기**: 어느 Node든 되돌릴 수 없는 오류가 나면 `safe_failure`로 간다.

![병렬 실행 시간](assets/step17/benchmarks/05-parallel-timing.png)

## 4. 의도와 빠른 경로(Fast Path)

의도는 12가지다. 규칙([routing.py](../apps/ai-server/app/agents/routing.py), `rules-2`)이 하나로 정하면 LLM 없이 계획하고, 정하지 못하면 `supervisor-v1` 프롬프트로 LLM에 묻는다. LLM도 정해진 의도, 기간, 도구 이름 안에서만 고를 수 있고 서버가 다시 검사한다. 화면에는 어느 쪽으로 계획했는지 표시한다.

## 5. 실행 한도

| 항목 | 한도 |
|---|---|
| Node 실행 | 25회 |
| 도구 호출 | 12회 |
| LLM 호출 | 4회 |
| 형식 오류 재요청 | 1회 |
| 문장 고쳐 쓰기 | 1회 |
| 동시에 도는 Agent | 3개 |
| 초안 버전 | 5개 |
| 실행 시간 | 900초(AI 서버), 960초(Worker) |

Node, 도구, LLM, 고쳐 쓰기 횟수는 초안 버전마다 다시 센다. 넘으면 `AGENT_BUDGET_EXCEEDED`로 끝내고 자동으로 늘리지 않는다.

## 6. 부분 실패

도구 하나가 실패하면 그 사실을 남기고 나머지로 계속한다. 결과 상태는 `PARTIAL`이고 화면에 실패한 조회가 나온다. 권한 거부, 동의 철회, 취소는 부분 실패로 처리하지 않고 바로 멈춘다.
