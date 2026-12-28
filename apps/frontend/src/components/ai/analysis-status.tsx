import { CheckCircle2, CircleAlert, CircleDashed, Loader2, TriangleAlert, Video } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export type StatusTone = "idle" | "ready" | "busy" | "success" | "warning" | "error";

const toneStyle: Record<StatusTone, { cls: string; icon: typeof CircleDashed }> = {
  idle: { cls: "border-line bg-canvas text-ink", icon: CircleDashed },
  ready: { cls: "border-primary-100 bg-primary-50 text-navy", icon: Video },
  busy: { cls: "border-primary-100 bg-primary-50 text-navy", icon: Loader2 },
  success: { cls: "border-[#cde9d5] bg-success-50 text-[#14532d]", icon: CheckCircle2 },
  warning: { cls: "border-[#f6dcb5] bg-warning-50 text-[#78350f]", icon: TriangleAlert },
  error: { cls: "border-[#f7caca] bg-danger-50 text-[#7f1d1d]", icon: CircleAlert },
};

export interface AnalysisStatusProps {
  tone: StatusTone;
  /** 상태 코드 (예: CAPTURING) — 개발·QA 확인용으로 함께 표시 */
  code: string;
  label: string;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}

/** 분석 상태 표시. 상태 변경은 aria-live로 스크린 리더에 전달된다. */
export function AnalysisStatus({ tone, code, label, description, action, className }: AnalysisStatusProps) {
  const { cls, icon: Icon } = toneStyle[tone];
  return (
    <div role="status" aria-live="polite" className={cn("flex items-start gap-3 rounded-lg border px-4 py-3", cls, className)}>
      <Icon aria-hidden className={cn("mt-0.5 size-5 shrink-0", tone === "busy" && "animate-spin motion-reduce:animate-none")} />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2 text-[15px] font-semibold">
          {label}
          <code className="rounded-sm bg-white/70 px-1.5 py-px font-mono text-[11px] font-medium text-ink-2">{code}</code>
        </p>
        {description ? <p className="mt-0.5 text-sm leading-relaxed opacity-90">{description}</p> : null}
      </div>
      {action ? <div className="shrink-0 self-center">{action}</div> : null}
    </div>
  );
}
