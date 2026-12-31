# 141. STEP 17 Multi-Agent 구조

![전체 구조](assets/step17/diagrams/01-architecture.png)

## 1. 구성 요소

| 구성 요소 | 맡은 일 |
|---|---|
| 웹(`/therapist/copilot`) | 대화, 실행 단계, 근거, 초안 검토 화면 |
| NestJS API | 권한 확인, 실행 기록, 검토 결정, Clinical Tool Gateway |
| BullMQ Worker | 전용 Queue에서 작업을 꺼내 AI 서버를 부른다 |
| FastAPI AI 서버 | LangGraph 실행, 문장 정리와 근거 확인 |
| PostgreSQL `public` | 환자 기록, 실행, 근거, 초안, 검토 결정 |
| PostgreSQL `agent_checkpoint` | Graph 진행 상태(참조만) |
| Ollama | 로컬 LLM |

AI 서버는 환자 기록 DB에 접속하지 않는다. 모든 조회는 NestJS Gateway를 거치고, Gateway가 호출마다 권한을 다시 확인한다.

## 2. Supervisor와 전문 Agent

![Supervisor 분기](assets/step17/diagrams/03-supervisor-routing.png)

| Agent | 방식 | 맡은 일 |
|---|---|---|
| Supervisor | 규칙, 애매하면 LLM | 의도, 기간, 조회 도구를 정한다 |
| 환자 기록 | 규칙 | 계획, 운동 수행, 기록 건수와 누락 |
| 측정 분석 | 규칙 | 자세, 운동 동작, 보행 결과와 비교 |
| 상담 | 규칙 | 확정한 전사본, 승인한 치료 일지 |
| 지식 검색 | 규칙 | STEP 16 검색 |
| 보고서 정리 | LLM | 상담과 일지 원문을 짧은 문장으로 정리 |
| 근거 확인 | 규칙 | 문장마다 근거, 숫자, 화자를 대조 |

이 문서에서 "Agent"는 맡은 도구와 실패 처리가 분리된 실행 단위를 뜻한다. **전문 Agent 4개는 LLM을 쓰지 않는다.** LLM이 있는 Node는 `supervisor_plan`, `synthesize_response`, `repair_response` 세 개뿐이다.

## 3. 기존 AI 기능과의 연결

| 기능 | 연결 방법 |
|---|---|
| 자세(STEP 09~10), 운동(11), 보행(12) | 치료사가 검토를 마친 분석 결과를 DB에서 읽는다. 다시 분석하지 않는다 |
| 실시간 분석(13) | 저장된 결과만 읽는다. 실시간 연결은 쓰지 않는다 |
| 상담 전사(14) | 치료사가 확정한 전사본만 읽는다 |
| 치료 일지(15) | 승인된 일지만 읽는다. LLM Provider와 동시 실행 제한을 함께 쓴다 |
| 지식 검색(16) | 같은 검색 서비스와 권한 SQL을 쓴다 |
| 운동 분류(PyTorch) | 실험용 결과라서 치료사가 켰을 때만 참고 구역에 따로 보여 준다 |

## 4. 요청 하나가 지나가는 길

![도구 호출 순서](assets/step17/diagrams/04-tool-calling-sequence.png)

1. 치료사가 요청하면 API가 실행 기록을 만들고 202로 답한다.
2. Worker가 작업을 꺼내 이 시도에만 쓰는 권한 Token을 만들고 AI 서버를 부른다. DB에는 Token의 해시만 남긴다.
3. Graph가 계획을 세우고 전문 Agent를 최대 3개까지 동시에 실행한다.
4. 근거를 합치고, 필요하면 LLM이 문장을 정리하고, 문장마다 근거를 확인한다.
5. 초안을 저장한다. 승인이 필요한 업무는 여기서 멈추고 Worker를 놓아준다.
6. 치료사가 승인하면 새 작업이 멈춘 곳에서 이어서 끝낸다.

## 5. 자주 나오는 질문

**왜 NestJS 안에서 LangGraph를 돌리지 않는가.** 모델 실행, 문장 검증 코드가 이미 Python 서버에 있다. 권한과 기록은 NestJS가 계속 맡아 경계를 나눴다.

**왜 AI 서버에 DB 읽기 권한을 주지 않는가.** 담당 관계와 동의 규칙을 두 곳에 두면 어긋난다. 규칙은 NestJS 한 곳에만 있다.
