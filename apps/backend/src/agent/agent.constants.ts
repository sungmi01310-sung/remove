import { createHash } from 'node:crypto';
import {
  AGENT_PERIOD_DAYS,
  AGENT_TOOL_SKILLS,
  canonicalJson,
  type AgentPeriod,
  type AgentRunStatus,
  type AgentSkill,
  type AgentToolName,
  type AIJobType,
  type ConsentType,
} from '@remove/shared-types';

export const AGENT_JOB_TYPES = ['AGENT_WORKFLOW_RUN', 'AGENT_WORKFLOW_RESUME'] as const satisfies readonly AIJobType[];
export const isAgentJobType = (t: string): t is (typeof AGENT_JOB_TYPES)[number] => (AGENT_JOB_TYPES as readonly string[]).includes(t);

/** 환자 기록을 Copilot으로 모아 보는 데 항상 필요한 동의 */
export const BASE_CONSENT = 'AI_COPILOT_RECORD_SYNTHESIS' satisfies ConsentType;
const MOTION: ConsentType[] = [BASE_CONSENT, 'AI_PROCESSING', 'LANDMARK_DATA_STORAGE'];
const TEXT: ConsentType[] = [BASE_CONSENT, 'CONSULTATION_TRANSCRIPT_STORAGE'];
/** 하나라도 바뀌면 진행 중 실행을 끝내야 하는 동의 */
export const AGENT_CONSENT_TYPES: readonly ConsentType[] = [...new Set([...MOTION, ...TEXT])];

export type ToolArgument = 'period' | 'limit' | 'query' | 'citationId';
export interface ToolPolicy {
  skill: AgentSkill;
  args: readonly ToolArgument[];
  required: readonly ToolArgument[];
  consents: readonly ConsentType[];
  maxLimit: number;
}
const tool = (name: AgentToolName, args: ToolArgument[], consents: ConsentType[], required: ToolArgument[] = [], maxLimit = 20): ToolPolicy => ({
  skill: AGENT_TOOL_SKILLS[name],
  args,
  required,
  consents,
  maxLimit,
});
const BASE: ConsentType[] = [BASE_CONSENT];

/** 실행할 수 있는 조회(모두 읽기 전용). contracts/agent-tools.json과 같은지 계약 테스트로 확인한다. */
export const TOOL_POLICIES: Record<AgentToolName, ToolPolicy> = {
  get_patient_context: tool('get_patient_context', [], BASE),
  get_patient_record_summary: tool('get_patient_record_summary', ['period'], BASE),
  get_exercise_plan_history: tool('get_exercise_plan_history', ['limit', 'period'], BASE),
  get_exercise_session_history: tool('get_exercise_session_history', ['limit', 'period'], BASE),
  get_available_analysis_results: tool('get_available_analysis_results', ['period'], BASE),
  get_record_coverage: tool('get_record_coverage', ['period'], BASE),
  get_posture_results: tool('get_posture_results', ['limit', 'period'], MOTION),
  compare_posture_results: tool('compare_posture_results', ['period'], MOTION),
  get_motion_results: tool('get_motion_results', ['limit', 'period'], MOTION),
  get_joint_angle_metrics: tool('get_joint_angle_metrics', ['period'], MOTION),
  get_exercise_rep_summary: tool('get_exercise_rep_summary', ['limit', 'period'], MOTION),
  get_gait_results: tool('get_gait_results', ['limit', 'period'], MOTION),
  compare_gait_results: tool('compare_gait_results', ['period'], MOTION),
  get_measurement_quality: tool('get_measurement_quality', ['limit', 'period'], MOTION),
  get_analysis_provenance: tool('get_analysis_provenance', ['limit', 'period'], MOTION),
  get_reviewed_transcript: tool('get_reviewed_transcript', ['limit', 'period'], TEXT),
  // 일지 화면과 같은 기준: 전사 보관 동의가 있어야 일지도 볼 수 있다(STEP 15)
  get_confirmed_soap_notes: tool('get_confirmed_soap_notes', ['limit', 'period'], TEXT),
  get_consultation_history: tool('get_consultation_history', ['limit', 'period'], BASE),
  get_consultation_record_evidence: tool('get_consultation_record_evidence', ['citationId'], TEXT, ['citationId']),
  get_unresolved_review_items: tool('get_unresolved_review_items', ['period'], BASE),
  search_knowledge: tool('search_knowledge', ['limit', 'query'], [], ['query'], 5),
  get_knowledge_citation: tool('get_knowledge_citation', ['citationId'], [], ['citationId']),
};
export const isToolName = (n: string): n is AgentToolName => Object.hasOwn(TOOL_POLICIES, n);
/** 계획에 없어도 이미 조회한 근거를 다시 확인하는 데 쓰는 조회 */
export const CITATION_TOOLS: ReadonlySet<AgentToolName> = new Set(['get_consultation_record_evidence', 'get_knowledge_citation']);

/** 초안 버전 하나에서 실행할 수 있는 조회 수, 초안 버전 수 */
export const MAX_TOOL_CALLS = 12;
export const MAX_DRAFT_VERSIONS = 3;
export const MAX_EVIDENCE_PER_TOOL = 80;

/** Worker가 실행 중인 상태(화면 단계) */
export const RUNNING_STATUSES = ['QUEUED', 'PLANNING', 'EXECUTING', 'AGGREGATING', 'GENERATING', 'VALIDATING'] as const satisfies readonly AgentRunStatus[];
export const OPEN_STATUSES = ['CREATED', ...RUNNING_STATUSES, 'WAITING_FOR_REVIEW', 'APPROVED'] as const satisfies readonly AgentRunStatus[];
export const isOpen = (s: string) => (OPEN_STATUSES as readonly string[]).includes(s);

/** 사용자에게 보여 주는 고정 문구(내부 오류·기록 내용 없음) */
export const AGENT_ERROR_MESSAGES: Record<string, string> = {
  AGENT_DISABLED: 'AI Copilot이 꺼져 있습니다.',
  AGENT_UNAVAILABLE: 'AI Copilot 서버를 사용할 수 없습니다.',
  AGENT_RUN_NOT_AVAILABLE: '이미 끝났거나 만료된 실행입니다.',
  AGENT_MODEL_UNAVAILABLE: '언어 모델을 사용할 수 없습니다. 잠시 후 다시 요청해 주세요.',
  AGENT_PLAN_INVALID: '요청을 처리할 계획을 만들지 못했습니다. 기록 종류와 기간을 적어 다시 요청해 주세요.',
  AGENT_TOOL_FAILED: '기록 조회에 실패했습니다. 잠시 후 다시 요청해 주세요.',
  AGENT_TOOL_ACCESS_DENIED: '이 요청에서 사용할 수 없는 조회가 있어 중단했습니다.',
  AGENT_CONSENT_REVOKED: '필요한 환자 동의가 없거나 바뀌어 중단했습니다.',
  AGENT_CONTEXT_INVALID: '로그인이나 담당 관계가 바뀌어 중단했습니다. 다시 요청해 주세요.',
  AGENT_EVIDENCE_STALE: '검토하는 동안 근거 기록이 바뀌어 확정하지 않았습니다. 다시 요청해 주세요.',
  AGENT_VALIDATION_FAILED: '근거 확인을 통과한 결과를 만들지 못했습니다.',
  AGENT_BUDGET_EXCEEDED: '처리 한도를 넘어 중단했습니다. 기간이나 범위를 줄여 다시 요청해 주세요.',
  AGENT_CHECKPOINT_FAILED: '진행 상태를 저장하거나 불러오지 못했습니다. 다시 요청해 주세요.',
  AGENT_CHECKPOINT_INCOMPATIBLE: '프로그램이 업데이트되어 이어서 진행할 수 없습니다. 다시 요청해 주세요.',
  AGENT_REVIEW_CONFLICT: '검토한 초안이 최신 초안과 달라 확정하지 않았습니다.',
  AGENT_RUN_CANCELLED: '취소한 실행입니다.',
  AGENT_THREAD_BUSY: '같은 대화의 이전 작업이 끝나는 중입니다. 잠시 후 다시 요청해 주세요.',
  AGENT_REVIEW_EXPIRED: '검토 기한이 지나 만료되었습니다. 다시 요청해 주세요.',
  AGENT_INTERRUPTED: '처리가 중단되었습니다. 다시 요청해 주세요.',
  AGENT_THREAD_DELETED: '대화를 삭제하면서 중단했습니다.',
};
export const agentErrorMessage = (code: string | null): string | null => (code ? (AGENT_ERROR_MESSAGES[code] ?? '실행에 실패했습니다. 잠시 후 다시 요청해 주세요.') : null);

export const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
export const hashOf = (v: unknown) => sha256(canonicalJson(v));

const DAY_MS = 86_400_000;
const KST_OFFSET_MS = 9 * 3_600_000;
/** 기록 화면과 같은 기준(한국 시간)의 날짜 */
export const kstDate = (d: Date): string => new Date(d.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);
/** 오늘을 포함한 최근 N일의 시작·끝 시각 */
export function periodRange(period: AgentPeriod, now: Date): { start: Date; end: Date } {
  const end = new Date(new Date(`${kstDate(now)}T00:00:00+09:00`).getTime() + DAY_MS);
  return { start: new Date(end.getTime() - AGENT_PERIOD_DAYS[period] * DAY_MS), end };
}

export const POSTURE_LABELS: Record<string, string> = {
  SHOULDER_TILT_DEG: '어깨선 기울기',
  SHOULDER_HEIGHT_OFFSET_RATIO: '어깨 상대 높이 차이(몸통 길이 대비)',
  HIP_LINE_TILT_DEG: '엉덩이선 기울기',
  HIP_HEIGHT_OFFSET_RATIO: '엉덩이 상대 높이 차이(몸통 길이 대비)',
  FRONT_TRUNK_LEAN_DEG: '몸통 중심축 기울기(정면)',
  TRUNK_LATERAL_OFFSET_RATIO: '몸통 중심점 수평 이동(몸통 길이 대비)',
  HEAD_TILT_2D_DEG: '머리 기울기',
  SIDE_HEAD_SHOULDER_OFFSET_RATIO: '귀-어깨 전후 위치(측면)',
  SIDE_HEAD_SHOULDER_IMAGE_OFFSET_RATIO: '귀-어깨 수평 위치(영상 기준)',
  EAR_SHOULDER_LINE_ANGLE_DEG: '귀-어깨 선 각도(측면)',
  SIDE_TRUNK_LEAN_DEG: '몸통 기울기(측면)',
};
export const VIEW_LABELS: Record<string, string> = { FRONT: '정면', BACK: '후면', LEFT_SIDE: '왼쪽 측면', RIGHT_SIDE: '오른쪽 측면' };
export const GAIT_LABELS: Record<string, string> = {
  ESTIMATED_STEP_COUNT: '추정 걸음 수',
  CADENCE_STEPS_PER_MIN: '분당 걸음 수',
  MEAN_STEP_TIME_MS: '평균 걸음 시간',
  LEFT_MEDIAN_STRIDE_TIME_MS: '왼발 보행 주기(중앙값)',
  RIGHT_MEDIAN_STRIDE_TIME_MS: '오른발 보행 주기(중앙값)',
  LEFT_KNEE_FLEXION_PROXY_RANGE_DEG: '왼쪽 무릎 굽힘 범위(영상 추정)',
  RIGHT_KNEE_FLEXION_PROXY_RANGE_DEG: '오른쪽 무릎 굽힘 범위(영상 추정)',
  STEP_TIME_SYMMETRY_INDEX_PERCENT: '걸음 시간 좌우 차이 지수',
  VALID_CYCLE_COUNT: '유효 보행 주기 수',
};
export const EXERCISE_LABELS: Record<string, string> = { ELBOW_FLEXION_EXTENSION: '팔꿈치 굽힘·폄', KNEE_FLEXION_EXTENSION: '무릎 굽힘·폄', LATERAL_ARM_RAISE: '팔 옆으로 들기' };
export const SIDE_LABELS: Record<string, string> = { LEFT: '왼쪽', RIGHT: '오른쪽' };
export const ANALYSIS_LABELS: Record<string, string> = { POSTURE_ANALYSIS: '자세 측정', GAIT_ANALYSIS: '보행 측정', MOTION_ANALYSIS: '운동 동작 분석' };
