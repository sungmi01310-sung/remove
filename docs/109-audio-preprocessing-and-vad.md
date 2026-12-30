# 109. 음성 전처리·품질 지표·VAD

구현은 `apps/ai-server/app/speech/audio.py`와 `quality.py`에 있다. 전처리 버전은 `PREPROCESSING_VERSION 1.0.0`이다.

## 디코딩과 검증(`probe_and_decode`)

- 바이트를 메모리(BytesIO)에서 PyAV로 연다. 임시 파일을 만들지 않고, 파일 이름으로 셸 명령을 만들지도 않는다.
- 확장자와 MIME은 쓰지 않는다. PyAV가 실제로 인식한 `format.name`과 오디오 코덱이 허용 목록에 있어야 한다.

| 컨테이너(ffmpeg format.name) | 허용 코덱 |
|---|---|
| `matroska,webm` | opus, vorbis |
| `ogg` | opus, vorbis, flac |
| `wav` | pcm_s16le, pcm_s24le, pcm_s32le, pcm_f32le, pcm_u8 |
| `mp3` | mp3, mp3float |
| `mov,mp4,m4a,3gp,3g2,mj2` | aac |
| `flac` | flac |

| 거부 코드 | 조건 |
|---|---|
| `AUDIO_EMPTY` | 0 바이트 |
| `AUDIO_TOO_LARGE` | `AI_STT_MAX_AUDIO_BYTES`(기본 50 MiB) 초과 |
| `AUDIO_DECODE_FAILED` | 컨테이너를 열 수 없거나 디코딩 실패 |
| `AUDIO_HAS_VIDEO_STREAM` | 영상 스트림이 있음(영상 파일을 음성으로 올린 경우) |
| `AUDIO_NO_AUDIO_STREAM` / `AUDIO_MULTIPLE_STREAMS` | 오디오 스트림이 0개 또는 2개 이상 |
| `AUDIO_FORMAT_UNSUPPORTED` | 허용 목록에 없는 컨테이너·코덱 |
| `AUDIO_TOO_LONG` | 선언 길이 또는 **실제 디코딩 샘플 수**가 `AI_STT_MAX_DURATION_SECONDS`(기본 900초) 초과. 선언 길이를 속여도 샘플 수 상한에서 멈춘다 |
| `AUDIO_NO_SAMPLES` | 디코딩 결과 샘플 없음 |

- 거부 코드는 API에서 `AUDIO_INVALID`(422, 재시도 안 함)로 바뀐다. 로그와 Metric(`ai_stt_audio_validation_rejections_total{reason}`)에는 코드만 남는다.

## 리샘플링

- `av.AudioResampler(format="flt", layout="mono", rate=16000)`로 한 번만 변환한다(Whisper 입력 규격).
- 원본이 이미 16 kHz mono여도 같은 경로를 지나지만, 별도의 추가 리샘플링은 하지 않는다.
- 검증되지 않은 잡음 제거, 음량 정규화, 대역 필터는 **적용하지 않았다**. 인식률 개선을 입증하지 못한 처리는 넣지 않는다.

## 신호 품질 지표(`signal_metrics`)

| 지표 | 정의 |
|---|---|
| `rms`, `rmsDbfs` | 전체 RMS, 20·log10(rms) |
| `peak` | 최대 절댓값 |
| `clippingRatio` | \|x\| ≥ 0.999인 샘플 비율 |
| `silenceRatio` | 30 ms 프레임 중 RMS < −50 dBFS인 프레임 비율 |
| `sampleCount` | 16 kHz 기준 샘플 수 |

- 이 지표는 신호를 관찰한 값이다. 의료 판단이나 화자·감정 판단에는 쓰지 않는다.
- 임계값(−45 dBFS, 1 %, 15 %, 300 ms)은 기술 초기값이다. 평가 데이터로 동작만 확인했다.

## VAD(Silero, faster-whisper 내장 ONNX)

- `VadConfig`: threshold 0.5, min_speech 0 ms, max_speech 30 s, min_silence 1000 ms, speech_pad 400 ms
- 같은 설정을 두 곳에 쓴다.
  1. `speech_segments()`로 음성 구간과 길이(`speechDurationMs`, `vadSegments`)를 계산한다.
  2. Whisper `vad_filter=True`로 음성 구간만 디코딩한다. faster-whisper가 Timestamp를 원본 시간축으로 되돌리며, 이는 단위 테스트로 확인했다. Timestamp를 우리가 다시 배열하지는 않는다.
- VAD가 음성을 찾지 못하면 Whisper가 빈 결과를 내고, 상태는 `NO_SPEECH`가 된다. 무음에서 문장을 지어내지 않는지는 평가 J 세트로 확인했다(문서 112).
- 무음 구간 Flag: 평가에서 whisper-small이 6초 무음 양쪽의 발화를 한 세그먼트로 합친 사례를 관찰했다(onset MAE 2581 ms).
  - 그래서 2초 이상인 VAD 무음 구간을 통째로 품은 세그먼트에는 `TIMESTAMP_UNCERTAIN`을 붙인다(`flag_segments_spanning_silence`).
  - 세그먼트 경계를 고치지는 않는다.

## 품질 상태(`assess`)

| 상태 | 조건 |
|---|---|
| `INSUFFICIENT_AUDIO` | 음성 길이 < 300 ms |
| `NO_SPEECH` | VAD 음성 0 또는 텍스트가 있는 세그먼트 없음 |
| `LOW_QUALITY` | LOW_AUDIO_LEVEL, EXCESSIVE_CLIPPING, REPETITION_SUSPECTED 중 하나, 또는 세그먼트 절반 이상이 LOW_MODEL_SCORE |
| `REVIEW_REQUIRED` | CRITICAL_TERM_REVIEW_REQUIRED 외의 Flag가 있음 |
| `VALID` | 위에 해당 없음. 그래도 `reviewRequired: true`이며 **정확성을 보장하지 않는다** |
