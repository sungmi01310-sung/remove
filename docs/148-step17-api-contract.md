# 148. STEP 17 API와 계약

공용 타입은 [agent.ts](../packages/shared-types/src/agent.ts), 두 언어가 함께 읽는 예시는 [contracts](../packages/shared-types/contracts)에 있다.

## 1. 치료사 API

모두 `/api/v1/agent` 아래에 있고 `THERAPIST`만 쓸 수 있다.

| 메서드 | 경로 | 내용 |
|---|---|---|
| GET | `/access` | 기능이 켜져 있는지 |
| POST | `/threads` | 대화 시작. `patientId`가 없으면 문서 검색만 가능 |
| GET | `/threads`, `/threads/:id` | 내 대화 목록, 대화와 실행 |
| DELETE | `/threads/:id` | 실행을 취소하고 대화를 지운다 |
| POST | `/runs` | 요청. **202**로 답하고 뒤에서 처리한다. `Idempotency-Key` 지원 |
| GET | `/runs/:id`, `/runs/:id/status` | 실행 상세, 상태 |
| GET | `/runs/:id/trace` | 실행 단계와 시간 |
| GET | `/runs/:id/result` | 확정된 결과와 근거 |
| POST | `/runs/:id/cancel` | 취소. 여러 번 눌러도 같다 |
| GET | `/runs/:id/review` | 검토할 초안과 승인 가능 여부 |
| POST | `/runs/:id/review/approve` | 승인 |
| POST | `/runs/:id/review/request-changes` | 수정 요청(의견 필수) |
| POST | `/runs/:id/review/reject` | 반려 |

세 검토 요청에는 화면에서 본 `draftVersion`, `draftContentHash`, `evidenceSnapshotHash`가 있어야 한다.

## 2. 관리자 API

`GET /api/v1/admin/agent/metrics`, `/jobs`, `/health`. 건수, 시간, 오류 코드만 준다.

## 3. 실행 상태

```
QUEUED → PLANNING → EXECUTING → AGGREGATING → GENERATING → VALIDATING
   → COMPLETED | PARTIAL
   → WAITING_FOR_REVIEW → APPROVED → COMPLETED | PARTIAL
                        → QUEUED (수정 요청)
                        → REJECTED | EXPIRED
어느 단계에서든 → FAILED | CANCELLED
```

`COMPLETED`, `PARTIAL`, `REJECTED`, `FAILED`, `CANCELLED`, `EXPIRED`는 되돌릴 수 없다(DB 트리거).

결과 내용은 `outcome`으로 따로 나타낸다: `ANSWERED`, `PARTIAL`, `INSUFFICIENT_EVIDENCE`, `NEEDS_CLARIFICATION`, `UNSUPPORTED`.

## 4. 진행 상황

화면은 실행 중일 때 2초마다 상태와 추적을 조회한다. 추적에는 Node, 도구, LLM 구간의 이름, 시작·종료 시각, 결과 수, 오류 코드가 있다. 모델이 쓴 문장과 내부 추론은 없다.

SSE나 WebSocket을 쓰지 않은 이유: 실행이 수 초에서 수 분이라 2초 조회로 충분하고, 연결이 끊겨도 따로 복구할 것이 없다. 검증 전 문장은 어떤 방식으로도 보내지 않는다.

## 5. Tool Gateway(내부)

`/api/v1/internal/agent/runs/:runId` 아래에 있고 AI 서버만 쓴다. 헤더는 `Authorization: Bearer <서비스 Token>`, `x-agent-capability`, `x-agent-attempt`.

| 경로 | 내용 |
|---|---|
| GET `/context` | 요청 문장, 허용된 Agent, 오늘 날짜 |
| POST `/events` | 상태, 계획, 추적 구간 기록 |
| POST `/tools/:name` | 도구 실행 |
| POST `/evidence/resolve` | 근거를 지금 권한으로 다시 읽기 |
| PUT·GET `/artifacts/:key` | 검증 전 중간 산출물 |
| POST `/drafts` | 초안 저장 |

## 6. AI 서버(내부)

`POST /internal/v1/agent/execute`(실행과 재개), `POST /internal/v1/agent/threads/delete`, `GET /internal/v1/agent/status`. 응답 항목이 계약과 다르면 Worker가 저장하지 않는다.

## 7. 작업

작업 종류는 `AGENT_WORKFLOW_RUN`, `AGENT_WORKFLOW_RESUME`이고 전용 Queue를 쓴다. 일시 오류만 다시 시도한다.

## 8. 오류 코드

| 코드 | 뜻 |
|---|---|
| `AGENT_REQUEST_REJECTED`(422) | 요청에 개인 식별정보가 있다 |
| `AGENT_RATE_LIMITED`, `AGENT_BUSY`(429) | 요청이 많다, 진행 중인 실행이 많다 |
| `AGENT_RUN_IN_PROGRESS`(409) | 이 대화에 열린 실행이 있다 |
| `AGENT_THREAD_CLOSED`(409) | 끝났거나 만료된 대화 |
| `AGENT_INVALID_STATE`(409) | 지금 상태에서 할 수 없는 동작 |
| `AGENT_REVIEW_CONFLICT`(409) | 본 초안이 최신이 아니다 |
| `AGENT_EVIDENCE_STALE`(409) | 근거 기록이 바뀌었다 |
| `AGENT_CONSENT_REVOKED`, `AGENT_CONTEXT_INVALID` | 동의나 권한이 바뀌어 멈췄다 |
| `AGENT_TOOL_ACCESS_DENIED`, `AGENT_TOOL_NOT_FOUND`, `AGENT_TOOL_ARGUMENT_INVALID` | 허용되지 않은 조회 |
| `AGENT_PLAN_INVALID`, `AGENT_BUDGET_EXCEEDED`, `AGENT_VALIDATION_FAILED` | 계획, 한도, 검증 실패 |
| `AGENT_MODEL_UNAVAILABLE`, `AGENT_TOOL_FAILED`, `AGENT_CHECKPOINT_FAILED` | 모델, 조회, 상태 저장 실패 |
| `AGENT_CHECKPOINT_INCOMPATIBLE`, `AGENT_THREAD_BUSY`, `AGENT_REVIEW_EXPIRED`, `AGENT_INTERRUPTED` | 버전 차이, 대화 사용 중, 기한 지남, 처리 중단 |

화면에는 코드 대신 정해 둔 한국어 문장을 보여 준다.
