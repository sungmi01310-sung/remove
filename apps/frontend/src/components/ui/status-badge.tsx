import type {
  AIJobStatus,
  AssessmentStatus,
  MetricStatus,
  ModelStatus,
  MotionSessionStatus,
  RehabPlanStatus,
  ReportStatus,
  ScheduleStatus,
  TherapyNoteStatus,
} from "@remove/shared-types";
import { Badge, type BadgeTone } from "./badge";

type Entry = { label: string; tone: BadgeTone; mark: string };

/** shared-types Enum → 화면 라벨. 색 + 기호 + 텍스트를 함께 사용한다(색만으로 구분하지 않음). */
const maps = {
  plan: {
    DRAFT: { label: "임시 저장", tone: "neutral", mark: "○" },
    ACTIVE: { label: "진행 중", tone: "info", mark: "●" },
    COMPLETED: { label: "종료", tone: "neutral", mark: "✓" },
    CANCELLED: { label: "취소", tone: "neutral", mark: "×" },
    SUPERSEDED: { label: "이전 버전", tone: "neutral", mark: "↺" },
    PAUSED: { label: "일시 중지", tone: "warning", mark: "Ⅱ" },
  } satisfies Record<RehabPlanStatus, Entry>,
  note: {
    DRAFT: { label: "AI 초안 · 검토 전", tone: "ai", mark: "◇" },
    PENDING_REVIEW: { label: "검토 대기", tone: "warning", mark: "…" },
    APPROVED: { label: "치료사 승인", tone: "success", mark: "✓" },
    REJECTED: { label: "반려", tone: "danger", mark: "×" },
    SUPERSEDED: { label: "이전 버전", tone: "neutral", mark: "↺" },
  } satisfies Record<TherapyNoteStatus, Entry>,
  job: {
    QUEUED: { label: "대기", tone: "neutral", mark: "○" },
    RUNNING: { label: "처리 중", tone: "info", mark: "◐" },
    SUCCEEDED: { label: "완료", tone: "success", mark: "✓" },
    FAILED: { label: "실패", tone: "danger", mark: "×" },
    CANCELLED: { label: "취소", tone: "neutral", mark: "–" },
    PENDING: { label: "접수", tone: "neutral", mark: "○" },
    RETRYING: { label: "재시도 대기", tone: "warning", mark: "↻" },
    CANCEL_REQUESTED: { label: "취소 요청됨", tone: "warning", mark: "…" },
  } satisfies Record<AIJobStatus, Entry>,
  session: {
    CREATED: { label: "준비", tone: "neutral", mark: "○" },
    IN_PROGRESS: { label: "진행 중", tone: "info", mark: "◐" },
    COMPLETED: { label: "완료", tone: "success", mark: "✓" },
    FAILED: { label: "실패", tone: "danger", mark: "×" },
    CANCELLED: { label: "취소", tone: "neutral", mark: "–" },
  } satisfies Record<MotionSessionStatus, Entry>,
  assessment: {
    PENDING: { label: "대기", tone: "neutral", mark: "○" },
    PROCESSING: { label: "분석 중", tone: "info", mark: "◐" },
    COMPLETED: { label: "완료", tone: "success", mark: "✓" },
    FAILED: { label: "실패", tone: "danger", mark: "×" },
    CANCELLED: { label: "취소", tone: "neutral", mark: "–" },
  } satisfies Record<AssessmentStatus, Entry>,
  report: {
    DRAFT: { label: "초안", tone: "ai", mark: "◇" },
    PENDING_REVIEW: { label: "검토 대기", tone: "warning", mark: "…" },
    APPROVED: { label: "승인", tone: "success", mark: "✓" },
    FAILED: { label: "생성 실패", tone: "danger", mark: "×" },
  } satisfies Record<ReportStatus, Entry>,
  metric: {
    VALID: { label: "유효", tone: "success", mark: "✓" },
    LOW_CONFIDENCE: { label: "신뢰도 낮음", tone: "warning", mark: "!" },
    UNAVAILABLE: { label: "측정 불가", tone: "neutral", mark: "–" },
  } satisfies Record<MetricStatus, Entry>,
  model: {
    EXPERIMENTAL: { label: "실험", tone: "warning", mark: "◇" },
    VALIDATED: { label: "내부 검증", tone: "info", mark: "✓" },
    RETIRED: { label: "퇴역", tone: "neutral", mark: "–" },
  } satisfies Record<ModelStatus, Entry>,
  schedule: {
    SCHEDULED: { label: "예정", tone: "info", mark: "○" },
    COMPLETED: { label: "완료", tone: "success", mark: "✓" },
    MISSED: { label: "미수행", tone: "warning", mark: "!" },
    CANCELLED: { label: "취소", tone: "neutral", mark: "–" },
  } satisfies Record<ScheduleStatus, Entry>,
} as const;

type Maps = typeof maps;

export function StatusBadge<K extends keyof Maps>({ kind, status, className }: { kind: K; status: keyof Maps[K]; className?: string }) {
  const entry = maps[kind][status] as Entry;
  return (
    <Badge tone={entry.tone} className={className} icon={<span aria-hidden>{entry.mark}</span>}>
      {entry.label}
    </Badge>
  );
}

export function statusLabel<K extends keyof Maps>(kind: K, status: keyof Maps[K]): string {
  return (maps[kind][status] as Entry).label;
}
