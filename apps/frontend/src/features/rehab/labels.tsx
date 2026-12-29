import type {
  ClinicalAssessmentStatus,
  ClinicalAssessmentType,
  ExerciseScheduleStatus,
  ExerciseSessionStatus,
  ExerciseStatus,
  PatientStatus,
  PerformanceStatus,
  RehabGoalStatus,
  RehabPlanStatus,
} from "@remove/shared-types";
import { Badge, type BadgeTone } from "@/components/ui/badge";

type E = { label: string; tone: BadgeTone; mark: string };

/** STEP 06 상태 라벨 — 색 + 기호 + 텍스트(색만으로 구분하지 않음). 의학적 판정 표현을 쓰지 않는다. */
export const PATIENT_STATUS: Record<PatientStatus, E> = {
  ACTIVE: { label: "관리 중", tone: "info", mark: "●" },
  ON_HOLD: { label: "보류", tone: "warning", mark: "Ⅱ" },
  DISCHARGED: { label: "관리 종료", tone: "neutral", mark: "✓" },
  ARCHIVED: { label: "보관", tone: "neutral", mark: "▣" },
};
export const PLAN_STATUS: Record<RehabPlanStatus, E> = {
  DRAFT: { label: "작성 중", tone: "neutral", mark: "○" },
  ACTIVE: { label: "진행 중", tone: "info", mark: "●" },
  PAUSED: { label: "일시 중지", tone: "warning", mark: "Ⅱ" },
  COMPLETED: { label: "종료", tone: "neutral", mark: "✓" },
  CANCELLED: { label: "취소", tone: "neutral", mark: "×" },
  SUPERSEDED: { label: "이전 버전", tone: "neutral", mark: "↺" },
};
export const SCHEDULE_STATUS: Record<ExerciseScheduleStatus, E> = {
  SCHEDULED: { label: "예정", tone: "neutral", mark: "○" },
  IN_PROGRESS: { label: "진행 중", tone: "info", mark: "◐" },
  COMPLETED: { label: "완료", tone: "success", mark: "✓" },
  PARTIALLY_COMPLETED: { label: "부분 완료", tone: "warning", mark: "◑" },
  SKIPPED: { label: "건너뜀", tone: "neutral", mark: "–" },
  CANCELLED: { label: "취소", tone: "neutral", mark: "×" },
};
export const SESSION_STATUS: Record<ExerciseSessionStatus, E> = {
  IN_PROGRESS: { label: "진행 중", tone: "info", mark: "◐" },
  COMPLETED: { label: "기록 완료", tone: "success", mark: "✓" },
  ABORTED: { label: "중단", tone: "neutral", mark: "Ⅱ" },
};
export const PERFORMANCE_STATUS: Record<PerformanceStatus, E> = {
  COMPLETED: { label: "완료", tone: "success", mark: "✓" },
  PARTIAL: { label: "일부", tone: "warning", mark: "◑" },
  SKIPPED: { label: "건너뜀", tone: "neutral", mark: "–" },
  ABORTED: { label: "중단", tone: "neutral", mark: "Ⅱ" },
};
export const ASSESSMENT_STATUS: Record<ClinicalAssessmentStatus, E> = {
  DRAFT: { label: "임시 저장", tone: "neutral", mark: "○" },
  FINALIZED: { label: "완료", tone: "success", mark: "✓" },
  SUPERSEDED: { label: "수정본으로 대체", tone: "neutral", mark: "↺" },
};
export const ASSESSMENT_TYPE: Record<ClinicalAssessmentType, string> = { INITIAL: "초기 평가", FOLLOW_UP: "경과 평가", FINAL: "최종 평가" };
export const GOAL_STATUS: Record<RehabGoalStatus, E> = {
  NOT_STARTED: { label: "시작 전", tone: "neutral", mark: "○" },
  IN_PROGRESS: { label: "진행 중", tone: "info", mark: "◐" },
  ACHIEVED: { label: "달성(치료사 확인)", tone: "success", mark: "✓" },
  ON_HOLD: { label: "보류", tone: "warning", mark: "Ⅱ" },
  CANCELLED: { label: "취소", tone: "neutral", mark: "×" },
};
export const EXERCISE_STATUS: Record<ExerciseStatus, E> = {
  DRAFT: { label: "작성 중", tone: "neutral", mark: "○" },
  PUBLISHED: { label: "발행", tone: "success", mark: "✓" },
  ARCHIVED: { label: "보관", tone: "neutral", mark: "▣" },
};
export const CATEGORY: Record<string, string> = {
  MOBILITY: "가동성",
  STRETCHING: "스트레칭",
  STRENGTHENING: "근력",
  BALANCE: "균형",
  GAIT: "보행",
  POSTURE: "자세",
  UPPER_BODY: "상지(이전 분류)",
  LOWER_BODY: "하지(이전 분류)",
  OTHER: "기타",
};
export const BODY_REGION: Record<string, string> = {
  NECK: "목",
  SHOULDER: "어깨",
  ELBOW: "팔꿈치",
  WRIST: "손목",
  BACK: "허리·등",
  HIP: "고관절",
  KNEE: "무릎",
  ANKLE: "발목",
  FULL_BODY: "전신",
};
export const WEEKDAYS = ["월", "화", "수", "목", "금", "토", "일"] as const;
export const weekdayLabel = (days: number[]) => (days.length === 7 ? "매일" : days.map((d) => WEEKDAYS[d - 1]).join("·"));

export function StatusPill({ entry }: { entry: E }) {
  return <Badge tone={entry.tone} icon={<span aria-hidden>{entry.mark}</span>}>{entry.label}</Badge>;
}

/** 목표값 요약 — 치료사 입력값 */
export function targetText(t: { targetType: string; targetSets: number | null; targetRepetitions: number | null; targetDurationSeconds: number | null }) {
  const sets = t.targetSets ? `${t.targetSets}세트 × ` : "";
  if (t.targetType === "REPETITION" && t.targetRepetitions) return `${sets}${t.targetRepetitions}회`;
  if (t.targetType === "DURATION" && t.targetDurationSeconds) return `${sets}${t.targetDurationSeconds}초`;
  return "치료사 안내에 따름";
}
