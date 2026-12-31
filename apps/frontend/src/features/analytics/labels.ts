import type { AnalyticsBucket, AnalyticsComparisonReason, AnalyticsPeriod, AnalyticsPeriodKey, AnalyticsQuality, AnalyticsReview, AnalyticsTimelineEventType, AnalyticsUnit, MeasurementSource } from "@remove/shared-types";
import type { BadgeTone } from "@/components/ui/badge";
import { GAIT_FLAG_LABEL } from "@/features/gait-analysis/labels";
import { flagText } from "@/features/pose-estimation/constants/exercise-labels";
import { FLAG_LABEL } from "@/features/pose-estimation/constants/posture-labels";

export const PERIOD_LABEL: Record<AnalyticsPeriodKey, string> = { TODAY: "오늘", LAST_7_DAYS: "최근 7일", LAST_30_DAYS: "최근 30일", LAST_90_DAYS: "최근 90일", ALL: "전체 기간", CUSTOM: "직접 선택" };
export const SOURCE_LABEL: Record<MeasurementSource, string> = { POSTURE: "자세", MOTION: "운동 동작", GAIT: "보행" };
export const UNIT_LABEL: Record<AnalyticsUnit, string> = { deg: "°", ratio: "(기준 길이 대비 비율)", count: "회", ms: "ms", steps_per_min: "걸음/분", percent: "%" };
export const QUALITY_LABEL: Record<AnalyticsQuality, { label: string; tone: BadgeTone }> = { OK: { label: "충분", tone: "success" }, LIMITED: { label: "제한적", tone: "warning" }, INSUFFICIENT: { label: "부족", tone: "neutral" } };
export const REVIEW_LABEL: Record<AnalyticsReview, string> = { REVIEWED: "검토 완료", NOT_REVIEWED: "검토 전", REJECTED: "검토 제외" };
export const BUCKET_LABEL: Record<AnalyticsBucket, string> = { DAY: "일별", WEEK: "주별(월요일 시작)", MONTH: "월별" };
export const REASON_LABEL: Record<AnalyticsComparisonReason, string> = {
  INSUFFICIENT_DATA: "비교할 값이 없습니다",
  UNIT_MISMATCH: "단위가 다릅니다",
  PROTOCOL_MISMATCH: "촬영 조건이 다릅니다",
  ALGORITHM_VERSION_MISMATCH: "분석 버전·설정이 다릅니다",
  LOW_QUALITY: "품질이 제한적인 측정이 들어 있습니다",
  NO_BASELINE: "비교할 앞 기록이 없습니다",
};
export const EVENT_LABEL: Record<AnalyticsTimelineEventType, string> = {
  POSTURE_RESULT: "자세 측정", MOTION_RESULT: "운동 동작 분석", GAIT_RESULT: "보행 분석", EXERCISE_SESSION: "운동 수행", CONSULTATION: "상담", NOTE_CONFIRMED: "치료 일지 확정", PLAN_STARTED: "재활 프로그램 시작", COPILOT_APPROVED: "Copilot 정리 승인",
};
const JOB: Record<string, string> = {
  POSTURE_ANALYSIS: "자세 분석", GAIT_ANALYSIS: "보행 분석", MOTION_ANALYSIS: "운동 동작 분석", EXERCISE_CLASSIFICATION: "운동 인식(실험용)", TRANSCRIPTION: "음성 전사", NOTE_GENERATION: "일지 초안", KNOWLEDGE_INDEXING: "지식 문서 처리",
  KNOWLEDGE_ANSWER: "지식 검색 답변", REPORT_GENERATION: "리포트", REPORT_PDF_GENERATION: "리포트 PDF", PIPELINE_CHECK: "연결 점검", AGENT_WORKFLOW: "Copilot", AGENT_WORKFLOW_RESUME: "Copilot(검토 뒤)",
};
export const jobLabel = (t: string) => JOB[t] ?? t;
export const flagLabelOf = (source: MeasurementSource, code: string) => (source === "GAIT" ? GAIT_FLAG_LABEL[code] : source === "POSTURE" ? FLAG_LABEL[code] : undefined) ?? flagText(code);

/** 값이 없으면 0이 아니라 "측정값 없음". 반올림해서 0이면 부호를 붙이지 않는다 */
export function valueText(v: number | null, unit: AnalyticsUnit, digits: number): string {
  if (v === null) return "측정값 없음";
  const n = (Number(v.toFixed(digits)) || 0).toLocaleString("ko-KR", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  if (unit === "ratio") return n;
  return unit === "deg" || unit === "percent" || unit === "count" ? `${n}${UNIT_LABEL[unit]}` : `${n} ${UNIT_LABEL[unit]}`;
}
export const deltaText = (v: number | null, unit: AnalyticsUnit, digits: number) => (v === null ? "–" : `${Number(v.toFixed(digits)) > 0 ? "+" : ""}${valueText(v, unit, digits)}`);
export const percentText = (v: number | null) => (v === null ? "기록 없음" : `${v}%`);
export const periodText = (p: AnalyticsPeriod) => `${p.from ?? "처음"} ~ ${p.to}`;
/** 기관 시간대 기준 날짜 */
export const dayOf = (iso: string, timeZone: string) => new Date(iso).toLocaleDateString("sv-SE", { timeZone });
export const msText = (v: number | null) => (v === null ? "재지 않음" : v < 1000 ? `${v} ms` : `${(v / 1000).toFixed(1)}초`);
