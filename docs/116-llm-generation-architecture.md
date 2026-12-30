# 116. LLM 생성 아키텍처

## 흐름

```
치료사(브라우저)
  └─ POST /consultations/:id/therapy-notes/generate {transcriptId}
       NestJS: 권한(담당 치료사, WRITE_CLINICAL) → 기능 플래그 → 동의 2종
               → 확정 전사본 로드(loadFinalizedNoteInput) → 입력 해시(sha256)
               → AIJob(NOTE_GENERATION, 입력 Revision·해시·모델·Prompt 버전 고정) + Outbox
  Outbox Publisher ──▶ BullMQ `…-llm-generation` Queue (동시성 기본 1)
  Worker(AnalysisProcessor)
       precheck: 기능 플래그 · 전사본 FINALIZED · Revision·해시 동일(아니면 NOTE_INPUT_CHANGED)
       buildRequest: noteGenerationInput(세그먼트 번호·화자·문장·시간만)
       POST FastAPI /internal/v1/analysis/execute (Timeout AI_LLM_TIMEOUT_SECONDS, 기본 1800 s)
  FastAPI TherapyNoteEngine
       입력 검증(모델 고정 일치·Prompt 버전·해시 재계산) → Budget/Chunking
       → Ollama /api/chat (format=JSON Schema, temperature 0, seed 42, think=false)
       → 스키마 검증(실패 시 최대 2회 재시도, 무한 재시도 없음) → 검증기 → 모순 탐지 → SOAP 조립
  Worker: 응답 검증(validateExecuteResponse + validateTherapyNote)
       → 저장 직전 재검증(동의 FOR SHARE · 담당 관계 FOR SHARE · 전사본 FINALIZED·Revision FOR SHARE)
       → therapy_notes(PENDING_REVIEW) + therapy_note_evidence + therapy_note_revisions(v0 AI_GENERATED)
         + analysis_results(engine_kind LLM, 메타데이터만)
치료사: 조회 → 근거 확인 → 편집(Revision) → 확정(APPROVED) 또는 반려(REJECTED)
```

## 왜 두 단계인가

LLM이 SOAP 문장을 직접 쓰게 하면 "그럴듯하지만 원문에 없는 문장"을 코드로 잡기 어렵다. 이 구조에서는 LLM이 **근거 인용이 붙은 짧은 사실 단위**만 내보낸다. 서버는 그 사실을 원문과 기계적으로 대조할 수 있다. 최종 문장은 검증을 통과한 사실의 원문 진술(statement)이다. 배치 규칙은 `app/llm/soap.py`와 Backend `NOTE_SECTION_OF`가 같다.

## 동시성·Fencing

- LLM Queue는 STT·기본 분석 Queue와 분리했다. Worker 동시성은 `AI_LLM_WORKER_CONCURRENCY`(기본 1), FastAPI는 `_llm_semaphore`(기본 1)로 제한한다. CPU 추론이 다른 작업을 굶기지 않게 하기 위해서다.
- 작업 Lease, attempt fencing, finishAttempt는 STEP 07 공통 경로를 그대로 쓴다. 상담당 진행 중인 생성은 1개다(API 409 `NOTE_GENERATION_IN_PROGRESS`).
- 같은 확정본, 같은 해시, 같은 Prompt로 다시 요청하면 기존 노트를 돌려준다(`replayed`). `regenerate=true`이면 새 버전(parentNoteId 연결)을 만든다.

## 실패 코드(공개)

| 코드 | 의미 | 재시도 |
|---|---|---|
| `LLM_PROVIDER_UNAVAILABLE` | Ollama 연결 실패 또는 모델 미로드 | 예(작업 재시도 정책) |
| `LLM_MODEL_NOT_ALLOWED` | 허용 목록에 없음, digest 불일치, 환경 불허(Mock in production) | 아니오 |
| `LLM_OUTPUT_INVALID` | 스키마 재시도 소진 또는 출력 잘림(`length`) | 아니오 |
| `NOTE_INPUT_INVALID` | 입력 과대(자르지 않고 거부), 해시 불일치, 빈 입력 | 아니오 |
| `NOTE_INPUT_CHANGED` | 대기 중 전사본 재검토·대체 | 아니오 |

세부 사유(예: `NOTE_SEGMENT_TOO_LONG`)는 AI 서버 로그에만 남는다. 로그에 내용은 없다.

## 확장(STEP 16·17 준비, 미구현)

- RAG: `NoteGenerationInput`에 근거 문서 블록을 추가하려면 새 Prompt 버전(`tn-extract-v2`)과 새 계약 필드가 필요하다. 지금 구조에서는 Evidence가 `segmentIndex`(전사)만 가리키므로, 문서 근거를 넣으려면 Evidence 출처 타입 확장이 필요하다.
- Agent: Provider 인터페이스(`LlmProvider.generate_json`)와 검증기는 상태가 없는 함수다. 그래서 Agent의 한 도구(tool)로 감쌀 수 있다. 자동 확정 금지 원칙은 Agent에도 적용한다.
