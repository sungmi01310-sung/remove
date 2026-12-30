import type { CriticalCategory, RecordingStatus, SpeakerLabel, SttQualityStatus, TranscriptReviewStatus } from "@remove/shared-types";

export const RECORDING_STATUS_LABEL: Record<RecordingStatus, string> = {
  CREATED: "녹음 대기",
  UPLOADING: "업로드 중",
  UPLOADED: "업로드 완료",
  TRANSCRIBING: "AI 전사 진행",
  TRANSCRIBED: "전사 완료",
  REVIEW_REQUIRED: "전사 검토 필요",
  COMPLETED: "확정 완료",
  FAILED: "처리 실패",
  CANCELLED: "취소됨",
  DELETION_REQUESTED: "삭제 요청됨",
  DELETED: "삭제됨",
};
export const STAGE_LABEL = { QUEUED: "AI 분석 대기", TRANSCRIBING: "음성 변환 중(모델 준비 포함)", COMPLETED: "전사 완료", FAILED: "처리 실패", CANCELLED: "취소됨" } as const;
export const REVIEW_LABEL: Record<TranscriptReviewStatus, string> = {
  AI_GENERATED: "AI 생성(초안)",
  REVIEW_REQUIRED: "검토 필요(초안)",
  EDITING: "검토 중(초안)",
  REVIEWED: "검토됨",
  FINALIZED: "확정됨",
  SUPERSEDED: "대체됨",
};
export const QUALITY_LABEL: Record<SttQualityStatus, string> = {
  VALID: "신호 양호",
  REVIEW_REQUIRED: "확인 필요",
  LOW_QUALITY: "품질 낮음",
  NO_SPEECH: "음성 없음",
  INSUFFICIENT_AUDIO: "음성 부족",
  TRANSCRIPTION_FAILED: "전사 실패",
};
export const SPEAKER_LABEL: Record<SpeakerLabel, string> = { THERAPIST: "치료사", PATIENT: "환자", OTHER: "기타", UNKNOWN: "미지정" };
export const CRITICAL_LABEL: Record<CriticalCategory, string> = {
  LATERALITY: "좌우",
  NEGATION: "부정",
  NUMBER_OR_COUNT: "숫자·횟수",
  PAIN: "통증",
  BODY_PART: "신체 부위",
  TIME_OR_DATE: "시간·날짜",
  MEDICATION: "약물",
  POSSIBILITY: "가능 여부",
};
export const FLAG_LABEL: Record<string, string> = {
  NO_SPEECH_DETECTED: "음성 없음",
  LOW_AUDIO_LEVEL: "입력 레벨 낮음",
  EXCESSIVE_CLIPPING: "소리 포화",
  LOW_SPEECH_COVERAGE: "음성 구간 적음",
  LOW_MODEL_SCORE: "모델 점수 낮음",
  REPETITION_SUSPECTED: "반복 생성 의심",
  TIMESTAMP_UNCERTAIN: "시간 불확실",
  LANGUAGE_UNCERTAIN: "언어 불확실",
  CRITICAL_TERM_REVIEW_REQUIRED: "중요 표현 확인",
  INSUFFICIENT_AUDIO: "음성 부족",
  NO_SPEECH_PROBABILITY_HIGH: "무음 확률 높음",
};
export const RECORDER_ERROR_TEXT: Record<string, string> = {
  PERMISSION_DENIED: "마이크 권한이 거부되었습니다. 브라우저 설정에서 허용하거나 녹음 파일을 업로드하세요.",
  NO_MICROPHONE: "마이크를 찾을 수 없습니다. 장치를 연결하거나 녹음 파일을 업로드하세요.",
  UNSUPPORTED_BROWSER: "이 브라우저는 음성 녹음(MediaRecorder)을 지원하지 않습니다. 녹음 파일 업로드를 사용하세요.",
  DEVICE_DISCONNECTED: "녹음 중 마이크 연결이 끊겨 녹음을 멈췄습니다. 지금까지의 녹음은 미리 듣기로 확인할 수 있습니다.",
  RECORDER_ERROR: "녹음 중 오류가 발생했습니다.",
  EMPTY_RECORDING: "녹음된 데이터가 없습니다.",
};
export const fmtMs = (ms: number | null) => {
  if (ms === null) return "—";
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
