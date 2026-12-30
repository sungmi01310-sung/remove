# 111. STT API·데이터 모델·화면

## REST API(`/api/v1`, THERAPIST + 담당 관계)

모든 엔드포인트는 THERAPIST 역할과 담당 관계(`VIEW_CLINICAL` / `WRITE_CLINICAL`)를 확인한다. 권한이 없으면 403이 아니라 404를 반환하고, 거부를 감사 기록에 남긴다. 변경 요청에는 CSRF와 Origin 검사(기존)가 적용된다.

| Method | 경로 | 동의 | 설명 |
|---|---|---|---|
| POST | `/patients/:patientId/consultations` | — | 상담 생성(`title` 선택) |
| GET | `/patients/:patientId/consultations` | — | 환자의 상담 목록 |
| GET | `/consultations/:id` | — | 상담 상세(녹음 목록 포함) |
| POST | `/consultations/:id/recordings` | A·C | 녹음 생성(참여자 확인, 동의 스냅샷) |
| GET | `/consultation-recordings/:id` | — | 녹음 상태 |
| POST | `/consultation-recordings/:id/upload` | A·C | 업로드 의도(mimeType, sizeBytes, sha256, durationMs) → 사전 서명 PUT |
| POST | `/consultation-recordings/:id/finalize` | A·C | 서버 검증 → UPLOADED, 보관 만료 시각 설정 |
| POST | `/consultation-recordings/:id/transcriptions` | A·B·C·D | 202. `{language?, domainPrompt?, retranscribe?}` → TRANSCRIPTION 작업. 같은 설정이면 멱등(기존 작업 반환), `retranscribe`이면 새 작업 |
| GET | `/consultation-recordings/:id/audio` | C | 서버 경유 음성 스트림 + 감사 기록 |
| DELETE | `/consultation-recordings/:id?includeTranscripts=` | — | 녹음 삭제(문서 107) |
| GET | `/transcriptions/:id` | D | Reviewed View(세그먼트, AI 원문, 수정본, Flag, 중요 표현, 단어) + 감사 기록 |
| GET | `/transcriptions/:id/revisions` | D | Revision 이력 |
| POST | `/transcriptions/:id/revisions` | D | `{baseRevision, revisionType, reason?, changes[]}`. 충돌하면 409 |
| POST | `/transcriptions/:id/finalize` | D | `{baseRevision}` → FINALIZED |
| GET | `/transcriptions/:id/reviewed-input` | D | STEP 15 입력 Contract(FINALIZED만) |

- 작업 상태는 기존 `GET /ai-jobs/:id`로 조회한다(STEP 07).
- 멱등 키는 `stt-{recordingId}-{modelId}-{revision 앞 12자}-{language}-{p|n}`이다.
- 오류 코드:
  - `INVALID_STATE_TRANSITION`(409)
  - `RESOURCE_CONFLICT / REVISION_CONFLICT`(409)
  - `CONSENT_REQUIRED`(403, 기존)
  - `FILE_TOO_LARGE`(422, 기존)
  - `VALIDATION_ERROR`(422)
  - FastAPI `AUDIO_INVALID`(작업 FAILED, 재시도 없음)
- Swagger 태그는 `consultations`다. 예시에 실제 음성이나 텍스트를 넣지 않았다.

## DB 변경(Migration 2개, 데이터 손실 없음)

| Migration | 내용 |
|---|---|
| `20270105010000_step14_enum_values` | `ConsentType` +3(AUDIO_TRANSCRIPTION_PROCESSING, AUDIO_STORAGE, CONSULTATION_TRANSCRIPT_STORAGE), `AuditAction` +9 |
| `20270105010100_step14_consultation_transcription` | 새 enum `ConsultationRecordingStatus`, `TranscriptReviewStatus`. 새 테이블 `consultation_recordings`, `transcript_revisions`. 기존 `consultations`에 title, `transcripts`·`transcript_segments`에 열 추가(모두 NULL 허용 또는 기본값). CHECK 6개, 트리거 `transcript_segments_immutable` |

- 기존 STEP 03 모델 Consultation, Transcript, TranscriptSegment, MediaAsset(purpose `AUDIO_RECORDING`), AIJob(`consultationId`, jobType `TRANSCRIPTION`)을 재사용했다. 테이블을 새로 설계하지 않았다.
- Transcript에 추가한 열: recordingId, aiJobId, reviewStatus, qualityStatus, qualityFlags, modelId, modelRevision, decodingConfigHash, decodingConfig, sourceArtifactHash, audioDurationMs, speechDurationMs, realTimeFactor, currentRevision, finalizedAt, finalizedByMembershipId
- TranscriptSegment에 추가한 열: avgLogprob, noSpeechProb, compressionRatio, qualityFlags, criticalSpans, words
- CHECK 제약:
  - 녹음 크기 > 0, 길이 ≥ 0
  - `current_revision ≥ 0`
  - RTF는 유한값이고 ≥ 0
  - FINALIZED이면 `finalized_at`이 있어야 함
  - Revision version ≥ 1
- 음성 바이트 열은 없다. 개발 DB와 테스트 DB에 `migrate deploy`로 적용했다. `prisma migrate diff`(migrations → schema)는 빈 결과로 drift가 없다.
- 감사 Action(9개): CONSULTATION_CREATED, CONSULTATION_RECORDING_CREATED, CONSULTATION_AUDIO_UPLOADED, TRANSCRIPTION_REQUESTED, CONSULTATION_AUDIO_PLAYED, CONSULTATION_RECORDING_DELETED, TRANSCRIPT_VIEWED, TRANSCRIPT_REVISED, TRANSCRIPT_FINALIZED. 메타데이터에는 ID, 모델, 개수만 넣고 텍스트는 넣지 않는다.

## 설정(환경 변수, 기본값)

| 변수 | 기본값 | 위치 |
|---|---|---|
| `CONSULTATION_AUDIO_MAX_BYTES` | 52428800 (50 MiB) | backend |
| `CONSULTATION_AUDIO_MAX_SECONDS` | 900 | backend |
| `CONSULTATION_AUDIO_RETENTION_DAYS` | 30 (데모값, 법정 기간 아님) | backend |
| `STT_MODEL_ID` | whisper-small | backend(작업 생성 시 고정) |
| `AI_STT_TIMEOUT_SECONDS` | 900 | backend·FastAPI |
| `AI_SPEECH_WORKER_CONCURRENCY` | 1 | worker |
| `AI_STT_ENABLED`, `AI_STT_MODEL_ID`, `AI_STT_MODELS_DIR`, `AI_STT_DEVICE`(cpu), `AI_STT_COMPUTE_TYPE`(int8), `AI_STT_CPU_THREADS`(2), `AI_STT_MAX_CONCURRENCY`(1), `AI_STT_MAX_AUDIO_BYTES`, `AI_STT_MAX_DURATION_SECONDS` | — | FastAPI |

## Prometheus Metric(FastAPI, 내용 없음)

- `ai_stt_jobs_total{model_id,quality_status}`, `ai_stt_jobs_failed_total{error_code}`
- `ai_stt_inference_duration_seconds`, `ai_stt_audio_duration_seconds`, `ai_stt_real_time_factor`, `ai_stt_model_load_duration_seconds`
- `ai_stt_active_jobs`, `ai_stt_audio_validation_rejections_total{reason}`

## 화면

| 경로 | 내용 |
|---|---|
| `/therapist/consultations` | 담당 환자 선택(상담 진입) |
| `/therapist/patients/:id/consultations` | 상담 목록·생성, 음성 동의 상태(읽기 전용) |
| `/therapist/patients/:id/consultations/:consultationId` | 녹음 패널(참여자 확인, 시작·일시정지·재개·종료, 실제 파형, 경과 시간, 업로드 진행률) → 전사 요청(언어, 용어 Prompt) → 상태 → 전사 편집기 |
| 전사 편집기 | 세그먼트 목록(시간 클릭 → 음성 Seek), AI 원문·수정본, 품질 Flag, 중요 표현 밑줄, 화자 선택, 저장(Revision), 충돌 안내, 확정, 초안 배지 |
| `/patient/settings` | 환자 본인의 음성 동의 4종 동의·철회 |

- 고지(화면 문구): "AI 전사는 상담 내용을 텍스트로 바꾸는 초안 도구입니다. 진단·환자 상태 판단·운동 처방·치료 계획 변경을 하지 않으며, 치료사 검토 전 전사는 상담 기록이 아닙니다.", 녹음 패널 배지 "AI 전사는 초안 — 치료사 검토 필요"
