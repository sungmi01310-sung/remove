# 119. Structured Output & SOAP Schema

## 3중 스키마 검증

| 단계 | 위치 | 내용 |
|---|---|---|
| 1. 생성 시 강제 | Ollama `format` = `extraction_json_schema()` | 모델 출력 토큰 자체를 JSON Schema로 제한 |
| 2. AI 서버 Pydantic | `app/llm/extraction.py` `LlmExtraction` (camelCase, `extra=forbid`, 청크당 사실 ≤ 40) → 실패 시 재시도(≤2), 출력 잘림(`done_reason=length`)도 실패로 처리 | 형식 실패 후보를 조용히 버리지 않고 전체 재시도, 소진 시 `LLM_OUTPUT_INVALID` |
| 3. 계약 검증 | AI 서버 응답 모델 `TherapyNoteGenerationOutput` + Backend `validateTherapyNote()` | 정확한 키 집합, ID·해시·Prompt·모델 일치, Mock 규칙, 섹션↔범주 규칙, 근거 세그먼트 존재 |

TS 계약(`packages/shared-types/src/therapy-note.ts`)과 Python 모델은 `THERAPY_NOTE_CONTRACT_KEYS`와 JSON Schema(`contracts/ai-contract.schema.json`)로 동기화한다. 계약 Fixture로도 맞춘다: valid 2개, invalid 8개 중 3개는 교차 필드 규칙이라 `schemaDetectable: false`.

## LLM 출력(사실 후보)

```json
{"facts": [{
  "category": "PAIN", "statement": "왼쪽 무릎이 계단 내려갈 때 아프다",
  "bodyPart": "무릎", "laterality": "LEFT", "negated": false, "painScore": 6,
  "speaker": "PATIENT",
  "evidence": [{"segmentIndex": 1, "quote": "왼쪽 무릎이 계단 내려갈 때 아파요"}]
}]}
```

## 최종 출력(`TherapyNoteGenerationOutput`, 요약)

- 식별: `consultationId`, `transcriptId`, `transcriptRevision`, `inputHash`(sha256 — AI 서버가 다시 계산해 일치 확인)
- 출처: `provider{providerType, modelId, upstreamModel, modelDigest, runtimeVersion, isMock}`, `promptTemplateId`, `promptVersion`, `promptHash`, `generationConfig`, `generationConfigHash`
- 처리: `chunkCount`, `llmCallCount`, `tokenUsage{promptTokens|null, completionTokens|null, estimatedInputTokens, estimationMethod:"UTF8_BYTES_DIV_2"}`
  - Token 수는 런타임(Ollama `prompt_eval_count`·`eval_count`)이 보고한 값만 쓴다. 한 번이라도 보고가 없으면 `null`로 둔다. 가상의 Token 수를 저장하지 않는다.
- 내용: `facts[]`(F001…, `validationStatus` ACCEPTED|NEEDS_REVIEW, `validationFlags`), `rejectedFacts[]`(사유 코드), `soap{subjective,objective,assessment,plan}`, `inputFlags[]`, `warnings[]`, `validationSummary`, `timings`
- 항상 `reviewRequired: true`, `draft: true`

## SOAP 조립 규칙(결정적)

| 섹션 | 허용 범주 |
|---|---|
| S | CHIEF_COMPLAINT, SYMPTOM, PAIN, FUNCTIONAL_LIMITATION, DAILY_ACTIVITY, HOME_EXERCISE_ADHERENCE, PATIENT_GOAL, MEDICATION_MENTIONED |
| O | EXERCISE_PERFORMED, THERAPIST_OBSERVATION, MEASUREMENT_STATED |
| A | THERAPIST_ASSESSMENT_STATED (치료사가 말한 평가만) |
| P | THERAPIST_INSTRUCTION, FOLLOW_UP |

- 섹션 상태: 항목이 있으면 `DOCUMENTED`, 없으면 `NOT_DOCUMENTED`. 빈 섹션을 추측으로 채우지 않는다.
- 항목 문장은 사실의 `statement`다. 통증 점수가 있는데 문장에 숫자가 없으면 "(통증 점수 n/10, 원문 기준)"을 덧붙인다.
- 항목마다 `factIds`, `evidence`, `needsReview`(사실이 NEEDS_REVIEW이면 true)를 붙인다.

## 저장 형식(DB)

`therapy_notes.subjective|objective|assessment|plan` = `{status, items:[{text, factIds, origin:"AI"|"THERAPIST", needsReview}]}`

편집 검증 `validateNoteSections()`(shared-types, Backend·Frontend 공용) 규칙:

- `THERAPIST` 항목은 `factIds`가 비어 있어야 한다. 근거 없는 문장을 근거 있는 것처럼 표시하지 못하게 하기 위해서다.
- `AI` 항목은 이 노트의 검증된 사실만 참조할 수 있다.
- 상태와 항목 수가 일치해야 한다.
- 문장은 600자 이하, 섹션당 60개 이하다.
