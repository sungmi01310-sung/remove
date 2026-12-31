# 127. STEP 16 RAG 구조

![RAG 구조](assets/step16/diagrams/01-architecture.png)

## 1. 역할 분담

| 구성 요소 | 하는 일 | 하지 않는 일 |
|---|---|---|
| Next.js | 검색, 답변, 인용, 문서 관리, 운영 화면 | 권한 판단, 결과 거르기 |
| NestJS API | 인증, 권한, 모든 SQL, 작업 등록, 인용 조회 | 임베딩, 생성 |
| NestJS Worker | 문서 처리, 재색인, 답변 작업 실행 | |
| FastAPI | 본문 추출, 조각 나누기, 임베딩, 순위 결합, 재정렬, 답변 생성, 근거 검증 | DB 접근, 권한 판단 |
| PostgreSQL + pgvector | 문서, 조각, 벡터, 질문, 인용, 공개 이력 | |
| RustFS | 원본 파일 | |
| Ollama | `qwen3:4b-instruct` 추론 | |

FastAPI는 DB에 접속하지 않는다. NestJS가 권한을 확인한 조각만 요청에 담아 보내므로, AI 서버에 결함이 있어도 다른 기관 문서를 읽을 경로가 없다.

## 2. 문서 처리

![문서 처리](assets/step16/diagrams/02-ingestion.png)

1. 브라우저가 업로드 주소를 받아 저장소에 직접 올리고, 서버가 크기, SHA-256, 파일 형식을 확인한다.
2. 문서를 등록하면 버전이 `UPLOADED`로 만들어진다. 처리를 시작하면 Outbox와 BullMQ를 거쳐 Worker가 작업을 맡는다.
3. Worker가 FastAPI에 본문 추출을 요청한다. 추출은 시간과 메모리를 제한한 별도 프로세스에서 실행한다.
4. 조각을 저장하고 16개씩 임베딩한다. 중간에 멈추면 저장된 벡터를 건너뛰고 이어서 한다.
5. 조각 수와 벡터 수가 같으면 `READY_FOR_REVIEW`가 된다. 사람이 본문을 확인하고 공개해야 검색된다.

상태: `UPLOADED → VALIDATING → PARSING → CHUNKING → EMBEDDING → INDEXING → READY_FOR_REVIEW → PUBLISHED → SUPERSEDED / REVOKED → DELETING → DELETED`. 실패하면 `FAILED`가 되고 다시 시도할 수 있다.

## 3. 질문 처리

1. 질문 길이, 식별정보, 요청 수를 확인한다.
2. 질문을 임베딩하고, 권한 조건이 들어 있는 SQL로 벡터 상위 20개와 단어 상위 20개를 찾는다.
3. 본문을 읽을 때 같은 권한 조건을 다시 적용한다.
4. FastAPI가 두 순위를 합치고(RRF) 상위 20개를 Cross-Encoder로 재정렬해 5개를 고른다.
5. 가장 높은 재정렬 점수가 하한보다 낮으면 LLM을 부르지 않고 근거 부족으로 끝낸다.
6. LLM 출력의 각 문장을 원문과 대조하고, 통과한 문장만 남긴다.
7. NestJS가 근거 문서의 공개 상태와 질문한 사람의 권한을 다시 확인한 뒤 저장한다. 그 사이 철회됐다면 결과를 버린다.

화면은 검색 API를 먼저 불러 결과를 보여 주고, 답변 작업은 따로 등록해 상태를 확인한다. LLM이 꺼져 있어도 검색은 동작한다. 검증 전 글자는 화면에 보내지 않는다.

## 4. 권한을 확인하는 지점

등록, 작업 시작, 작업 실행 중 저장, 공개, 후보 검색 SQL, 본문 조회 SQL, 답변 저장 직전, 답변·인용 조회 때마다 확인한다. 작업이 도는 동안 권한이 회수되면 결과를 저장하지 않는다.

## 5. 기존 구조에서 다시 쓴 것

- STEP 07의 Outbox, 작업 임대, 중복 실행 방지(fencing), 취소, 재시도를 그대로 쓴다. 지식 작업만 별도 큐로 나눴다.
- STEP 15의 LLM Provider와 세마포어를 함께 쓴다. 일지 생성과 답변 생성이 동시에 모델을 부르지 않는다.
- STEP 07의 파일 업로드와 정리 배치를 쓴다. 지식 문서는 일반 다운로드 API로 받을 수 없다.

## 6. LangChain을 쓴 범위

`Retriever`, `ChatPromptTemplate`, `PydanticOutputParser`, `Runnable`로 단계를 잇는다. LLM 호출은 기존 Provider가 맡는다. Agent, Tool, 메모리, LangSmith 추적은 쓰지 않으며 추적 환경 변수는 코드에서 끈다.

## 7. STEP 17 준비

`packages/shared-types/src/knowledge.ts`에 `search_knowledge`와 `get_knowledge_citation`의 입력·출력 타입만 정의했다. 입력에 기관 ID가 없고, 권한은 서버의 로그인 정보로 정한다. Agent는 만들지 않았다.
