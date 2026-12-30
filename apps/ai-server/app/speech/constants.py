"""STT 엔진 상수·기본 설정(버전 관리 대상). 임계값은 신호 관찰용 기술 기본값이며 의료 기준이 아니다."""

from __future__ import annotations

ENGINE_NAME = "consultation-transcription"
ENGINE_VERSION = "1.0.0"
PREPROCESSING_VERSION = "1.0.0"
SCHEMA_VERSION = "1.0"

TARGET_SAMPLE_RATE = 16000
# PyAV가 실제로 디코딩해 확인한 컨테이너(format.name 기준, ffmpeg 표기)와 오디오 코덱만 허용
ALLOWED_CONTAINERS = {
    "matroska,webm": {"opus", "vorbis"},
    "ogg": {"opus", "vorbis", "flac"},
    "wav": {"pcm_s16le", "pcm_s24le", "pcm_s32le", "pcm_f32le", "pcm_u8"},
    "mp3": {"mp3", "mp3float"},
    "mov,mp4,m4a,3gp,3g2,mj2": {"aac"},
    "flac": {"flac"},
}

# 신호 품질 관찰 임계값(평가 데이터·기술 판단으로 정한 초기값)
CLIP_LEVEL = 0.999  # |x| >= 0.999 를 포화 샘플로 본다
LOW_RMS_DBFS = -45.0  # 전체 RMS가 이보다 낮으면 LOW_AUDIO_LEVEL
CLIPPING_RATIO_MAX = 0.01
SILENCE_FRAME_MS = 30
SILENCE_FRAME_DBFS = -50.0
LOW_SPEECH_COVERAGE = 0.15  # VAD 음성 비율이 이보다 낮으면(무음 아님) LOW_SPEECH_COVERAGE
MIN_AUDIO_MS = 300  # 이보다 짧으면 INSUFFICIENT_AUDIO

# 모델 출력 기반 의심 Flag(Whisper 논문·faster-whisper 기본 임계값을 참고한 초기값)
NO_SPEECH_PROB_HIGH = 0.6
AVG_LOGPROB_LOW = -1.0
COMPRESSION_RATIO_HIGH = 2.4
REPEAT_NGRAM = 3  # 같은 3어절 이상 묶음이 3회 이상 반복되면 REPETITION_SUSPECTED
REPEAT_COUNT = 3
TIMESTAMP_TOLERANCE_MS = 500
LANGUAGE_PROB_LOW = 0.5

SEGMENT_FLAGS = (
    "LOW_MODEL_SCORE",
    "NO_SPEECH_PROBABILITY_HIGH",
    "REPETITION_SUSPECTED",
    "TIMESTAMP_UNCERTAIN",
    "CRITICAL_TERM_REVIEW_REQUIRED",
)
TRANSCRIPT_FLAGS = (
    "NO_SPEECH_DETECTED",
    "LOW_AUDIO_LEVEL",
    "EXCESSIVE_CLIPPING",
    "LOW_SPEECH_COVERAGE",
    "LOW_MODEL_SCORE",
    "REPETITION_SUSPECTED",
    "TIMESTAMP_UNCERTAIN",
    "LANGUAGE_UNCERTAIN",
    "CRITICAL_TERM_REVIEW_REQUIRED",
    "INSUFFICIENT_AUDIO",
)
QUALITY_STATUSES = (
    "VALID",
    "REVIEW_REQUIRED",
    "LOW_QUALITY",
    "NO_SPEECH",
    "INSUFFICIENT_AUDIO",
    "TRANSCRIPTION_FAILED",
)
