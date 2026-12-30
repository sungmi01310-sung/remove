# 110. 전사·검토 워크플로

## 디코딩 설정(`DecodingConfig`, 버전 1.0.0)

| 항목 | 값 | 이유 |
|---|---|---|
| task | `transcribe` 고정 | 한국어 상담을 영어로 번역하지 않는다(`translate` 금지) |
| language | `ko`(요청에서 `en`/`auto` 선택 가능) | 언어를 자동 감지하면 짧은 발화에서 오인식될 수 있다. `auto`일 때만 LANGUAGE_UNCERTAIN을 판정한다 |
| beam_size | 5 | faster-whisper 기본값 |
| temperature | 0.0→0.2→…→1.0 fallback | 기본값. 압축률·logprob 임계값을 넘으면 다음 온도로 다시 디코딩한다 |
| random_seed | 1234 (`ctranslate2.set_random_seed`) | temperature > 0 fallback은 확률적이다. seed를 고정하기 전에는 같은 입력에서 tiny 모델 CER이 0.195와 0.1815로 달랐다. 고정한 뒤 반복 실행 결과가 같음을 확인했다 |
| condition_on_previous_text | False | 앞 세그먼트의 오류나 반복이 다음 세그먼트로 번지는 것을 줄인다 |
| vad_filter | True | 문서 109 |
| word_timestamps | True | 단어 Timestamp, `probability` |
| domain_prompt | False(기본), 요청 시 True | `initial_prompt`에 **재활 용어 목록만** 넣는다(`ko-rehab-terms-v1`). 환자 정보는 넣지 않는다. 효과는 모델마다 달랐다(문서 112) |
| compression_ratio / log_prob / no_speech threshold | 2.4 / −1.0 / 0.6 | faster-whisper 기본값 |

- 설치된 faster-whisper 1.2.1이 지원하는 옵션만 넘긴다.
- 생성기(`segments`)를 `list()`로 끝까지 소비한 뒤 시간을 잰다. 생성기는 lazy이므로 소비 전에 재면 추론 시간이 빠진다.
- 설정 전체는 `decodingConfig`(JSON)와 `decodingConfigHash`(SHA-256)로 결과에 남는다.

## 출력(`SpeechTranscriptionOutput`)

- 전사 단위: 모델 메타데이터, 런타임 버전, 디코딩 설정과 Hash, 언어와 확률, 음성·발화 길이, 신호 지표, VAD 구간, 품질 상태와 Flag, 처리 시간(모델 적재·디코딩·VAD·추론·후처리), RTF, `reviewRequired: true`, `draft: true`
- 세그먼트 단위:
  - `startMs`, `endMs`: 모델 Timestamp를 ms로 바꾼 값. 재배열하지 않는다.
  - `text`, `avgLogprob`, `noSpeechProb`, `compressionRatio`, `temperature`
  - `qualityFlags`, `criticalSpans`
  - `words[]`: `word`, `startMs`, `endMs`, `probability`. 값이 없으면 null.
- 음성 원본 Hash(`audioArtifactHash`)를 남긴다. 텍스트는 AnalysisResult 행에 넣지 않고 Transcript, TranscriptSegment 테이블에만 저장한다.

## Hallucination·저품질 의심 Flag(세그먼트)

| Flag | 근거(알고리즘) |
|---|---|
| `LOW_MODEL_SCORE` | avg_logprob < −1.0 |
| `NO_SPEECH_PROBABILITY_HIGH` | no_speech_prob > 0.6 |
| `REPETITION_SUSPECTED` | compression_ratio > 2.4, 또는 같은 3어절 묶음이 3회 이상 반복 |
| `TIMESTAMP_UNCERTAIN` | 단어 Timestamp가 세그먼트 범위를 500 ms 넘게 벗어남, 세그먼트가 거꾸로 됨, 또는 2초 이상 무음 구간을 통째로 품음 |
| `CRITICAL_TERM_REVIEW_REQUIRED` | 중요 표현이 있음(아래) |

- 모든 Hallucination을 탐지한다고 주장하지 않는다. Flag가 없는 세그먼트도 틀릴 수 있다.
- Flag가 있는 세그먼트를 지우거나 고치지 않는다. 화면에 표시하고 치료사가 판단한다.

## 중요 표현 표시(`terminology.py`)

정규식 범주는 `LATERALITY`(왼쪽/오른쪽/양쪽 등), `NEGATION`(않/없/못/아니/말고), `NUMBER_OR_COUNT`(숫자·한글 수사 + 단위), `PAIN`, `BODY_PART`, `TIME_OR_DATE`, `MEDICATION`, `POSSIBILITY`이다.
- 결과는 `criticalSpans: [{category, start, end, text}]`이다. 화면에서 밑줄과 범주 이름으로 표시한다.
- 이것은 "잘못 인식됐다"는 판정이 아니다. **틀리면 의미가 뒤집히는 위치**를 치료사가 먼저 확인하게 하려는 표시다. 왼쪽과 오른쪽을 서로 바꾸는 식의 교정은 하지 않는다.

## 화자 지정

- 라벨은 `THERAPIST`, `PATIENT`, `OTHER`, `UNKNOWN` 네 가지이고 기본값은 `UNKNOWN`이다.
- 치료사가 세그먼트마다 직접 지정한다(Revision 유형 `SPEAKER_LABEL_UPDATE`).
- 자동 화자 분리(pyannote)는 넣지 않았다. 추가 모델(PyTorch)이 필요하고, 로컬 개발 PC에서는 PyTorch가 차단되어 검증할 수 없기 때문이다. 음성 생체 인식도 하지 않는다.

## Raw / Reviewed 전사와 Revision

- **Raw 전사**: Worker가 저장한 `TranscriptSegment.text`는 바꿀 수 없다.
  - DB 트리거 `transcript_segments_immutable`이 BEFORE UPDATE에서 모든 UPDATE를 거부한다(check_violation).
  - 다시 전사하면 같은 녹음에 **새 Transcript(version + 1)** 가 생긴다. 이전 것은 그대로 남는다.
- **Reviewed 전사**: Raw 세그먼트 위에 Revision의 `changes`(바뀐 세그먼트의 text, speakerLabel)를 순서대로 접어서(`foldRevisions`) 만든다.
  - 화면에는 AI 원문(`aiText`)과 수정본(`text`), `edited` 여부가 함께 나온다.
- Revision 유형: `TEXT_CORRECTION`, `SPEAKER_LABEL_UPDATE`, `REVIEW_COMPLETED`
  - 각 Revision은 `version`, `parentRevisionId`, 수정자 Membership, 사유, 생성 시각을 갖는다.
- 낙관적 동시성: 요청에 `baseRevision`을 담는다. `UPDATE … WHERE currentRevision = baseRevision`이 0행이면 409 `REVISION_CONFLICT`다. 다른 사람이 먼저 수정했으면 새로고침 후 다시 해야 한다.

## 상태 전이

```
녹음:  CREATED → UPLOADING → UPLOADED → TRANSCRIBING → REVIEW_REQUIRED → COMPLETED
                         ↘ FAILED(UPLOAD_REJECTED)        (삭제: DELETION_REQUESTED → DELETED)
전사:  REVIEW_REQUIRED → EDITING → FINALIZED   (같은 녹음의 이전 FINALIZED → SUPERSEDED)
```

- 확정(`POST transcriptions/:id/finalize`)은 담당 치료사가 `baseRevision`과 함께 요청할 때만 일어난다. AI 결과가 생성됐다고 확정되지 않는다.
- 확정해도 환자 화면에 자동 공개하지 않는다.

## STEP 15 입력 Contract(`ReviewedConsultationTranscriptInput`)

- `GET transcriptions/:id/reviewed-input`: `reviewStatus === FINALIZED`인 전사만 반환한다. 그 밖에는 409 `TRANSCRIPT_NOT_FINALIZED`다.
- 내용: transcriptId, transcriptRevisionId와 revision, consultationId, `patientContextReference`(ID만), 확정된 세그먼트(시간, 화자, 수정본 텍스트, edited), 화자 라벨 목록, 언어, 확정 시각과 확정자, sourceArtifactHash, sourceModel(모델, Revision, 디코딩 Hash), qualitySummary(상태, Flag, 중요 표현 수, 수정 세그먼트 수)
- 이번 단계에서는 **LLM을 호출하지 않는다**. STEP 15가 이 Contract만 입력으로 받도록 형식을 고정했다.
