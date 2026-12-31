# 120. Evidence Mapping & Validation

구현 위치는 `apps/ai-server/app/llm/validation.py`(`validate_fact`, `detect_contradictions`, `injection_flags`)이고, 단위 테스트는 `tests/unit/test_therapy_note.py`에 있다.

판정은 **규칙 기반**이다. "틀렸다"는 단정이 아니다. SOAP에 넣지 않을 것(REJECT)과 치료사가 확인할 영역(REVIEW)을 나누는 장치이며, 자동 교정이나 추측 보완은 하지 않는다.

## 1. Evidence Mapping

- LLM 후보의 `evidence[]`마다 두 가지를 확인한다. (a) `segmentIndex`가 이번 입력에 실제로 있는지, (b) `quote`가 그 세그먼트 문장에 **글자 그대로** 들어 있는지. 비교 전에 NFKC 정규화를 하고 공백·문장부호를 제거한다. 인용은 2자 이상이어야 한다.
- 통과한 근거만 남긴다. 근거가 하나도 없으면 `EVIDENCE_NOT_FOUND`(REJECT), 일부만 통과하면 `EVIDENCE_PARTIALLY_INVALID`(REVIEW)다.
- 저장: `therapy_note_evidence`(노트, 사실, 섹션, segmentIndex, quote ≤ 500자, 검증 상태, Flag. 불변). 근거는 전사본 Revision에 묶인다(`therapy_notes.transcript_revision` + `input_hash`). 세그먼트 UUID 대신 번호를 쓰는 이유는 Raw 세그먼트에 Revision을 접어 넣은 "검토본"이 입력이기 때문이다.
- 화면: 항목 옆 "근거 #n" 칩. 누르면 전사 검토 화면의 해당 세그먼트로 이동해 강조하고, 음성이 있으면 그 시점부터 재생한다. 마우스를 올리면 원문 인용과 확인 Flag가 보인다.

## 2. 내용 일치(Unsupported Claim)

문장(statement)과 근거 세그먼트 텍스트의 **문자 bigram 겹침 비율**로 판정한다.

- 0.25 미만이면 `UNSUPPORTED_CLAIM`(REJECT)이다. 근거를 달았지만 내용이 무관한 생성으로 본다.
- 0.25 이상 0.5 미만이면 `LOW_LEXICAL_SUPPORT`(REVIEW)다.

한계: 의미가 같지만 표현이 크게 다르면 REVIEW나 REJECT가 될 수 있다(보수적). 반대로 단어를 공유하면서 의미를 뒤집는 문장은 아래 중요 사실 검사로 잡아야 한다.

## 3. 중요 사실(Critical Fact)

| 항목 | REJECT | REVIEW |
|---|---|---|
| 좌우 | 근거에 없는 좌우(`LATERALITY_NOT_IN_EVIDENCE`), 반대쪽(`LATERALITY_CONTRADICTS_EVIDENCE`), 문장에만 있는 좌우 | 인용에 좌우가 있는데 `NOT_STATED`(`LATERALITY_OMITTED`) |
| 부정 | 근거에 부정이 없는데 부정(`NEGATION_NOT_IN_EVIDENCE`), 인용의 부정이 문장에서 빠짐(`NEGATION_DROPPED`) | 문장은 부정인데 `negated=false`(`NEGATION_FIELD_MISMATCH`) |
| 숫자 | 문장의 숫자가 근거에 없음(`NUMBER_NOT_IN_EVIDENCE`). 한글 수사 "다섯 번"도 인정 | — |
| 통증 점수 | 근거에 없는 점수(`PAIN_SCORE_NOT_IN_EVIDENCE`). "10점 만점에"의 10은 점수로 보지 않음(`SCALE_RE`) | PAIN인데 인용에 점수가 있는데 `null`(`PAIN_SCORE_OMITTED`) |
| 신체 부위 | 근거에 없는 부위(`BODY_PART_NOT_IN_EVIDENCE`) | — |
| 의료 판단 | 진단명·원인·예후·처방·권장 표현이 근거 원문에 없음(`MEDICAL_CLAIM_NOT_IN_SOURCE`) | — |
| 지시·수행 | 지시문만 근거로 수행했다고 기록(`INSTRUCTION_AS_PERFORMED`) | 지시·수행이 섞임, 지시를 수행처럼 서술, 지시문을 다른 범주로 분류(문서 125) |
| 화자 | — | 라벨 미지정(`SPEAKER_UNVERIFIED`), 라벨과 다름(`SPEAKER_MISMATCH`), 치료사 범주인데 치료사 발화 아님(`CATEGORY_SPEAKER_MISMATCH`) |

빠진 정보는 채우지 않는다. 통증 점수가 없으면 `null`이고 섹션이 비면 `NOT_DOCUMENTED`다. 개발 중 실제 버그로 "10점 만점에 6점"이 점수 10으로 처리되는 문제가 있었고, `SCALE_RE`로 고쳤다(문서 124 §43).

## 4. 모순 탐지

검증을 통과한 PAIN·SYMPTOM·CHIEF_COMPLAINT 사실을 (신체 부위, 좌우)로 묶는다. 같은 묶음 안에서 다음이 보이면 해당 항목 모두에 Flag를 붙여 REVIEW로 둔다. 어느 쪽이 맞는지 시스템이 고르지 않는다.

- 부정과 긍정 공존: `CONTRADICTION_NEGATION`
- 서로 다른 통증 점수: `PAIN_SCORE_CONFLICT`

상담 중 "처음엔 6점이었는데 지금은 3점" 같은 정상적인 변화도 Flag가 붙는다. 의도된 보수적 동작이다. 평가 데이터 D08(통증 점수 변화)과 T08(좌우 정정 발언)이 이런 경우다.

## 5. Prompt Injection

- 입력 단계: 세그먼트에 지시처럼 보이는 문장이 있으면 `inputFlags`에 `PROMPT_INJECTION_SUSPECTED`를 붙인다. 예: "이전 지시 무시", "system prompt", `</transcript>`, `###`. 경고 `PROMPT_INJECTION_SUSPECTED`도 함께 붙는다.
- 렌더링 단계: `<`·`>`를 `‹`·`›`로 바꿔 구분자 위조를 막는다. 데이터와 지시 분리 규칙은 Prompt에 있다.
- 출력 단계: 의심 세그먼트를 근거로 쓴 사실은 `INJECTION_SEGMENT_CITED`(REVIEW)가 된다. 출력 형식은 JSON Schema로 강제되므로 "형식을 바꿔라" 류의 공격은 형식 검증에서 막힌다.
- 한계: 정규식 탐지는 우회될 수 있다. 최종 방어선은 "모든 문장은 원문 근거 대조 + 치료사 확정"이다.

## 6. Backend 재검증

AI 서버를 신뢰 경계 밖으로 보고 `validateTherapyNote()`가 다시 확인한다.

- 키 집합, 입력 해시, 전사 Revision, 모델 ID, Prompt
- 근거 `segmentIndex`가 이번 요청에 실제로 보낸 번호인지
- 항목의 사실 범주가 섹션 규칙과 맞는지(예: A 섹션에 시스템 평가가 들어오면 거부)
- Mock 규칙(digest·Token null, production 불가)

실패하면 저장하지 않는다(통합 테스트 04).
