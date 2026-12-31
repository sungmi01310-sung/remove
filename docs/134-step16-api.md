# 134. STEP 16 API

공통: 접두어 `/api/v1`, 쿠키 로그인, 변경 요청에는 CSRF 토큰이 필요하다. 응답은 `{ "data": … }`, 오류는 `{ "error": { "code", "message", "details" } }`이다. 타입은 [packages/shared-types/src/knowledge.ts](../packages/shared-types/src/knowledge.ts)에 있고 세 앱이 함께 쓴다.

## 1. 치료사 API

| 메서드 | 경로 | 하는 일 | 필요한 권한 |
|---|---|---|---|
| GET | `/knowledge/access` | 기능 사용 여부와 내 권한 | 치료사 |
| GET | `/knowledge/documents` | 문서 목록 | 치료사(미공개 문서는 담당자만) |
| POST | `/knowledge/documents` | 문서와 첫 버전 등록 | 등록 |
| GET | `/knowledge/documents/:id` | 문서 상세 | 치료사 |
| GET, POST | `/knowledge/documents/:id/versions` | 버전 목록, 새 버전 | 치료사, 등록 |
| POST | `/knowledge/versions/:id/ingest` | 처리 시작(202) | 등록 |
| POST | `/knowledge/versions/:id/retry` | 실패한 처리 다시 시작(202) | 등록 |
| GET | `/knowledge/versions/:id/status` | 처리 상태 | 등록 또는 공개 |
| GET | `/knowledge/versions/:id/chunks` | 추출한 본문 | 등록 또는 공개 |
| POST | `/knowledge/versions/:id/publish` | 공개. `contentReviewed: true` 필수 | 공개 |
| POST | `/knowledge/versions/:id/revoke` | 철회. 사유 필수 | 공개 |
| DELETE | `/knowledge/versions/:id` | 삭제. 사유 필수, 공개 중이면 먼저 철회 | 등록 |
| POST | `/knowledge/search` | 검색(즉시 응답) | 치료사 |
| POST | `/knowledge/questions` | 답변 요청(202) | 치료사 |
| GET | `/knowledge/questions/:id/status`, `/result` | 진행 상태, 답변 | 질문한 본인 |
| GET | `/knowledge/citations/:id` | 인용 원문과 앞뒤 문맥 | 질문한 본인 |

파일은 기존 `/files/upload-intent`(용도 `RAG_DOCUMENT`)와 `/files/:id/complete`로 먼저 올린다.

검색 요청과 응답 예:

```json
{ "query": "카메라와 대상자 사이 거리는?", "category": "CAPTURE", "limit": 5 }
```

```json
{ "data": { "hits": [{ "title": "카메라 촬영 환경 안내", "versionNumber": 1, "pageStart": 1, "content": "…" }], "corpusVersion": "…" } }
```

## 2. 관리자 API

| 메서드 | 경로 | 하는 일 |
|---|---|---|
| GET | `/admin/knowledge/metrics`, `/jobs`, `/models` | 건수, 용량, 작업, 모델 상태 |
| GET, PUT | `/admin/knowledge/permissions`, `/permissions/:membershipId` | 등록·공개 권한 |
| GET, POST | `/admin/knowledge/indexes` | 다른 모델로 색인 만들기 |
| POST | `/admin/knowledge/indexes/:id/activate` | 색인 전환 또는 되돌리기 |

## 3. AI 서버 내부 API

접두어 `/internal/v1/knowledge`. 내부 서비스 토큰이 필요하고 외부에 열지 않는다.

| 메서드 | 경로 | 하는 일 |
|---|---|---|
| GET | `/models` | 모델과 설정 상태 |
| POST | `/documents/process` | 본문 추출과 조각 나누기 |
| POST | `/embeddings` | 문서 또는 질문 임베딩 |
| POST | `/rank` | 순위 결합과 재정렬 |
| POST | `/answers` | 답변 생성과 검증 |

## 4. 오류 코드

| 코드 | HTTP | 뜻 |
|---|---|---|
| `KNOWLEDGE_PERMISSION_REQUIRED` | 403 | 등록 또는 공개 권한이 없다 |
| `KNOWLEDGE_VERSION_NOT_READY` | 409 | 지금 상태에서 할 수 없는 작업이다 |
| `KNOWLEDGE_QUESTION_REJECTED` | 422 | 질문에 식별정보 형식이 있다 |
| `KNOWLEDGE_RATE_LIMITED` | 429 | 개인별 요청 수를 넘었다 |
| `KNOWLEDGE_BUSY` | 429 | 기관의 동시 작업 수를 넘었다 |
| `KNOWLEDGE_SEARCH_UNAVAILABLE` | 503 | 기능이 꺼졌거나 AI 서버를 쓸 수 없다 |

작업 실패 코드(`PDF_ENCRYPTED`, `PARSER_TIMEOUT`, `INFERENCE_TIMEOUT`, `KNOWLEDGE_SOURCES_CHANGED` 등)와 안내 문구는 [knowledge.constants.ts](../apps/backend/src/knowledge/knowledge.constants.ts)에 있다.

다른 기관의 ID와 없는 ID는 모두 404다. 문서가 있는지조차 알려 주지 않는다.

## 5. STEP 17용 도구 계약

`search_knowledge`와 `get_knowledge_citation`의 입력·출력 타입만 정의했다. 입력에 기관 ID가 없다. 실행 코드는 없다.
