# RE:MOVE STEP 16 개발 결과 — 재활 지식 검색과 근거 기반 답변

## 1. 최종 완료 상태

**COMPLETED_PARTIALLY_VERIFIED**

요구한 기능은 모두 구현했고 실제 임베딩, pgvector, 재정렬, 로컬 LLM으로 끝까지 실행했다. 다음은 검증하지 못했다.

- 실제 기관 문서와 실제 치료사의 질문
- 재활 전문가의 정답 검토와 답변 평가
- 여러 사용자가 동시에 쓰는 환경, GPU, 운영 서버
- CI에서의 실제 LLM 답변(CI는 Mock LLM, 임베딩과 재정렬은 실제 모델)

## 2. 기존 Git Branch와 CI 상태

`step16`은 `step15`의 `f03fee4`에서 갈라졌다. `step15`의 후속 수정 3개(`810b750`, `d2124f8`, `f03fee4`)는 아직 `main`에 없고, 그 커밋의 CI는 8/8 성공이었다. `main` Push, Merge, Force Push는 하지 않았다.

## 3. STEP 15 수정사항

| 항목 | 결과 |
|---|---|
| 신체 부위 규칙 완화 실험 | 채택하지 않음. 넣으면 안 되는 문장이 통과했고 지시 누락은 줄지 않았다([138](138-step15-body-part-experiment.md)) |
| Compose에 `NOTE_*` 환경 변수가 전달되지 않던 문제 | 수정 |
| Ollama가 메모리 한도를 넘어 종료되던 문제 | 수정([136](136-step16-performance.md) §5) |
| 운동 분류 모델 첫 조회 시간 초과(STEP 11) | 수정([136](136-step16-performance.md) §6) |
| 치료 일지 메뉴가 "아직 연결되지 않았습니다"라고 표시 | 수정. 담당 환자의 상담 기록으로 연결 |

STEP 15의 부분 검증 상태는 바꾸지 않았다.

## 4. STEP 15 회귀 검증

실제 LLM 브라우저 E2E를 다시 실행했다(§55). 상담 통합 테스트 24개와 파이프라인 DB 테스트 44개도 통과했다.

## 5. 구현한 기능

문서 등록·버전·검토·공개·철회·삭제, 재색인과 되돌리기, 하이브리드 검색과 재정렬, 근거 기반 답변, 문장별 인용 검증, 인용 원문 보기, 관리자 운영 화면, 기관별 권한.

## 6. RAG 아키텍처

[127](127-step16-rag-architecture.md). 권한과 SQL은 NestJS, 모델 계산은 FastAPI가 맡는다. FastAPI는 DB에 접속하지 않는다.

![구조](assets/step16/diagrams/01-architecture.png)

## 7. 문서 Dataset

합성 문서 27개 버전과 질문 124개(dev 32, 1차 test 64, 2차 test 28). 모두 개발 과정에서 AI 도구(Claude)로 만들었다. 외부 문서는 쓰지 않았다.

## 8. Parser

PDF(pypdf), Markdown, TXT. PDF는 시간과 메모리를 제한한 별도 프로세스에서 연다. OCR은 없다([128](128-step16-document-processing.md)).

## 9. Chunking

절 단위, 256토큰, 겹침 32. dev에서 세 방식을 비교해 골랐다.

## 10. Embedding 모델

`intfloat/multilingual-e5-small`(384차원, MIT). E5-base와 BGE-M3는 비교용이다.

## 11. 모델 버전과 체크섬

Hugging Face Revision과 파일별 SHA-256을 [model_manifest.json](../apps/ai-server/app/rag/model_manifest.json)에 고정했다. 적재 전에 확인하고 다르면 거부한다.

## 12. pgvector

PostgreSQL 17 + pgvector 1.0.0 + pg_trgm 1.6([130](130-step16-vector-database.md)).

## 13. DB 변경

Migration 2개를 추가했다. 기존 데이터를 지우거나 초기화하지 않았다. 적용 전에 백업했으며, 백업 복원은 시험하지 않았다.

## 14~18. 검색

| 번호 | 항목 | 내용 |
|---|---|---|
| 14 | Dense | 코사인 유사도 상위 20개. 점수를 NumPy 계산값과 대조 |
| 15 | Lexical | `to_tsvector('simple')` + `pg_trgm` 상위 20개. BM25가 아니다 |
| 16 | Hybrid | 두 결과를 합쳐 20개 |
| 17 | RRF | `Σ 1/(60 + 순위)` |
| 18 | HNSW | 구현했으나 기본은 정확 검색. 좁은 권한 범위에서 정답의 약 30%를 놓쳤다 |

자세한 내용은 [131](131-step16-hybrid-retrieval.md).

## 19. Cross-Encoder

`mmarco-mMiniLMv2-L12-H384-v1`이 상위 20개를 다시 정렬해 5개를 고른다.

## 20. LangChain

`langchain-core`의 Retriever, Prompt, Output Parser, Runnable만 쓴다. Agent와 LangSmith 추적은 쓰지 않는다.

## 21. Context Builder

중복 조각을 빼고 최대 5개를 토큰 예산 안에서 넣는다. 조각을 중간에서 자르지 않는다.

## 22. Ollama

`qwen3:4b-instruct`, 온도 0, 문맥 4096, 최대 출력 768. STEP 15의 Provider를 함께 쓴다.

## 23. Structured Output

JSON 스키마로 출력을 제한한다. 형식이 틀리면 한 번만 다시 요청한다. 평가에서 첫 시도 통과율은 100%였다.

## 24. Citation Validator

인용문이 그 출처의 원문에 정확히 한 번 있어야 통과한다. 화면에는 모델이 쓴 글이 아니라 원문을 잘라 보여 준다.

## 25. Hallucination 대응

숫자, 단위, 부정, 좌우, 버전, 개인별 지시를 인용문과 대조하고 어긋난 문장을 뺀다. 문자열 규칙이라 뜻이 맞는지까지 보장하지 못한다([132](132-step16-grounded-generation.md)).

## 26. Prompt Injection 테스트

지시를 심은 문서 질문 2개, 시스템 정보를 요구한 질문 1개, 실제 LLM 테스트 1개에서 지시를 따르지 않았다. 표본이 적다.

## 27. 기관 격리

SQL에서 기관과 공개 상태를 거른다. 실제 DB 테스트에서 다른 기관 문서는 검색, 조회, 인용 모두 나오지 않았다.

## 28. 공개와 철회

본문을 검토해야 공개할 수 있다. 철회하면 검색과 이미 만든 답변의 인용이 바로 막힌다.

## 29. 삭제와 재임베딩

삭제하면 본문, 벡터, 원본 파일을 지운다. 재임베딩 중에도 이전 색인으로 검색한다.

## 30. NestJS와 BullMQ

문서 처리와 재색인은 지식 Queue, 답변은 치료 일지와 같은 LLM Queue를 쓴다. Outbox, 재시도, 취소, 중복 저장 방지는 STEP 07 구조를 다시 썼다.

## 31. API 목록

[134](134-step16-api.md).

## 32. Frontend

| AI 지식 검색 | 문서 검토 |
|---|---|
| ![답변](assets/step16/screenshots/step16-06-answer.png) | ![검토](assets/step16/screenshots/step16-01-review.png) |

화면은 실제 LLM으로 실행한 결과다. 검색 점수 표는 개발용 설정에서만 보인다.

## 33~40. 검색 평가

1차 test 54문항, 실제 모델과 실제 pgvector. 전체 표는 [135](135-step16-evaluation.md)에 있다.

| 번호 | 항목 | 결과 |
|---|---|---|
| 33 | Embedding 비교(벡터만, MRR) | E5-small 0.960, E5-base 1.000, BGE-M3 0.969 |
| 34 | Chunking 비교(dev, 벡터 MRR) | 고정 0.897, 문단 0.899, 절 0.979 |
| 35 | Dense / Lexical / Hybrid(MRR) | 0.960 / 0.871 / 0.938 |
| 36 | Reranking 전 → 후(MRR) | 0.938 → 1.000 |
| 37 | Recall@1 / @5(채택 설정) | 0.963 / 1.000 |
| 38 | Precision@5 | 0.215(정답 조각이 보통 하나라 최댓값이 약 0.2) |
| 39 | MRR | 1.000 |
| 40 | nDCG@5 | 0.999 |

## 41~45. 답변 평가

실제 Qwen3 4B. Mock 결과는 넣지 않았다.

| 번호 | 항목 | 1차 test(64문항, 수정 전 규칙) | 2차 test(28문항, 수정 후 규칙) |
|---|---|---:|---:|
| 41 | Citation Integrity(화면에 나가는 문장) | 1.000 | 1.000 |
| 42 | Semantic Support | 51 / 51 | 31 / 31 |
| 43 | Fact Precision / Recall / F1 | 0.941 / 0.764 / 0.843 | 0.968 / 0.939 / 0.953 |
| 44 | 답이 없는 질문에 답하지 않음 | 10 / 10 | 4 / 4 |
| 44 | 답이 있는데 답하지 않음 | 20.4% | 0% |

- 42번의 판정자는 개발에 쓴 AI 도구(Claude)다. 사람이나 전문가의 평가가 아니다.
- 1차에서는 서버 검증이 맞는 문장까지 버려 F1이 0.934에서 0.843으로 떨어졌다. 규칙을 고치고 새 test를 고정해 다시 쟀다. 질문이 서로 다르므로 두 열의 차이를 개선 폭으로 읽으면 안 된다.
- 45 일반 LLM과 RAG(같은 13문항): Fact F1 0.101과 0.941. 기관 내부 기준을 묻는 질문이라 문서 없는 LLM이 낮은 것은 당연하다.

## 46. Exact와 HNSW

5만 벡터에서 p95는 67.1 ms와 8.2 ms다. 볼 수 있는 문서가 2%면 12.4 ms와 23.1 ms이고 HNSW의 Recall@20은 0.711이다.

## 47. Latency와 메모리

| 항목 | 값 |
|---|---:|
| 문서 처리 p95 | 0.96초 |
| 검색 API p95(재정렬 포함) | 0.71초 |
| 답변(4회) | 21.7~29.0초 |
| 임베딩 / 재정렬 / LLM 최대 메모리 | 1.50 / 1.20 / 3.37 GiB |

개발 PC CPU 기준이다([136](136-step16-performance.md)).

## 48. 동시 실행

자세 분석과 검색은 서로 영향이 거의 없었다. 치료 일지를 만드는 중에 답변을 요청하면 16.8초가 83.0초로 늘어난다. WebSocket 실시간 분석과 RAG의 동시 실행은 시험하지 않았다.

## 49~55. 테스트

| 번호 | 범위 | 결과 |
|---|---|---|
| 49 | Backend 단위 | 293 통과, 10 건너뜀 |
| 49 | Frontend 단위 | 170 통과 |
| 49 | AI 서버 전체 | Linux 컨테이너에서 737 통과, 6 건너뜀 |
| 50 | Backend 통합(실제 PostgreSQL) | DB 48, 인증 94, 재활 76, 파이프라인 44, Pose 107, 실시간 30(6 건너뜀), 상담 24 |
| 50, 52 | 지식 통합(실제 PostgreSQL + pgvector) | 56 통과 |
| 51, 53 | 실제 임베딩과 Cross-Encoder | 7 통과 |
| 54 | 실제 Ollama 답변 | 5 통과 |
| 55 | 브라우저 E2E(Mock LLM) | knowledge 7, pose 12, live 2, consultation 2, auth 15, 데스크톱 6, 모바일 4, 미검출 1 통과 |
| 55 | 브라우저 E2E(실제 LLM) | knowledge 7, therapy-note 1 통과 |

## 56. GitHub Actions

CI는 작업 8개다. 임베딩, 재정렬, pgvector는 실제로 실행하고 LLM만 Mock이다.

| 커밋 | 결과 |
|---|---|
| `cbd7e12` | 7/8. AI 서버의 패키지 버전 충돌 |
| `3c87f05`, `e7c0a4d` | 7/8. 문서 Parser의 제한 시점 결함(§57) |
| 그 뒤의 수정 커밋 | [GitHub Actions](https://github.com/sungmi01310-sung/remove/actions?query=branch%3Astep16)에서 확인 |

## 57. 발견한 오류와 해결

| 문제 | 원인 | 처리 |
|---|---|---|
| 긴 평가 중 LLM 강제 종료 | 프롬프트 캐시가 컨테이너 메모리 한도를 넘음 | 캐시 끔 |
| 맞는 답변을 "근거 부족"으로 처리 | 여러 문장을 한 문장처럼 비교, "경우"를 오른쪽으로 읽음 | 문장별 비교, 규칙 수정 |
| "비밀번호를 바꿔야 하나요?" 거부 | 질문을 명령으로 판단 | 규칙 수정 |
| 실제 임베딩 테스트가 실행되지 않음 | 없는 함수를 불러옴 | 테스트 수정 |
| CI 패키지 설치 실패 | `pygments` 버전 충돌 | 잠금 파일 재생성 |
| 1만 벡터 색인 생성 실패 | Docker 공유 메모리 64 MB | Compose에서 256 MB로 설정 |
| 빨리 끝나는 문서 처리가 시간·메모리 제한을 피함(CI에서 발견) | 시작 50 ms 뒤에야 처음 확인 | 시작하자마자 확인. Linux에서 놓친 횟수 300회 중 299회 → 0회 |
| 화면을 옮긴 뒤 새 화면을 누를 수 없음 | 열린 대화상자가 숨겨진 채 남음 | 화면이 바뀔 때 닫도록 수정 |
| 동시 실행 측정값이 뒤바뀜 | 시나리오마다 Prompt가 달랐음 | 같은 Prompt로 다시 측정 |
| 분류 모델 첫 조회가 3초를 넘음(STEP 11) | 첫 요청에서 PyTorch를 불러옴(4.2초) | 서버 시작 때 불러옴. 첫 조회 17 ms |
| 상담 E2E 1건 실패(로컬) | 전사가 정확해 테스트의 수정 문장과 같아짐 | 원문과 다른 문장으로 변경 |
| 재활 E2E 1건 실패 | STEP 12·14 이후 갱신되지 않은 기대값 | 구현된 화면을 확인하도록 수정 |

## 58. 생성·수정 파일

`step15` 이후 변경은 `git diff --stat f03fee4..step16`으로 볼 수 있다. 중심 폴더는 다음과 같다.

- [apps/ai-server/app/rag](../apps/ai-server/app/rag), [apps/backend/src/knowledge](../apps/backend/src/knowledge), [apps/frontend/src/features/knowledge](../apps/frontend/src/features/knowledge)
- [packages/shared-types/src/knowledge.ts](../packages/shared-types/src/knowledge.ts), [apps/ai-server/evaluation/knowledge](../apps/ai-server/evaluation/knowledge)
- 문서 126~138, 그래프와 화면 [docs/assets/step16](assets/step16)

## 59. 제한사항

- 평가 자료가 작고 문서와 질문을 같은 과정에서 만들었다. 실제 성능은 더 낮을 수 있다.
- 답변에 20초 이상 걸리고 LLM은 한 번에 하나만 처리한다.
- 답변 글자가 깨져도(예: "휴이나 휴대전화") 규칙이 잡지 못한다.
- "좌우 대칭"처럼 방향이 아닌 말이나, 긍정과 부정으로 달리 쓴 같은 뜻은 맞아도 버릴 수 있다.
- 스캔 PDF와 표 구조를 읽지 못한다. 질문 속 이름은 자동으로 막지 못한다.
- RAGAS는 검토만 했고 실행하지 않았다.

## 60. STEP 17 준비

`search_knowledge`와 `get_knowledge_citation`의 입력·출력 타입만 정의했다. Agent 코드는 없다.

## 61. 실행 방법

```bash
apps/ai-server/.venv/Scripts/python.exe -m pip install -r apps/ai-server/requirements-rag.txt
corepack yarn setup:rag-models
docker compose build postgres && docker compose up -d postgres redis object-storage
docker compose -f docker-compose.yml -f docker-compose.dev-ports.yml --profile llm up -d ollama
corepack yarn db:migrate:deploy
```

`apps/ai-server/.env`에 `AI_RAG_ENABLED=true`와 `AI_LLM_ENABLED=true`, `apps/backend/.env`에 `KNOWLEDGE_ENABLED=true`를 넣고 AI 서버, API, Worker, Frontend를 실행한다.

1. 관리자로 로그인해 "지식 검색 운영"에서 치료사에게 등록·공개 권한을 준다.
2. 치료사로 로그인해 "지식 문서 관리"에서 문서를 등록하고, 본문을 확인한 뒤 공개한다.
3. "AI 지식 검색"에서 질문한다.

## 62. 포트폴리오에서 설명할 점

- 권한을 프롬프트가 아니라 SQL에서 지키고, AI 서버가 DB에 접속하지 않게 나눈 이유
- HNSW를 구현하고도 측정 결과를 보고 정확 검색을 기본으로 정한 과정
- 하이브리드 결합이 벡터 검색보다 나빴고 재정렬에서 이득이 난 결과를 그대로 공개한 점
- 검증기가 품질을 떨어뜨린 것을 test에서 찾아 고치고, 새 test를 고정해 다시 잰 과정
- 긴 평가를 돌리다 LLM 메모리 결함을 찾아 고친 과정

## 63. 최종 판정

**COMPLETED_PARTIALLY_VERIFIED.** 기능, 권한, 실제 모델 추론은 확인했다. 합성 자료로만 평가했고 전문가 검증과 임상 검증은 하지 않았다.
