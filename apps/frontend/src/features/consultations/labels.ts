import type { CriticalCategory, RecordingStatus, SpeakerLabel, SttQualityStatus, TherapyNoteSectionKey, TherapyNoteStatusView, TranscriptReviewStatus } from "@remove/shared-types";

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

// ── STEP 15 AI 치료 일지 초안 ──

export const NOTE_SECTION_LABEL: Record<TherapyNoteSectionKey, string> = {
  subjective: "S · 주관적 호소(환자 진술)",
  objective: "O · 객관적 관찰(수행·측정 진술)",
  assessment: "A · 평가(치료사가 말한 내용만)",
  plan: "P · 계획(치료사 안내·다음 일정)",
};

export const NOTE_STATUS_LABEL: Record<TherapyNoteStatusView, string> = {
  DRAFT: "작성 중",
  PENDING_REVIEW: "검토 대기(초안)",
  APPROVED: "확정",
  REJECTED: "반려",
  SUPERSEDED: "대체됨",
};

export const NOTE_JOB_ERROR_LABEL: Record<string, string> = {
  LLM_PROVIDER_UNAVAILABLE: "로컬 언어 모델 실행 환경에 연결할 수 없습니다(관리자 확인 필요). 다른 외부 AI로 자동 전환하지 않습니다.",
  LLM_MODEL_NOT_ALLOWED: "허용되지 않았거나 검증되지 않은 모델입니다.",
  LLM_OUTPUT_INVALID: "모델 출력이 정해진 형식 검증을 통과하지 못했습니다. 다시 시도하거나 직접 작성해주세요.",
  NOTE_INPUT_INVALID: "입력이 너무 길거나 올바르지 않습니다(자동으로 잘라내지 않습니다).",
  NOTE_INPUT_CHANGED: "요청 후 전사 검토본이 바뀌어 초안을 만들지 않았습니다. 다시 요청해주세요.",
  NOTE_GENERATION_DISABLED: "일지 초안 생성이 비활성화되었습니다.",
  CONSENT_REVOKED: "처리 중 동의가 철회되어 결과를 저장하지 않았습니다.",
  CARE_ASSIGNMENT_ENDED: "처리 중 담당 관계가 종료되어 결과를 저장하지 않았습니다.",
  INPUT_MISMATCH: "처리 중 전사 검토본이 바뀌어 결과를 저장하지 않았습니다.",
};

export const NOTE_REJECT_REASON_LABEL: Record<string, string> = {
  EVIDENCE_NOT_FOUND: "인용한 원문을 찾을 수 없음",
  UNSUPPORTED_CLAIM: "원문 근거로 뒷받침되지 않음",
  LATERALITY_NOT_IN_EVIDENCE: "근거에 좌우 표현 없음",
  LATERALITY_CONTRADICTS_EVIDENCE: "좌우가 원문과 다름",
  NEGATION_NOT_IN_EVIDENCE: "근거에 부정 표현 없음",
  NEGATION_DROPPED: "원문의 부정 표현이 빠짐",
  NUMBER_NOT_IN_EVIDENCE: "원문에 없는 숫자",
  PAIN_SCORE_NOT_IN_EVIDENCE: "원문에 없는 통증 점수",
  BODY_PART_NOT_IN_EVIDENCE: "근거에 없는 신체 부위",
  MEDICAL_CLAIM_NOT_IN_SOURCE: "원문에 없는 진단·의학적 판단",
  INSTRUCTION_AS_PERFORMED: "앞으로 하라는 지시를 이미 한 것으로 기록",
};

export const NOTE_VALIDATION_FLAG_LABEL: Record<string, string> = {
  EVIDENCE_PARTIALLY_INVALID: "일부 근거 불일치",
  LOW_LEXICAL_SUPPORT: "근거 문장과 표현 차이 큼",
  LATERALITY_OMITTED: "좌우 표현 누락 가능",
  NEGATION_FIELD_MISMATCH: "부정 여부 확인",
  PAIN_SCORE_OMITTED: "통증 점수 누락 가능",
  SPEAKER_UNVERIFIED: "화자 미지정",
  SPEAKER_MISMATCH: "화자 불일치",
  CATEGORY_SPEAKER_MISMATCH: "범주와 화자 불일치",
  INJECTION_SEGMENT_CITED: "지시문처럼 보이는 문장을 근거로 사용",
  CONTRADICTION_NEGATION: "다른 진술과 상충(부정)",
  PAIN_SCORE_CONFLICT: "다른 통증 점수 진술과 상충",
  INSTRUCTION_MIXED: "지시와 수행이 섞인 발화",
  INSTRUCTION_STATED_AS_PERFORMED: "지시를 이미 한 것처럼 서술",
  INSTRUCTION_CATEGORY_MISMATCH: "지시문이 다른 항목으로 분류됨",
  RULE_DETECTED_PLAN: "AI가 빠뜨린 지시·일정을 상담 문장 그대로 추가",
};
