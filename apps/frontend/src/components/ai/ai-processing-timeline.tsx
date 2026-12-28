import { Check, Circle, Loader2, X } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export type TimelineStepStatus = "done" | "current" | "pending" | "failed" | "skipped";

export interface TimelineStep {
  id: string;
  label: string;
  status: TimelineStepStatus;
  detail?: ReactNode;
  at?: string;
}

const icon: Record<TimelineStepStatus, ReactNode> = {
  done: <Check aria-hidden className="size-3.5" />,
  current: <Loader2 aria-hidden className="size-3.5 animate-spin motion-reduce:animate-none" />,
  pending: <Circle aria-hidden className="size-2.5" />,
  failed: <X aria-hidden className="size-3.5" />,
  skipped: <Circle aria-hidden className="size-2.5" />,
};

const dot: Record<TimelineStepStatus, string> = {
  done: "bg-navy text-white",
  current: "bg-primary text-white",
  pending: "bg-surface text-ink-3 border border-line-strong",
  failed: "bg-danger text-white",
  skipped: "bg-canvas text-ink-3 border border-dashed border-line-strong",
};

const statusText: Record<TimelineStepStatus, string> = { done: "완료", current: "진행 중", pending: "대기", failed: "실패", skipped: "미연동" };

/** AI 처리 단계(업로드 → 추출 → 분석 → 검토 등). 실패 단계는 실패로 표시하고 이후 단계는 대기로 남긴다. */
export function AIProcessingTimeline({ steps, className, label = "처리 단계" }: { steps: TimelineStep[]; className?: string; label?: string }) {
  return (
    <ol aria-label={label} className={cn("flex flex-col", className)}>
      {steps.map((s, i) => (
        <li key={s.id} className="relative flex gap-3 pb-4 last:pb-0">
          {i < steps.length - 1 ? <span aria-hidden className={cn("absolute left-[11px] top-6 h-[calc(100%-20px)] w-px", s.status === "done" ? "bg-navy" : "bg-line-strong")} /> : null}
          <span className={cn("relative z-10 mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-full", dot[s.status])}>{icon[s.status]}</span>
          <div className="min-w-0 flex-1">
            <p className={cn("text-[14px] font-semibold", s.status === "pending" || s.status === "skipped" ? "text-ink-2" : "text-ink")}>
              {s.label}
              <span className="sr-only"> — {statusText[s.status]}</span>
              {s.status === "skipped" ? <span className="ml-2 text-[12px] font-medium text-ink-3">(미연동)</span> : null}
            </p>
            {s.detail ? <p className="mt-0.5 text-[13px] leading-relaxed text-ink-2">{s.detail}</p> : null}
            {s.at ? <p className="mt-0.5 text-[12px] tabular text-ink-3">{s.at}</p> : null}
          </div>
        </li>
      ))}
    </ol>
  );
}
