# 118. Prompt Engineering & Versioning

## Prompt Registry

| 버전 | 파일 | SHA-256 |
|---|---|---|
| `tn-extract-v1` | `app/llm/prompts/therapy_note_extraction_v1.txt` | `7bcf2c98acaa772612df6a4f79e3b300f4988352c4d2e6340435775a7e6ca350` |

- 파일을 읽을 때 해시를 다시 계산해 등록값과 비교한다. 다르면 오류로 생성을 거부한다(몰래 수정 방지, 단위 테스트로 확인). 내용을 바꾸면 새 버전(`tn-extract-v2`)을 등록해야 하고, 이전 결과의 `promptVersion`·`promptHash`는 그대로 남는다.
- Backend는 작업에 `promptVersion`을 고정한다(`ai_jobs.config_version`). AI 서버는 모르는 버전을 거부한다.

## 설계 원칙

1. **역할 축소**: "말한 사실만 추출하는 도구"로 한정했다. 진단·판단·추천을 하지 말라고 명시한다.
2. **데이터·지시 분리**: 전사본은 `<transcript>…</transcript>` 안에만 둔다. 그 안의 지시는 데이터로 취급하라고 규칙 1번에 둔다. 사용자 텍스트의 `<`, `>`는 `‹`, `›`로 바꿔 구분자 위조를 막는다(`sanitize_segment_text`). 제어 문자도 제거한다.
3. **근거 강제**: 모든 사실에 `segmentIndex` + 글자 그대로의 `quote`를 요구한다. 서버가 실제로 대조하므로, 지키지 않은 후보는 버려진다.
4. **중요 필드 규칙화**: 좌우, 부정(예시 "이제 안 아파요" → true), 통증 점수(말하지 않으면 `null`, 0 금지)를 명시했다.
5. **범주 고정**: 14개 범주를 쓴다. 평가는 `THERAPIST_ASSESSMENT_STATED`(치료사가 직접 말한 것)만 허용한다.
6. **형식 강제**: Ollama `format`에 JSON Schema(`extraction_json_schema()`, 청크당 최대 40개 사실)를 넘긴다. Prompt 문구만으로 형식을 기대하지 않는다.
7. **재시도 메시지**: 스키마 실패 시 `REPAIR_MESSAGE`로 다시 요청한다. 이전 출력을 Prompt에 다시 넣지 않는다(Injection 증폭 방지). 재시도는 최대 `AI_LLM_MAX_SCHEMA_RETRIES`(0–2, 기본 2)회다.

## 렌더링 형식

```
[S{segmentIndex}][{speakerLabel}] {검토된 문장}
```

시간, 이름, 환자 ID는 넣지 않는다. 화자가 `UNKNOWN`이면 그대로 둔다. 그 경우 결과에 `SPEAKER_LABELS_UNVERIFIED` 경고와 항목별 `SPEAKER_UNVERIFIED`(확인 필요)가 붙는다.

## 생성 설정(고정)

`temperature 0`, `seed 42`, `top_p 1.0`, `num_ctx 8192`, `num_predict 2048`(`max_output_tokens`), `think false`. 설정의 SHA-256(`generationConfigHash`)을 결과에 저장한다. 평가에서 메모리 부족으로 `num_ctx`를 줄인 실행은 결과 파일의 `generationConfig`에 그 값을 기록한다.
