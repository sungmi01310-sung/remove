# LLM 아키텍처 (STEP 15)

```mermaid
flowchart LR
  T[치료사 브라우저] -->|POST generate\n확정 전사본 ID| B[NestJS API\n권한·동의·확정본·해시]
  B -->|AIJob + Outbox| Q[(BullMQ\nllm-generation\n동시성 1)]
  Q --> W[Worker\nprecheck: Revision·해시]
  W -->|noteGenerationInput\n번호·화자·문장| F[FastAPI\nTherapyNoteEngine]
  F -->|/api/chat\nformat=JSON Schema\ntemp 0 · seed 42| O[(Ollama 로컬\nqwen3 4B Q4_K_M)]
  O --> F
  F -->|검증·모순·SOAP 조립| W
  W -->|응답 재검증 + 저장 직전 FOR SHARE| D[(PostgreSQL\ntherapy_notes\nevidence · revisions)]
  D --> T
  T -->|편집·확정·반려| B
```

## Prompt 처리 흐름

```mermaid
flowchart TD
  A[확정 전사본 세그먼트] --> H[입력 해시 재계산\n불일치 → 거부]
  H --> S[구분자 무력화 ‹ › · 제어문자 제거]
  S --> I[Injection 의심 탐지 → inputFlags]
  I --> C[Token 예산 · 분할\n자르지 않음, 초과 시 거부]
  C --> P[Prompt tn-extract-v1\nSHA-256 고정]
  P --> L[LLM 사실 후보 JSON]
  L --> V{Pydantic 스키마}
  V -->|실패·잘림| R[재시도 ≤ 2] --> L
  V -->|통과| E[근거 대조 · 좌우·부정·숫자·통증·부위 · 의료판단]
  E -->|REJECT| X[rejectedFacts]
  E -->|ACCEPT/REVIEW| M[모순 탐지]
  M --> Z[SOAP 결정적 조립\nA=치료사 발언만 · 빈 섹션 NOT_DOCUMENTED]
```
