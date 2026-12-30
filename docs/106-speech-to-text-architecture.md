# 106. 음성 인식(STT) 아키텍처

## 구성 요소

| 계층 | 구현 | 역할 |
|---|---|---|
| 브라우저 | `apps/frontend/src/features/consultations/` | 동의 확인, 참여자 확인, MediaRecorder 녹음, 실제 입력 파형, SHA-256 계산, 사전 서명 PUT(진행률은 XHR upload 이벤트의 실제 바이트), 전사 검토 화면 |
| NestJS API | `apps/backend/src/consultations/` | 상담·녹음·전사 REST, 권한(담당 관계)·동의 확인, 업로드 검증(기존 FilesService), 전사 작업 생성, Revision·확정, STEP 15 입력 Contract |
| Outbox → BullMQ | `outbox.publisher.ts`, `worker-runtime.ts` | `TRANSCRIPTION` 작업은 **별도 Queue `${queue}-speech`** 로 발행한다. Worker 동시성은 `AI_SPEECH_WORKER_CONCURRENCY`(기본 1) |
| Worker | `analysis.processor.ts` | 사전 검사 → FastAPI 호출(STT 전용 Timeout) → 응답 런타임 검증 → 저장 직전 재검증(동의·담당 관계·삭제 요청) → Transcript·세그먼트 저장 |
| FastAPI | `apps/ai-server/app/engines/speech_transcription.py`, `app/speech/` | 엔진 `consultation-transcription`(job type `TRANSCRIPTION`). 저장소에서 음성 바이트 읽기(크기 제한) → 디코딩·검증 → 품질 지표 → VAD → faster-whisper → 후처리 |
| 저장소 | RustFS(S3 호환, 비공개 버킷) | 원본 음성. 서버 생성 키만 사용 |
| PostgreSQL | Consultation, ConsultationRecording, Transcript, TranscriptSegment, TranscriptRevision | 텍스트·메타데이터. 음성 바이트는 없음 |

## 처리 순서

```mermaid
sequenceDiagram
  participant B as 브라우저(치료사)
  participant N as NestJS
  participant S as RustFS
  participant Q as Outbox/BullMQ(speech)
  participant W as Worker
  participant F as FastAPI(faster-whisper)
  B->>N: POST consultations/:id/recordings (동의 AUDIO_RECORDING·AUDIO_STORAGE 확인)
  B->>B: 사용자 클릭 후 getUserMedia({audio:true, video:false}) · MediaRecorder
  B->>N: POST consultation-recordings/:id/upload (mime·크기·SHA-256·길이)
  N-->>B: 사전 서명 PUT URL(staging, 서버 생성 키)
  B->>S: PUT 음성 파일
  B->>N: POST .../finalize → 크기·SHA-256·magic bytes 검증 → UPLOADED
  B->>N: POST .../transcriptions (동의 4종) → AIJob TRANSCRIPTION + Outbox
  Q->>W: speech Queue 전달
  W->>F: POST /internal/v1/analysis/execute (transcriptionInput, inputFile 참조)
  F->>S: 음성 바이트 읽기(최대 크기 제한)
  F->>F: PyAV 검증·16 kHz mono · 품질 지표 · Silero VAD · Whisper · 후처리
  F-->>W: SpeechTranscriptionOutput(초안)
  W->>W: 응답 검증 → 저장 직전 동의·담당 관계·삭제 요청 재확인(FOR SHARE)
  W->>N: (DB) Transcript v+1 REVIEW_REQUIRED · 세그먼트 · 녹음 REVIEW_REQUIRED
  B->>N: GET transcriptions/:id → 검토·Revision·확정
```

## Queue 분리와 자원

- STT는 오디오 길이에 비례해 오래 걸린다(CPU에서 RTF 0.2–0.6, 문서 113). 기존 자세·운동·보행 분석 Queue를 막지 않도록 Queue와 Worker를 나눴다.
- FastAPI도 STT 전용 Semaphore(`AI_STT_MAX_CONCURRENCY`, 기본 1)와 CPU 스레드 수(`AI_STT_CPU_THREADS`, 기본 2)를 쓴다. 기하 분석 엔진의 동시성 제한과 별개다.
- 모델은 프로세스 안에서 한 번만 적재해 Cache한다(Lock으로 중복 적재 방지). 첫 요청은 cold start로 기록한다(`modelColdStart`).

## Timeout

- 전역 Timeout을 무제한으로 두지 않는다.
- Worker → FastAPI HTTP Timeout은 `min(AI_STT_TIMEOUT_SECONDS(기본 900초), 60초 + 3 × 음성 길이)`이다. 음성 길이는 클라이언트 길이와 파일 크기 추정값 중 큰 쪽이다(최대 녹음 시간으로 상한).
- FastAPI 내부 추론 Timeout은 `AI_STT_TIMEOUT_SECONDS`이다.
- 진행률은 꾸며 내지 않는다. Whisper는 진행률을 주지 않으므로 화면에는 상태(대기·처리 중·완료)만 보인다.

## 취소와 Fencing

- 동의 철회(음성 동의 중 하나)나 녹음 삭제가 일어나면 진행 중인 TRANSCRIPTION 작업을 `CANCEL_REQUESTED`로 바꾼다(`transcription-jobs.ts`).
- Worker는 Lease 갱신 시 취소를 감지하면 HTTP 요청을 Abort한다.
- 결과 저장은 `currentAttemptId`가 일치하고 취소되지 않았을 때만 한다. 늦게 도착한 결과는 저장하지 않는다(`ANALYSIS_LATE_RESULT_DISCARDED`).
- 저장 직전에 같은 트랜잭션에서 동의 4종, 요청 치료사의 담당 관계, 녹음 삭제 요청 여부를 `FOR SHARE`로 다시 확인한다. 하나라도 맞지 않으면 저장하지 않는다(`consent_revoked`, `care_assignment_ended` 등).
- **한계**: CTranslate2 네이티브 추론은 실행 중에 즉시 멈출 수 없다. HTTP가 끊겨도 FastAPI 안의 그 추론은 끝날 때까지 CPU를 쓸 수 있다. 결과는 버려진다.

## 기존 기능과의 경계

- 기존 CV(자세·운동·보행), STEP 13 WebSocket, 최종 분석 코드 경로는 바꾸지 않았다. 바꾼 공통 코드는 다음 세 곳뿐이다.
  - 응답 검증기의 키 추가
  - Outbox 발행에서 speech Queue 분기
  - Worker의 TRANSCRIPTION 분기
- STT 의존성(faster-whisper 등)은 `requirements-stt.txt`로 분리했다. 설치하지 않으면 TRANSCRIPTION 엔진만 `STT_RUNTIME_UNAVAILABLE`로 비활성화되고, 다른 엔진은 영향을 받지 않는다.
