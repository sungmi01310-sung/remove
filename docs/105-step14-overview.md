# 105. STEP 14 개요 — Whisper 음성 인식(STT) & 치료 상담 전사

## 목적

치료사와 환자가 동의한 상담을 브라우저에서 녹음하고, 우리 서버의 **faster-whisper(CTranslate2, CPU int8)** 로 한국어 전사 초안을 만든다. 초안은 치료사가 검토·수정·확정한다.
- 녹음: 브라우저 MediaRecorder(일시정지·재개). 파형은 Web Audio의 실제 입력 신호로 그린다.
- 업로드: 기존 STEP 07 업로드 흐름(서버 생성 키 → 사전 서명 PUT → 서버 검증)을 재사용한다.
- 전처리: 서버가 PyAV로 컨테이너·코덱을 직접 검사한다. 이어서 16 kHz mono float32 변환, 신호 품질 지표, Silero VAD 순으로 처리한다.
- 전사: 세그먼트·단어 Timestamp, 품질 Flag(무음·저품질·반복·Hallucination 의심), 중요 표현 표시를 만든다. 화자는 수동 지정이며 기본값은 `UNKNOWN`이다.
- 검토: Raw 전사는 바꿀 수 없다. 치료사 수정은 Revision으로 쌓는다(낙관적 동시성). 확정한 전사만 STEP 15 입력 Contract로 내보낸다.

Whisper는 **OpenAI가 공개한 사전 학습 모델**이다. 이 프로젝트에서 학습시킨 모델이 아니다. STEP 11에서 직접 학습한 운동 분류 모델과 구분한다.

## 의료 안전 범위

- 전사 결과는 **초안(draft)** 이다. 모든 결과에 `reviewRequired: true`와 `draft: true`가 붙는다. 치료사 확정 없이 기록이 확정되지 않는다.
- 다음은 **구현하지 않았다**:
  - Whisper 출력만으로 하는 진단, 환자 상태 자동 판단, 처방, 재활 계획 변경
  - 자동 기록 확정, 환자 화면 자동 공개
- 모델이 인식하지 못한 내용을 복원하거나 채워 넣지 않는다. 자동 교정도 하지 않는다.
  - 중요 표현(좌우·부정·숫자·통증 등) 표시는 "확인이 필요한 위치"라는 뜻일 뿐이다. 오류 판정이 아니다.
- Hallucination 의심 Flag는 알고리즘으로 계산 가능한 신호만 쓴다. 근거는 no_speech_prob, avg_logprob, compression_ratio, 반복 n-gram, 무음 구간을 가로지르는 세그먼트다. 이것으로 모든 Hallucination을 잡는다고 주장하지 않는다.
- `probability`(단어 확률)는 정확도나 신뢰도가 아니다. 화면에도 그렇게 표시한다.
- 화자 분리 모델(pyannote 등)과 음성 생체 인식은 쓰지 않는다. 음량·음높이로 화자나 감정을 판단하지 않는다.

## 개인정보 원칙

- 외부 STT API를 쓰지 않는다. 모델 파일은 HF 공식 저장소(Systran)에서 Revision을 고정해 내려받고, 파일별 SHA-256을 검증한다. 추론은 우리 서버에서만 한다.
- 음성 바이트는 PostgreSQL에 넣지 않는다. 비공개 Object Storage에 두며, 경로에는 서버 생성 ID만 쓴다.
- 로그·Metric·감사 기록에는 전사 텍스트와 음성 내용을 남기지 않는다. 코드·개수·시간만 남긴다.
- ADMIN은 음성을 재생할 수 없고 전사를 읽을 수 없다. 담당 치료사(THERAPIST + 담당 관계)만 가능하다.
- 동의는 기존 A–F와 따로 있는 4종이다. 녹음·업로드·작업 생성·저장·재생·전사 열람마다 필요한 동의를 서버가 확인한다(문서 107).
- 실제 환자 음성은 쓰지 않았다. 평가 음성은 모두 Windows TTS로 만든 **생성 음성**(`GENERATED_TEST_AUDIO`)이다.

## Branch 상황

- `step14`는 STEP 13을 main에 fast-forward한 뒤의 main(`8411ad8`)에서 만들었다.
- main 직접 Push, Force Push, Merge는 하지 않았다. STEP 13 상태(COMPLETED_PARTIALLY_VERIFIED)도 바꾸지 않았다.

## 산출물 지도

| 문서 | 내용 |
|---|---|
| [106](106-speech-to-text-architecture.md) | 전체 아키텍처, Sequence, Queue 분리, Timeout, 취소·Fencing |
| [107](107-audio-recording-and-consent.md) | 브라우저 녹음, 동의 4종, 업로드 검증, 보관·삭제 |
| [108](108-whisper-model-registry.md) | 모델 Registry, Revision·SHA-256, 설치 스크립트, 라이선스 |
| [109](109-audio-preprocessing-and-vad.md) | PyAV 디코딩, 품질 지표, VAD, 거부 코드 |
| [110](110-transcription-workflow.md) | 디코딩 설정, 후처리 Flag, 중요 표현, Raw/Reviewed, Revision, 확정, STEP 15 Contract |
| [111](111-stt-api-and-data-model.md) | REST API, DB 변경, Migration, 화면 |
| [112](112-stt-evaluation.md) | CER/WER, 중요 용어·숫자·좌우·부정, 무음, Timestamp 평가 |
| [113](113-stt-performance-benchmark.md) | RTF, Latency, Memory, 기존 AI와 동시 처리 |
| [114](114-step14-development-result.md) | 최종 결과, CI |
