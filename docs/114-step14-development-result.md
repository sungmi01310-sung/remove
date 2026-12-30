# RE:MOVE STEP 14 개발 결과 — Whisper 음성 인식 & 치료 상담 전사

## 1. 완료 상태

**COMPLETED_PARTIALLY_VERIFIED**

- 상담 녹음부터 업로드, 서버 검증, 실제 faster-whisper 전사, 검토·수정·확정, STEP 15 입력 Contract까지 구현했다. 검증 수단은 다음과 같다.
  - 단위 테스트, 실제 모델 추론 테스트
  - 실제 PostgreSQL 통합 테스트
  - 실제 인프라 파이프라인 E2E(CI)
  - 실제 브라우저 E2E(CI, 가짜 마이크 + 한국어 생성 음성)
- 부분 검증인 이유:
  - 실제 사람·환자 음성으로 평가하지 않았다. 모든 평가 음성은 Windows TTS 한 목소리로 만든 생성 음성이다.
  - GPU, medium/large 모델은 측정하지 않았다.
  - 시나리오 E(실시간 WebSocket + STT 동시 처리)는 실행하지 않았다.
  - 자동 화자 분리는 범위 밖이다(수동 지정만).
  - 운영 보관 정책과 버전 관리 객체 삭제는 검증하지 않았다.

## 2. 기존 Git Branch 및 CI 상태

| 항목 | 결과 |
|---|---|
| STEP 13 | 사용자 승인("어") 후 `step13` → main fast-forward(`8411ad8`). main CI 52702755634 8/8 성공. STEP 13 상태(COMPLETED_PARTIALLY_VERIFIED)는 바꾸지 않음 |
| 작업 브랜치 | `step14`(main `8411ad8`에서 분기). main 직접 Push·Merge·Force Push 없음 |
| 커밋 | `a006a89` 기능 → `4f3c915` Timeout 정수화·문서 → `6c581af` 배지 testid → `687563a` E2E 조회 방식·env 예시 → 이후 문서 114·CI 화면 커밋 |
| 최종 CI | §38 |

## 3. 실제 구현 완료 기능

- FastAPI `consultation-transcription` 엔진(job type `TRANSCRIPTION`)
  - PyAV 검증·디코딩, 16 kHz mono, 신호 품질 지표, Silero VAD
  - faster-whisper(CPU int8, task=transcribe, seed 고정)
  - 세그먼트·단어 Timestamp, 품질 Flag, 중요 표현 표시
  - STT 전용 Semaphore·Timeout·Metric
- 모델 Registry: HF Systran 고정 Revision과 파일별 SHA-256, `yarn setup:stt-models`
- NestJS 상담·녹음·전사 API 15개, 음성 동의 4종, 업로드 서버 검증, 서버 경유 재생, 삭제·보관 만료
- BullMQ speech Queue 분리, 저장 직전 재검증, 취소·늦은 결과 폐기
- Raw 전사 불변(DB 트리거), Revision(낙관적 동시성), 치료사 확정, `ReviewedConsultationTranscriptInput`
- 프론트엔드: 녹음 패널(일시정지·재개·실제 파형·업로드 진행률), 전사 편집기(Seek·수정·화자·확정), 환자 음성 동의 패널
- 평가 도구(CER/WER·중요 표현·무음·Timestamp·RTF·메모리), 자원 격리 측정 도구, 그래프

## 4. Whisper 모델 정보

| modelId | upstream | Revision | 크기 |
|---|---|---|---|
| whisper-tiny | Systran/faster-whisper-tiny | `d90ca5fe…d356` | 75.5 MB |
| whisper-base | Systran/faster-whisper-base | `ebe41f70…7b66` | 145.2 MB |
| whisper-small | Systran/faster-whisper-small | `536b0662…e120` | 483.5 MB |

- OpenAI Whisper(사전 학습, MIT)의 CTranslate2 변환본이고, 모두 다국어 모델이다(`.en` 미사용). 이 프로젝트에서 학습하지 않았다. STEP 11 자체 학습 모델과 다르다.
- 상태는 `PRETRAINED_MODEL / TECHNICAL_DEMO_ONLY`다. 서비스 기본값은 small, CI는 tiny다. 자세한 내용은 문서 108.

## 5. Faster-Whisper 및 CTranslate2

- faster-whisper 1.2.1, CTranslate2 4.9.5, PyAV 18.1.1, onnxruntime 1.32.0(Silero VAD)
- `requirements-stt.txt`(uv 잠금, `-c requirements.txt`)로 선택 설치한다. 설치하지 않으면 TRANSCRIPTION만 비활성이다.
- `WhisperModel(local_files_only=True)`이고 프로세스 Cache를 쓴다. cold start는 기록한다.
- 설치된 버전이 지원하는 옵션만 넘긴다. 생성기를 끝까지 소비한 뒤 시간을 잰다.

## 6. 음성 녹음 및 동의

- 동의 4종: AUDIO_RECORDING, AUDIO_TRANSCRIPTION_PROCESSING, AUDIO_STORAGE, CONSULTATION_TRANSCRIPT_STORAGE. A–F와 별개다.
- 동작마다 필요한 동의를 서버가 확인한다. 철회하면 작업을 취소하고 삭제를 예약한다.
- 마이크 권한은 참여자 동의가 아니다. 참여자 확인란이 있어야 녹음할 수 있다.
- 클릭 전에는 `getUserMedia`를 부르지 않는다(E2E 14a로 확인). 제약은 `audio: true, video: false`다. 트랙 정지, AudioContext 종료, Object URL 해제까지 한다. 문서 107.

## 7. Audio Upload

- 기존 STEP 07 흐름(서버 생성 키 → 사전 서명 PUT → 크기·SHA-256·magic bytes 검증)을 재사용한다.
- 50 MiB, 15분 상한이다. MIME 위장, 체크섬 불일치, 크기 초과는 거부한다.
- 일반 `/files` 다운로드는 금지했고, THERAPIST만 업로드할 수 있다.
- CI에서 브라우저가 RustFS로 직접 PUT하는 것까지 검증했다(테스트 Origin만 허용하는 버킷 CORS).

## 8. 음성 전처리

- BytesIO 디코딩(임시 파일·셸 없음)
- 컨테이너·코덱 허용 목록, 영상 스트림 거부, 오디오 스트림 1개
- 선언 길이와 디코딩 샘플 수 상한
- 리샘플링은 한 번만 하고, 검증되지 않은 잡음 제거는 하지 않는다. 문서 109.

## 9. VAD

- Silero(threshold 0.5, min_silence 1000 ms, pad 400 ms)
- Timestamp를 원본 시간축으로 되돌리는지 단위 테스트로 확인했다.
- 2초 이상 무음을 품은 세그먼트는 `TIMESTAMP_UNCERTAIN`이다. 평가에서 small이 6초 공백 양쪽을 하나로 합친 사례를 관찰하고 추가했다.

## 10. 한국어 음성 인식

- `language=ko`(auto는 선택)를 쓴다. 평가는 생성 음성 39문장(dev 11 / test 28)과 합성 변형으로 했다.
- CI 실제 인프라에서 whisper-tiny가 h01을 “10번이 아니라 다섯번 했습니다.”로 받아 적었다. 정답은 “열 번이 아니라 다섯 번 했습니다.”다.

## 11. Segment 및 Word Timestamp

- 세그먼트 `startMs`·`endMs`는 모델 Timestamp를 그대로 쓰고 재배열하지 않는다. 단어는 `word`, `startMs`, `endMs`, `probability`(정확도·신뢰도 아님)를 담는다.
- 평가에서 범위 이탈과 순서 오류는 모든 실행에서 0이었다. onset MAE는 tiny 181, base 159, small 2581 ms였다(small은 세그먼트 병합 때문).

## 12. 무음 및 저품질 음성 처리

- 상태: VALID / REVIEW_REQUIRED / LOW_QUALITY / NO_SPEECH / INSUFFICIENT_AUDIO
- Flag: LOW_AUDIO_LEVEL, EXCESSIVE_CLIPPING, LOW_SPEECH_COVERAGE, NO_SPEECH_DETECTED 등
- 순수 무음과 저잡음 10초는 9개 실행 모두 텍스트 0자, NO_SPEECH였다. CI 실제 파이프라인에서도 4초 무음이 NO_SPEECH로 저장되고 세그먼트는 0개였다.

## 13. Hallucination 의심 처리

- 근거: avg_logprob < −1.0, no_speech_prob > 0.6, compression_ratio > 2.4 또는 3어절 3회 반복, 무음 구간을 가로지르는 세그먼트
- 모든 Hallucination을 탐지한다고 주장하지 않는다. 자동 삭제나 교정도 하지 않는다.
- 관찰 사례: tiny + Prompt의 반복 출력(strict CER 1.77), 10 dB 잡음에서 tiny 삽입 과다(CER 0.96)

## 14. 중요 표현 확인

- 범주: LATERALITY, NEGATION, NUMBER_OR_COUNT, PAIN, BODY_PART, TIME_OR_DATE, MEDICATION, POSSIBILITY
- 화면에 밑줄로 표시한다. 확정하려면 “중요 표현 확인” 체크가 필요하다. 이 표시는 오류 판정이 아니다.
- 평가(small 기본): 좌우 1/12, 부정 3/10, 숫자 2/13 오류. 예: “아니요.” → “안녕”, “세 번씩” → “새 번식”.

## 15. 수동 화자 지정

- THERAPIST / PATIENT / OTHER / UNKNOWN(기본)이다. Revision 유형 `SPEAKER_LABEL_UPDATE`로 남긴다.
- pyannote와 음성 생체 인식은 쓰지 않았고, 음량·음높이로 판단하지도 않는다.

## 16. Raw / Reviewed Transcript

- Raw 세그먼트는 DB 트리거 `transcript_segments_immutable`로 모든 UPDATE를 거부한다(통합 테스트 05).
- 다시 전사하면 새 Transcript(version + 1)가 생긴다.
- Reviewed 전사는 Raw 위에 Revision을 접어서 만든다. AI 원문과 수정본을 함께 보여 준다.

## 17. Transcript Revision

- 바뀐 세그먼트만 저장한다. `baseRevision`이 다르면 409 `REVISION_CONFLICT`다.
- 각 Revision에 parentRevisionId, 수정자, 사유가 남는다(통합 테스트 10, E2E 14b).

## 18. 치료사 검토

- 담당 치료사만 확정할 수 있다. 확정하면 같은 녹음의 이전 확정본은 SUPERSEDED가 된다.
- 환자 화면에 자동 공개하지 않는다. 미확정 전사는 STEP 15 입력으로 쓸 수 없다(409).

## 19. FastAPI STT Engine

- `app/engines/speech_transcription.py`, `app/speech/*`
- 내부 API는 기존 `/internal/v1/analysis/execute`를 쓴다(`transcriptionInput` + `inputFile` 참조). 저장소에서 바이트를 읽고 SHA-256을 검증한다.
- 오류: `AUDIO_INVALID`(422, 재시도 안 함), 모델 오류 코드 7종(문서 108)
- Metric 8종(내용 없음)

## 20. NestJS 및 BullMQ

- speech Queue `${queue}-speech`, 동시성 1
- Timeout: `min(900초, 60초 + 3 × 음성 길이)`, 정수 ms(§39)
- 저장 직전 동의 4종, 담당 관계, 삭제 요청을 `FOR SHARE`로 재검증한다. 취소되었거나 attempt가 바뀌면 결과를 저장하지 않는다.
- 동의 철회나 녹음 삭제 시 작업 취소를 요청한다.
- 한계: CTranslate2 네이티브 추론은 즉시 멈추지 않는다(결과는 버린다).

## 21. 데이터베이스 변경 사항

- Migration 2개: `20270105010000_step14_enum_values`, `20270105010100_step14_consultation_transcription`
- 새 테이블 2개(consultation_recordings, transcript_revisions), enum 2개, 기존 3개 테이블에 열 추가, CHECK 6개, 트리거 1개
- 음성 바이트는 DB에 없다. 데이터 손실이 없고, drift 검사 결과는 비어 있다(CI `db:drift` 성공). 문서 111.

## 22. API

15개 엔드포인트(문서 111 표). 권한이 없으면 404이고, 감사 Action 9종을 남긴다(메타데이터만).

## 23. Frontend 구현

- `/therapist/consultations`(환자 선택), `/therapist/patients/[id]/consultations`(목록·생성), `/therapist/patients/[id]/consultations/[consultationId]`(녹음·전사·편집기)
- `/patient/settings`의 음성 동의 패널
- 녹음 상태 머신 `use-audio-recorder.ts`, 실제 파형 `waveform.tsx`, XHR 업로드 진행률, 전사 편집기(Seek·현재 세그먼트 강조·수정·화자·충돌 안내·확정)

## 24. 모델별 비교 결과

| 모델 | test CER(norm) | WER | dev CER | RTF | 적재 | 최대 RSS |
|---|---:|---:|---:|---:|---:|---:|
| tiny | 0.1933 | 0.3812 | 0.1632 | 0.274 | 0.19 s | 294 MB |
| base | 0.1126 | 0.2313 | 0.0669 | 0.206 | 0.35 s | 347 MB |
| small | 0.1008 | 0.2062 | 0.0502 | 0.624 | 0.94 s | 693 MB |
| small + 용어 Prompt | 0.0706 | 0.1750 | 0.0293 | 0.723 | — | 659 MB |

- 용어 Prompt는 small에서만 개선되었고 base와 tiny에서는 악화되었다. 그래서 기본값은 끔이다.
- VAD 끔은 텍스트가 같았다. 문서 112.

## 25. 실제 CER / WER

- 직접 구현한 Levenshtein을 jiwer로 교차 검증했다. micro(주)와 macro(보조)를 쓰고, 1.0을 넘어도 잘라내지 않는다.
- 정규화 4단계를 모두 공개했다. 의미가 다른 말(좌우·있다/없다)은 합치지 않는다.
- small 기본, test 기준: strict 0.1011, normalized 0.1008, 공백 무시 0.1102, 숫자 정규화 0.0819, WER 0.2062

## 26. 중요 용어 및 숫자 평가

| 모델·설정 | 좌우 | 부정 | 숫자 | 용어 인식 |
|---|---:|---:|---:|---:|
| tiny | 2/12 | 3/10 | 4/13 | 21/36 |
| base | 1/12 | 2/10 | 2/13 | 29/36 |
| small | 1/12 | 3/10 | 2/13 | 31/36 |
| small + Prompt | 0/12 | 2/10 | 2/13 | 33/36 |

## 27. 실제 음성 Dataset 구성

- 실제 사람 음성 데이터셋은 **없다**. `remove-stt-ko-eval-v1`은 생성 음성 39문장(143.7초, FLAC 2.3 MB, 파일별 SHA-256)이다.
- 8개 범주, dev/test 사전 고정. 합성 변형은 B 잡음 10 dB, J 무음, K 누락, L 겹침이다.
- 정답은 TTS 입력 문장이며, 모델 출력에서 만들지 않았다.

## 28. 무음 평가

순수 무음과 저잡음 10초 샘플에서 가짜 문장 생성은 9개 실행 모두 0/2였다. 문장 앞뒤 무음과 6초 공백 3개의 CER은 small 0.0000, base 0.0143, tiny 0.0286이었다.

## 29. RTF 및 Latency

- 평가 세트 52개 항목(224.5초) 기본 설정 RTF: tiny 0.274, base 0.206, small 0.624
- tiny는 반복 출력과 fallback 때문에 base보다 느렸다.
- 긴 음성(32.2초)에서 small RTF는 0.318이었다.
- CI 실제 인프라(whisper-tiny, h01 3.07초, GitHub Runner):

  | 실행 | 큐 대기 | 생성→완료 | AI 서버 추론 | Worker 전체 | RTF |
  |---|---:|---:|---:|---:|---:|
  | 52716328267 | 72 ms | 994 ms | 803 ms | 906 ms | 0.242 |
  | 52719157130 | 67 ms | 889 ms | 693 ms | 808 ms | 0.203 |

  (`docs/assets/step14/ci/`, 생성 음성 1개 — 일반화하지 않음)

## 30. Memory Benchmark

최대 RSS(평가 Worker): tiny 294 MB, base 347 MB, small 693 MB. 용어 Prompt를 켜면 tiny 300 MB, base 434 MB, small 659 MB였다.

## 31. 기존 AI와 동시 처리 성능

| 시나리오 | 결과 |
|---|---|
| A 보행 분석 단독 | p50 70.2 / p95 92.1 ms |
| B STT 단독(small, 32.2초) | RTF 0.318 |
| C 동시(STT 구간 111회 집계) | 보행 p50 95.6 / p95 116.6 ms, STT RTF 0.328 |
| D STT 2개 동시 | RTF 0.367 / 0.367 |
| E 실시간 WebSocket + STT | NOT_RUN |

## 32. 보안 및 개인정보

- 외부 STT API가 없다. 모델은 공식 출처에서 체크섬을 검증해 받고, 런타임은 오프라인이다.
- 로그·Metric·감사 기록에 전사 원문과 음성이 없다(통합 테스트 13).
- ADMIN, 환자, 비담당 치료사는 404다(통합 테스트 02). 사전 서명 GET URL을 발급하지 않고, 재생은 서버 스트림이며 감사를 남긴다.
- 저장소 경로에는 서버 생성 ID만 쓴다. 비공개 버킷이다.
- 실제 환자 음성을 쓰지 않았다. `.env`는 Git에 넣지 않는다(`.env.example`에는 기본값만 있다).

## 33. Audio Retention 및 Deletion

- `audioRetentionUntil`(기본 30일)은 개발 기본값이며 **법정 보관 기간이 아니다**.
- 삭제 순서: 접근 차단 → 작업 취소 → 객체 삭제 → DB → 감사. 유지보수 배치가 만료되었거나 삭제 요청된 음성을 지운다.
- 버전 관리나 백업 사본의 즉시 삭제는 보장하지 않는다(CI 파이프라인 E2E에서 삭제 후 객체 head 실패를 확인).

## 34. 단위 및 통합 테스트

| 영역 | 결과 |
|---|---|
| AI 서버 pytest(전체) | 554 passed, 2 skipped(로컬: torch 없음, mp3 인코더 없음). CI는 실제 모델 테스트 skip 금지(`STT_REAL_MODEL_REQUIRED=1`) |
| STT 단위 | 23개(audio 5, postprocess 7, evaluation 7, registry 4) |
| shared-types | 249 passed |
| Backend 단위 | 253 passed, 10 skipped |
| 상담 통합(실제 PostgreSQL) | 13/13 |
| 회귀(로컬) | database 48, auth 94, rehab 76, pipeline-db 44, pose 107, live 30(+6 skip, Redis 필요) 모두 통과 |
| Frontend | 154 passed(상담 5 포함), tsc·eslint 통과 |

## 35. 실제 Whisper Inference Test

`tests/integration/test_stt_real_model.py`(5개)
- 한국어 전사, 세그먼트·단어, 출처 메타데이터
- 무음 → NO_SPEECH
- VAD 원본 시간축
- 짧은 응답 유지
- 내부 API 끝까지(실제 모델)

로컬과 CI(whisper-tiny) 모두 통과했다.

## 36. Browser E2E

| 테스트 | 로컬(Edge) | CI(Chromium) |
|---|---|---|
| 14a 동의 없음 → 녹음 불가, 마이크 미요청 | 통과 | 통과 |
| 14b 가짜 마이크(한국어 TTS) 녹음 → 일시정지·재개 → RustFS 업로드 → 실제 Whisper → 편집기 → Seek → 수정·화자 → 확정 → STEP 15 입력 | BLOCKED(로컬 Redis·RustFS 없음) | **통과**(52719157130) |
| 기존 desktop 6개 | 통과 | — |

### CI 화면(`docs/assets/step14/screenshots/`, 실행 52719157130)

| 파일 | 내용 |
|---|---|
| step14-01-consent-required.png | 음성 동의 없음 → 녹음 시작 비활성, 마이크 미요청 |
| step14-02-recording-waveform.png | 가짜 마이크 입력의 실제 파형·입력 레벨(−22 dBFS), 일시정지·종료 버튼 |
| step14-03-stt-status.png | 업로드 후 녹음 목록의 서버 처리 단계(가상 진행률 없음) |
| step14-04-transcript-editor.png | whisper-tiny 실제 출력 세그먼트 3개, 중요 표현 밑줄·범주(표시 8건), 화자 “미지정” |
| step14-05-speaker-and-revision.png | 첫 세그먼트 수정·화자 “치료사” → “수정됨”, Revision 1, AI 원문 보존 |
| step14-06-finalized.png | 확정됨, Revision 2, 이력 2건(수정 + 확정), 수정 불가 안내 |

CI 화면에서 관찰한 실제 결과(정답은 TTS 입력 문장):
- 세그먼트 1: “오늘은 왼쪽 어깨 **상대를** 확인했습니다.” — 정답 “상태를”과 한 글자 다름(tiny). 치료사 수정으로 고쳤고, AI 원문은 그대로 남았다.
- 세그먼트 2: “아니라 다섯 번 했습니다.” — 정답 앞부분 “열 번이”가 빠졌다. E2E가 이 구간에서 일시정지·재개를 했기 때문으로 보인다. 숫자·부정 표현이 빠진 사례이며, 중요 표현 확인이 필요한 이유다.
- 세그먼트 3: Chromium이 가짜 마이크 파일(9초)을 반복 재생해서 같은 첫 문장이 녹음(11초) 끝에 다시 들어갔다. 모델이 지어낸 내용이 아니다.
- 전체 페이지 캡처라서 고정 사이드바·헤더가 화면 중간에 겹쳐 찍혔다(캡처 방식의 현상).

## 37. 실제 인프라 E2E

`test/pipeline/08-transcription-pipeline.pipeline-spec.ts`(CI): PostgreSQL, Redis(speech Queue), FastAPI(faster-whisper tiny), RustFS로 다음을 확인한다.
- FLAC 업로드 → 실제 전사 → Raw 저장
- Revision → 확정 → STEP 15
- 무음 → NO_SPEECH
- MIME 위장 거부 → 삭제 후 객체 제거

CI 52716328267부터 모두 통과했다.

## 38. GitHub Actions

| 실행 | 결과 | 내용 |
|---|---|---|
| 52714667448 (`a006a89`) | 6/8 | pipeline-e2e·pose-e2e 실패 — Timeout 소수 → WORKER_ERROR(§39-1) |
| 52716328267 (`4f3c915`) | 7/8 | pose-e2e 14b 실패 — 배지 testid 미전달(§39-2). **AI Pipeline E2E 통과** |
| 52717674210 (`6c581af`) | 7/8 | pose-e2e 14b 마지막 단계 실패 — 목록 순서 의존(§39-3). 녹음부터 확정까지 통과 |
| **52719157130** (`687563a`) | **8/8 성공** | 14a·14b 브라우저 E2E, 실제 인프라 STT 파이프라인, 실제 모델 pytest, 기존 CV·STEP 13 실시간·Docker 모두 통과 |

CI 변경 사항:
- 트리거에 `step14` 추가
- Backend에 `test:consultation` 추가
- AI Server·pipeline-e2e·pose-e2e에 STT 의존성과 whisper-tiny(체크섬) 설치
- `STT_REAL_MODEL_REQUIRED=1`
- `--project=consultation`
- 버킷 CORS
- `stt-pipeline-timings` artifact

## 39. 실제 발견한 문제 및 해결

1. **STT Timeout 소수 → WORKER_ERROR**
   - 현상: 파일 크기로 추정한 길이 때문에 Timeout이 소수가 되었다. Node `AbortSignal.timeout`이 정수가 아니면 `ERR_OUT_OF_RANGE`를 던져, FastAPI 호출 전에 재시도·실패했다.
   - 놓친 이유: 로컬 통합 테스트가 AI 테스트 더블을 써서 이 경로가 실행되지 않았다.
   - 해결: Timeout을 올림해 정수로 만들고 회귀 테스트를 추가했다(`4f3c915`).
2. **공용 `Badge`가 `data-testid`를 DOM에 전달하지 않음**
   - TS는 `data-*` 속성을 검사하지 않아 컴파일 단계에서 드러나지 않았다.
   - 해결: span으로 감쌌다. 공용 컴포넌트는 바꾸지 않았다(`6c581af`).
3. **E2E가 상담 목록 첫 항목에 의존**
   - 해결: 현재 화면 URL의 상담 ID로 조회하게 했다(`687563a`).
4. **디코딩 비결정성**
   - 현상: temperature fallback 샘플링 때문에 tiny CER이 실행마다 0.195 / 0.1815로 달랐다.
   - 해결: CTranslate2 seed를 고정하고 decodingConfig에 기록했다. 다시 측정한 정확도가 일치했다.
5. **small + VAD가 6초 공백 양쪽 발화를 한 세그먼트로 합침**(onset 오차 9.7초)
   - 해결: `TIMESTAMP_UNCERTAIN` Flag를 추가했다. 경계는 바꾸지 않았다.
6. **성능 측정 오염**
   - 현상: 첫 벤치마크가 백엔드 테스트와 겹쳤다.
   - 해결: 다른 작업이 없을 때 다시 측정했다(문서 113).
7. **자원 격리 측정 구간 불일치**
   - 현상: C에서 보행 측정 창(25초)과 STT 실행(10초)이 일부만 겹쳤다.
   - 해결: STT 실행 구간 안의 호출만 집계했다.
8. **E2E 가짜 마이크 WAV가 `*.wav` 무시 규칙에 걸림**
   - 해결: 그 파일 하나만 예외로 두었다(생성 음성, 288 KB).
9. **그래프 정정**
   - test CER 제목이 “변형 포함”으로 잘못되어 있었고, 미실행 시나리오가 0으로 그려졌다. 둘 다 고쳤다.
10. **계약 Fixture 규칙**
    - 현상: `TranscriptionInput`의 valid/invalid Fixture가 없어 계약 테스트가 실패했다.
    - 해결: 둘 다 추가했다.

## 40. 생성 및 수정 파일

- 신규 123개, 수정 40개(main 대비, 평가 음성 39개와 실행 JSON 포함)
- AI 서버: `app/speech/*`(12), `app/engines/speech_transcription.py`, `app/schemas/transcription.py`, `requirements-stt.{in,txt}`, `scripts/{stt_evaluate,stt_resource,export_stt_fixture}.py`, `evaluation/stt/*`, 테스트 5개 파일. 수정: config, exceptions, metrics, engines/base·registry, schemas/internal, services/inference, 기존 테스트 2개
- Backend: `src/consultations/*`(5), Migration 2개, `test/consultation/*`, `test/pipeline/08-*`, `vitest.config.consult.ts`. 수정: schema.prisma, ai-jobs, app.module, config 2개, consents, files 2개, ai-integration(+spec), validator, outbox, setup-app, worker 3개, DB 테스트 2개, package.json
- Frontend: `src/features/consultations/*`(8), 페이지 2개, `tests/consultations.test.ts`, `e2e/consultation.spec.ts`, `e2e/assets/consultation-ko-tts.wav`. 수정: playwright.config, 페이지 2개
- shared-types: `src/transcription.ts`, Fixture 3개, 테스트 1개. 수정: analysis-contract, enums, index, 계약 스키마·테스트
- 루트: `scripts/{setup-stt-models.mjs, stt-models.manifest.json, step14_plots.py}`, ci.yml, .gitignore, package.json, README, `.env.example` 2개
- 문서 105–114, `docs/assets/step14/{charts, evaluation, ci, screenshots}`

## 41. 알려진 제한사항

- 실제 사람·환자 음성, 사투리, 잔향, 여러 화자, 말 겹침 성능은 미검증이다(겹침은 분리하지 못함을 확인).
- GPU, medium/large, 15분 실제 길이 녹음의 성능은 미측정이다.
- 시나리오 E(실시간 WebSocket + STT)는 미실행이다.
- 자동 화자 분리가 없다. 진행률이 없다(Whisper가 제공하지 않음).
- 네이티브 추론은 즉시 중단할 수 없다.
- 보관 기간은 개발 기본값이고, 백업·버전 관리 사본 삭제는 보장하지 않는다.
- 짧은 응답(“아니요”)과 숫자에 오류가 있었다. 치료사 검토가 필수다.
- CI 브라우저 E2E에서 일시정지·재개 직후 구간의 앞 단어(“열 번이”)가 전사에서 빠진 사례를 관찰했다(원인은 추정 — 일시정지 경계의 청크 처리 또는 tiny 모델 한계, 별도 검증하지 않음).
- MP3 인코딩 테스트는 로컬 PyAV 빌드에 libmp3lame이 없어 skip했다(디코딩은 허용).

## 42. STEP 15 연동 준비

- `GET /transcriptions/:id/reviewed-input` → `ReviewedConsultationTranscriptInput`(FINALIZED만, ID 참조만, 확정 세그먼트, 출처 모델, 품질 요약)
- shared-types에 타입을 고정했다. 미확정이면 409다(통합 테스트 11, E2E 14b).
- LLM은 호출하지 않았다.

## 43. 사용자 직접 실행 방법

```bash
yarn install && yarn build:shared && yarn db:generate
yarn workspace @remove/backend db:migrate:deploy      # 데이터 보존 적용
yarn setup:stt-models                                 # whisper-small (또는 --models whisper-tiny)
cd apps/ai-server && pip install -r requirements.txt -r requirements-stt.txt && uvicorn app.main:app --port 8000
yarn workspace @remove/backend start:dev              # API
yarn dev:worker                                       # Worker(Redis·Object Storage 필요)
yarn workspace @remove/frontend dev
```

- 환자 로그인 → 설정 → 음성 동의 4종
- 치료사 로그인 → 상담 → 환자 선택 → 상담 생성 → 참여자 확인 → 녹음 → 업로드 → 전사 요청 → 검토·수정·확정
- 평가: `cd apps/ai-server && python scripts/stt_evaluate.py --configs default,novad,prompt && python ../../scripts/step14_plots.py`

## 44. 포트폴리오 기술 어필 포인트

- 외부 API 없이 **자체 서버 Whisper 추론**: 모델 Revision과 SHA-256 고정, 오프라인 런타임, CPU int8
- **측정에 기반한 모델 선택**: 큰 모델이나 Prompt가 항상 낫지 않다는 것을 dev/test 분리 평가로 보였다(base Prompt 악화, small Prompt 개선, tiny 반복 출력으로 RTF 역전).
- **의료 맥락의 안전 설계**: 초안·검토·확정, 중요 표현 표시(자동 교정 없음), Raw 불변(DB 트리거), 낙관적 동시성 Revision
- **분산 작업 신뢰성**: speech Queue 분리, 저장 직전 재검증(FOR SHARE), Fencing, 늦은 결과 폐기, 정수 Timeout 버그를 실제 CI에서 찾아 고침
- **개인정보**: 목적별 동의 4종, 서버 경유 재생, 로그 무내용 테스트, 보관·삭제 파이프라인
- **정직한 평가**: 생성 음성 한계 명시, 정규화 공개, 실패 사례 공개, 재현 가능한 seed

## 45. 최종 완료 상태

**COMPLETED_PARTIALLY_VERIFIED** — 기능과 실제 추론·인프라·브라우저 경로는 검증했다. 실제 사람 음성 정확도, GPU, 시나리오 E는 미검증이다. main Merge는 사용자 승인 후에만 한다.
