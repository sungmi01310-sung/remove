import type {
  AgentAttribution,
  AgentEvidenceType,
  AgentIntent,
  AgentMissingRecord,
  AgentNodeState,
  AgentOutcome,
  AgentReviewDecision,
  AgentRunStatus,
  AgentSectionType,
  AgentToolName,
  AgentVerification,
} from "@remove/shared-types";
import type { BadgeTone } from "@/components/ui/badge";
import { GAIT_FLAG_LABEL } from "@/features/gait-analysis/labels";
import { flagText } from "@/features/pose-estimation/constants/exercise-labels";

type Meta = { label: string; tone: BadgeTone };

export const RUN_STATUS: Record<AgentRunStatus, Meta> = {
  CREATED: { label: "준비 중", tone: "neutral" },
  QUEUED: { label: "대기 중", tone: "neutral" },
  PLANNING: { label: "조회 계획 중", tone: "info" },
  EXECUTING: { label: "기록 조회 중", tone: "info" },
  AGGREGATING: { label: "근거 정리 중", tone: "info" },
  GENERATING: { label: "문장 작성 중", tone: "info" },
  VALIDATING: { label: "근거 확인 중", tone: "info" },
  WAITING_FOR_REVIEW: { label: "검토 필요", tone: "warning" },
  APPROVED: { label: "승인 처리 중", tone: "info" },
  REJECTED: { label: "반려", tone: "neutral" },
  COMPLETED: { label: "완료", tone: "success" },
  PARTIAL: { label: "일부만 완료", tone: "warning" },
  FAILED: { label: "실패", tone: "danger" },
  CANCELLED: { label: "취소됨", tone: "neutral" },
  EXPIRED: { label: "검토 기한 지남", tone: "neutral" },
};
const SETTLED: AgentRunStatus[] = ["WAITING_FOR_REVIEW", "REJECTED", "COMPLETED", "PARTIAL", "FAILED", "CANCELLED", "EXPIRED"];
/** 서버가 아직 처리하고 있어 화면이 계속 확인해야 하는 상태 */
export const isRunActive = (s: AgentRunStatus) => !SETTLED.includes(s);

export const INTENT_LABEL: Record<AgentIntent, string> = {
  GENERAL_KNOWLEDGE_SEARCH: "지식 문서 검색",
  PATIENT_OVERVIEW: "전체 기록 정리",
  POSTURE_COMPARISON: "자세 측정 비교",
  MOTION_RECORD_SUMMARY: "운동 기록 정리",
  GAIT_COMPARISON: "보행 기록 비교",
  CONSULTATION_SUMMARY: "상담 기록 요약",
  SOAP_SUMMARY: "치료 일지 요약",
  PREPARE_CONSULTATION: "다음 상담 준비",
  DATA_QUALITY_CHECK: "기록 누락 확인",
  COMBINED_REVIEW: "여러 기록 함께 정리",
  UNSUPPORTED_REQUEST: "처리하지 않는 요청",
  AMBIGUOUS_REQUEST: "확인이 필요한 요청",
};

export const OUTCOME: Record<AgentOutcome, Meta> = {
  ANSWERED: { label: "정리 완료", tone: "success" },
  PARTIAL: { label: "일부만 확인", tone: "warning" },
  INSUFFICIENT_EVIDENCE: { label: "맞는 기록 없음", tone: "neutral" },
  NEEDS_CLARIFICATION: { label: "요청 확인 필요", tone: "warning" },
  UNSUPPORTED: { label: "처리 범위 밖", tone: "neutral" },
};

export const SECTION_LABEL: Record<AgentSectionType, string> = {
  RECORD_OVERVIEW: "기록 현황",
  MEASUREMENT_COMPARISON: "측정값 비교",
  MEASUREMENT_HISTORY: "측정 이력",
  EXERCISE_HISTORY: "운동 기록",
  CONSULTATION_RECORD: "상담 기록",
  SOAP_RECORD: "치료 일지",
  KNOWLEDGE: "지식 문서",
  DATA_QUALITY: "측정 품질",
  CHECKLIST: "확인할 항목",
  EXPERIMENTAL_REFERENCE: "실험용 분석(참고만)",
};

export const EVIDENCE_TYPE: Record<AgentEvidenceType, string> = {
  PATIENT_RECORD: "기록 현황",
  POSTURE_MEASUREMENT: "자세 측정",
  MOTION_MEASUREMENT: "동작 측정",
  GAIT_MEASUREMENT: "보행 측정",
  EXERCISE_RECORD: "운동 기록",
  REVIEWED_TRANSCRIPT: "확정한 상담 전사",
  CONFIRMED_SOAP: "승인한 치료 일지",
  KNOWLEDGE_DOCUMENT: "지식 문서",
};
export const ATTRIBUTION: Record<AgentAttribution, string> = {
  PATIENT_REPORTED: "환자 진술",
  THERAPIST_OBSERVED: "치료사 관찰",
  THERAPIST_DOCUMENTED: "치료사 기록",
  MEASURED_RESULT: "측정값",
  UNKNOWN_SOURCE: "출처 구분 없음",
};

export const VERIFICATION: Record<AgentVerification, Meta> = {
  SUPPORTED_BY_REFERENCE: { label: "근거 일치", tone: "success" },
  REVIEW_REQUIRED: { label: "확인 필요", tone: "warning" },
  UNSUPPORTED: { label: "근거 없음", tone: "danger" },
  INVALID_CITATION: { label: "출처 오류", tone: "danger" },
  NUMERIC_MISMATCH: { label: "숫자 불일치", tone: "danger" },
  STALE_SOURCE: { label: "원본이 바뀜", tone: "warning" },
  SOURCE_ACCESS_REVOKED: { label: "볼 수 없는 근거", tone: "danger" },
};
export const FLAG_LABEL: Record<string, string> = {
  WEAK_TEXT_SUPPORT: "원문과 표현 차이가 큽니다.",
  LOW_TEXT_SUPPORT: "원문과 표현 차이가 큽니다.",
  LATERALITY_NOT_IN_EVIDENCE: "왼쪽·오른쪽 표기를 원문에서 확인해 주세요.",
  SPEAKER_UNKNOWN: "누가 말했는지 구분되지 않은 내용입니다.",
  DIRECT_QUOTE: "원문을 그대로 옮긴 문장입니다.",
  EXPERIMENTAL_MODEL: "실험용 모델의 결과입니다.",
  COMPARISON_LIMITED: "측정 조건이 달라 비교에 한계가 있습니다.",
};

const KIND: Record<string, string> = { POSTURE: "자세 측정", GAIT: "보행 측정", MOTION: "동작 측정", CONSULTATION: "상담", TRANSCRIPT: "상담 전사", SOAP: "치료 일지", EXERCISE_LOG: "운동 수행 기록", EXERCISE_PLAN: "운동 계획", KNOWLEDGE: "지식 문서" };
const MISSING_REASON: Record<AgentMissingRecord["reason"], string> = {
  NO_RECORD: "기록이 없습니다.",
  NOT_REVIEWED: "검토를 마친 기록이 없습니다.",
  ONLY_ONE_RECORD: "기록이 하나뿐이라 비교할 수 없습니다.",
  NOT_COMPARABLE: "측정 조건이 달라 비교할 수 없습니다.",
  TOOL_FAILED: "조회에 실패했습니다.",
};
export const missingText = (m: AgentMissingRecord) => `${KIND[m.kind] ?? "기타 기록"}: ${MISSING_REASON[m.reason]}`;

export const EXCLUDED_LABEL: Record<string, string> = {
  NOT_REVIEWED: "검토 전 기록",
  PENDING_REVIEW: "검토 전 기록",
  REJECTED: "반려한 기록",
  LOW_QUALITY: "품질이 부족한 측정",
  INSUFFICIENT: "품질이 부족한 측정",
  SOURCE_ACCESS_REVOKED: "볼 수 없게 된 기록",
  EXPERIMENTAL_MODEL: "실험용 분석 결과",
  SOURCE_CHANGED: "조회 뒤 바뀐 기록",
  CONTEXT_LIMIT: "한 번에 읽을 양을 넘은 기록",
  DUPLICATE: "중복 기록",
  OUT_OF_PERIOD: "기간 밖 기록",
  METRIC_UNAVAILABLE: "값이 없는 측정 항목",
  METRIC_NOT_COMPARABLE: "비교할 수 없는 측정 항목",
};

const LIMITATION: Record<string, string> = {
  CONSENT_NOT_GRANTED_AI_PROCESSING: "AI 처리 동의가 없어 측정 기록을 조회하지 않았습니다.",
  CONSENT_NOT_GRANTED_LANDMARK_DATA_STORAGE: "관절 좌표 저장 동의가 없어 측정 기록을 조회하지 않았습니다.",
  CONSENT_NOT_GRANTED_CONSULTATION_TRANSCRIPT_STORAGE: "전사 텍스트 저장 동의가 없어 상담 전사와 치료 일지를 조회하지 않았습니다.",
  KNOWLEDGE_MATCH_WEAK: "요청과 관련이 약한 문서가 섞여 있을 수 있습니다.",
  PROJECTED_2D_ANGLE: "각도는 영상 평면에서 잰 값이며 실제 관절 각도와 다를 수 있습니다.",
  EXPERIMENTAL_MODEL: "실험용 모델의 결과가 들어 있습니다.",
  LIMITED: "측정 품질이 제한적인 기록이 들어 있습니다.",
  DIFFERENT_CAPTURE_PROTOCOL: "촬영 프로토콜 버전이 다른 기록을 비교했습니다.",
  DIFFERENT_COORDINATE_SCHEMA: "좌표 형식이 다른 기록을 비교했습니다.",
  DIFFERENT_FACING_DIRECTION: "바라보는 방향이 다른 기록을 비교했습니다.",
  INSUFFICIENT_SESSION_QUALITY: "데이터가 충분하지 않은 기록이 들어 있습니다.",
};
/** 측정 화면에서 쓰는 문구를 함께 쓴다. 모르는 코드는 원문 대신 일반 안내로 바꾼다. */
export const limitationText = (code: string) => {
  if (LIMITATION[code]) return LIMITATION[code];
  if (code.startsWith("CONSENT_NOT_GRANTED_")) return "필요한 동의가 없어 일부 기록을 조회하지 않았습니다.";
  const known = GAIT_FLAG_LABEL[code] ?? flagText(code);
  return known === code ? "측정 조건에 확인이 필요한 부분이 있습니다. 측정 결과 화면에서 확인해 주세요." : `측정 조건: ${known}`;
};
/** 같은 안내가 두 번 나오지 않게 한다 */
export const limitationTexts = (codes: string[]) => [...new Set(codes.map(limitationText))];

export const NODE_LABEL: Record<string, string> = {
  authorize_request: "권한 확인",
  classify_intent: "요청 분류",
  supervisor_plan: "조회 계획(Supervisor)",
  validate_plan: "계획 검사",
  clarification: "추가 확인 안내",
  patient_record_agent: "환자 기록 담당",
  motion_analysis_agent: "측정 기록 담당",
  consultation_agent: "상담 기록 담당",
  knowledge_rag_agent: "지식 문서 담당",
  aggregate_evidence: "근거 정리",
  synthesize_response: "문장 작성",
  verify_response: "근거 확인",
  repair_response: "문장 고쳐 쓰기",
  persist_draft: "초안 저장",
  human_review: "치료사 검토",
  revise_plan: "수정 요청 반영",
  finalize: "결과 확정",
  safe_failure: "오류 처리",
};
export const NODE_STATE: Record<AgentNodeState, Meta> = {
  PENDING: { label: "대기", tone: "neutral" },
  RUNNING: { label: "실행 중", tone: "info" },
  COMPLETED: { label: "완료", tone: "success" },
  FAILED: { label: "실패", tone: "danger" },
  SKIPPED: { label: "실행 안 함", tone: "neutral" },
  WAITING_FOR_REVIEW: { label: "검토 대기", tone: "warning" },
};
export const NODE_KIND = { RULE: "규칙 처리", LLM_AGENT: "언어 모델 사용", TOOL_AGENT: "기록 조회", HUMAN: "사람" } as const;

export const TOOL_LABEL: Record<AgentToolName, string> = {
  get_patient_context: "환자 기본 상태",
  get_patient_record_summary: "기록 현황",
  get_exercise_plan_history: "운동 계획 이력",
  get_exercise_session_history: "운동 수행 이력",
  get_available_analysis_results: "측정 결과 목록",
  get_record_coverage: "기록 누락 여부",
  get_posture_results: "자세 측정값",
  compare_posture_results: "자세 측정 비교",
  get_motion_results: "동작 측정값",
  get_joint_angle_metrics: "관절 각도",
  get_exercise_rep_summary: "반복 횟수",
  get_gait_results: "보행 측정값",
  compare_gait_results: "보행 측정 비교",
  get_measurement_quality: "측정 품질",
  get_analysis_provenance: "분석 방법·버전",
  get_reviewed_transcript: "확정한 상담 전사",
  get_confirmed_soap_notes: "승인한 치료 일지",
  get_consultation_history: "상담 이력",
  get_consultation_record_evidence: "상담 기록 근거",
  get_unresolved_review_items: "검토가 남은 항목",
  search_knowledge: "지식 문서 검색",
  get_knowledge_citation: "문서 인용 확인",
};
export const toolLabel = (name: string) => TOOL_LABEL[name as AgentToolName] ?? name;

export const DECISION_LABEL: Record<AgentReviewDecision, string> = { APPROVE: "승인", REQUEST_CHANGES: "수정 요청", REJECT: "반려" };

const UNIT: Record<string, string> = { deg: "°", percent: "%", ratio: "", normalized_coordinate: "", count: "회", ms: " ms", steps_per_min: "걸음/분", records: "건", seconds: "초", minutes: "분", times: "회", score: "점" };
/** 서버가 만드는 문장과 같은 소수 둘째 자리까지 표시한다. 반올림한 -0은 0으로 적는다. */
export const roundValue = (v: number) => Math.round(v * 100) / 100 || 0;
export const valueText = (v: number | null, unit: string | null) => (v === null ? "–" : `${roundValue(v).toLocaleString("ko-KR", { maximumFractionDigits: 2 })}${unit ? (UNIT[unit] ?? ` ${unit}`) : ""}`);
export const durationText = (ms: number | null) => (ms === null ? "–" : ms >= 1000 ? `${(ms / 1000).toFixed(1)}초` : `${Math.round(ms)} ms`);

export const SUGGESTIONS = [
  "최근 기록을 한 번에 정리해 줘.",
  "최근 두 번의 자세 측정값을 비교해 줘.",
  "보행 기록 이력을 정리해 줘.",
  "이전 상담 기록을 요약해 줘.",
  "다음 상담에 필요한 확인 항목을 정리해 줘.",
  "기록 누락 여부를 확인해 줘.",
];
/** 환자를 고르지 않았을 때(등록 문서만 조회) */
export const KNOWLEDGE_SUGGESTIONS = ["정면 자세 촬영 방법을 문서에서 찾아 줘.", "유효 프레임 비율 계산 방법을 문서에서 찾아 줘."];

export const PERIOD_OPTIONS = [
  { value: "7", label: "최근 7일" },
  { value: "30", label: "최근 30일" },
  { value: "90", label: "최근 90일" },
  { value: "180", label: "최근 180일" },
  { value: "365", label: "최근 1년" },
];
/** 고른 기간을 요청 문장에 그대로 적는다(보낸 내용과 화면이 다르지 않게) */
export const withPeriod = (text: string, days: string) => (days ? `최근 ${days}일 기간으로 ${text.trim()}` : text.trim());
