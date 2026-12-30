# 121. LLM 안전성 & Human-in-the-loop 검토

## 1. 입력 안전

| 규칙 | 구현 |
|---|---|
| 확정 전사본만 입력 | `loadFinalizedNoteInput()`이 `review_status=FINALIZED` + 확정자·확정 시각이 있는 전사본만 허용한다. 미검토, 편집 중, SUPERSEDED는 API 409 `TRANSCRIPT_NOT_FINALIZED`. Raw 전사본을 직접 고치지 않으며, Revision을 접은 검토본을 쓴다 |
| 입력 고정 | 작업 생성 시 Revision·입력 해시를 고정한다. Worker 실행 직전과 저장 직전에 다시 비교하고, 다르면 `NOTE_INPUT_CHANGED`·`INPUT_MISMATCH`로 저장하지 않는다(경합 시 `FOR SHARE` 잠금) |
| 최소 정보 | 세그먼트 번호, 화자 라벨, 문장, 시간만 보낸다. Prompt에는 시간도 넣지 않는다. 이름, 연락처, 주민번호, 계정, Token은 넣지 않는다 |
| 잘라내지 않음 | 예산 초과 시 끝을 자르지 않고 분할(최대 `AI_LLM_MAX_CHUNKS`=8)한다. 그래도 넘치면 `NOTE_INPUT_TOO_LONG`·`NOTE_SEGMENT_TOO_LONG`으로 거부한다 |

## 2. 출력 안전

- 근거·중요 사실·의료 판단·모순·Injection 검증(문서 120)
- A 섹션은 치료사 발언만. 원문에 없는 진단·예후·처방·권장 표현은 REJECT
- 거절된 후보는 숨기지 않고 "검증에서 제외된 후보"로 보여 준다(이유 코드 포함)
- 화면은 모든 AI 결과에 "AI 초안", "검토 대기", "확인 필요 n건"을 표시한다. Mock 출력은 "Mock(테스트) 출력 — AI 결과 아님 · 확정 불가"로 따로 표시한다

## 3. 권한·동의

| 행위 | 권한 | 동의 |
|---|---|---|
| 생성 요청 | 담당 THERAPIST(WRITE_CLINICAL) | `CONSULTATION_TRANSCRIPT_STORAGE` + `AI_THERAPY_NOTE_GENERATION` |
| Worker 실행·저장 | 요청 치료사의 담당 관계가 유지되는지(FOR SHARE) | 위 2종(실행 직전 + 저장 직전 FOR SHARE) |
| 조회·이력 | 담당 THERAPIST(VIEW_CLINICAL) | `CONSULTATION_TRANSCRIPT_STORAGE` |
| 편집·확정·반려 | 담당 THERAPIST(WRITE_CLINICAL) | `CONSULTATION_TRANSCRIPT_STORAGE` |

- ADMIN과 환자는 403이다. 비담당 치료사와 다른 기관은 404이며 존재 여부를 노출하지 않는다.
- 환자 화면에는 동의 항목 (E) "AI 치료 일지 초안 작성"이 추가됐다. 철회하면 이후 생성 요청과 진행 중 결과 저장이 막힌다.

## 4. 치료사 검토 흐름

1. **조회**: 섹션별 문장, 근거 칩, 확인 필요 표시, 제외 후보, 생성 정보(모델, digest, Prompt, Token 보고 여부)를 본다.
2. **편집**: `PATCH /therapy-notes/:id {baseRevision, sections}`
   - 낙관적 잠금으로 동시 수정은 409 `NOTE_REVISION_CONFLICT`가 된다.
   - AI 문장을 고치면 원문과 달라지므로 `origin: THERAPIST`가 되고 근거 연결이 해제된다. 근거 없는 문장을 근거 있는 것처럼 보이지 않게 하기 위해서다.
   - 치료사가 새로 쓰는 문장은 "치료사 작성"으로 표시한다.
   - 모든 변경은 `therapy_note_revisions`(불변)에 쌓인다.
3. **확정**: `POST /therapy-notes/:id/approve {baseRevision, evidenceReviewed: true}`
   - "근거와 확인 필요 항목을 직접 확인했다"는 체크가 필수다(DB CHECK도 있음).
   - Mock은 409로 막고, DB CHECK `therapy_notes_mock_not_approved_chk`로도 막는다.
   - 같은 상담의 이전 확정본은 SUPERSEDED가 된다.
   - `therapy_note_reviews`에 기록한다.
4. **반려**: 사유가 필수다. 반려된 노트는 바꿀 수 없다(Trigger).

## 5. DB 불변성(Trigger·CHECK)

- `remove_therapy_note_guard`가 막는 것:
  - 출처(ai_job_id, transcript_revision, input_hash, generation_metadata, facts, is_mock) 변경
  - REJECTED·SUPERSEDED 노트 변경
  - APPROVED 노트의 내용, 승인자, Revision 변경
  - AI 노트와 확정 노트 삭제
- `therapy_note_revisions`, `therapy_note_evidence`, `therapy_note_reviews`는 UPDATE와 DELETE를 금지한다.
- CHECK가 강제하는 것: 반려 필드 일치, Revision 유형과 편집자, 근거 섹션·상태·사실 ID 형식, 검토 결정과 근거 검토 여부, `analysis_results`에서 `engine_kind='LLM'`이면 `analysis_type='NOTE_GENERATION'`이고 model_name이 필수.

## 6. 기록·관측에서의 개인정보

- `analysis_results.details`에는 Provider, Prompt 버전·해시, 검증 요약, Token, 분할 수만 둔다(`textStoredIn: therapy_notes`).
- 감사 로그(`THERAPY_NOTE_GENERATION_REQUESTED`, `_VIEWED`, `_EDITED`, `_APPROVED`, `_REJECTED`)에는 ID, Revision, 모델 ID만 남긴다.
- AI 서버 Metric(`ai_llm_generation_total`, `_failed_total`, `_duration_seconds`, `_tokens_total`, `_schema_retries_total`, `_fact_rejections_total`, `ai_llm_active_generations`)의 라벨은 모델 ID, 결과, 사유 코드뿐이다.
- 통합 테스트 11이 감사 로그와 작업 행에 일지 문장과 전사 문장이 없는지 확인한다.

## 7. 외부 LLM·비용

외부 API 호출 코드, 키, 비용이 모두 없다. 로컬 이외 주소는 설정 검증에서 거부하고(명시적 opt-in 필요), opt-in도 기본값은 false다. 실제 환자 상담은 쓰지 않았다. 평가 데이터는 전부 직접 작성한 합성 대화다.
