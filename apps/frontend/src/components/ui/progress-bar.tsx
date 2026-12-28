import { cn } from "@/lib/cn";

export interface ProgressBarProps {
  /** 0~1. null이면 진행률 미상(indeterminate) */
  value: number | null;
  label: string;
  showValue?: boolean;
  tone?: "primary" | "success" | "warning" | "danger" | "navy";
  size?: "sm" | "md";
  /** 시각적 라벨 숨김(표 셀 등). 접근성 이름은 유지 */
  hideLabel?: boolean;
  className?: string;
}

export function ProgressBar({ value, label, showValue = true, tone = "primary", size = "md", hideLabel, className }: ProgressBarProps) {
  const pct = value == null ? null : Math.round(Math.min(1, Math.max(0, value)) * 100);
  const color = { primary: "bg-primary", success: "bg-success", warning: "bg-warning", danger: "bg-danger", navy: "bg-navy" }[tone];
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <div className="flex items-baseline justify-between gap-2 text-[13px]">
        <span className={cn("font-medium text-ink-2", hideLabel && "sr-only")}>{label}</span>
        {showValue ? <span className="tabular font-semibold text-ink">{pct == null ? "진행 중" : `${pct}%`}</span> : null}
      </div>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct ?? undefined}
        className={cn("relative w-full overflow-hidden rounded-sm bg-grid", size === "sm" ? "h-1.5" : "h-2.5")}
      >
        {pct == null ? (
          <span className={cn("absolute inset-y-0 w-2/5 animate-indeterminate", color)} />
        ) : (
          <span className={cn("block h-full transition-[width] duration-300", color)} style={{ width: `${pct}%` }} />
        )}
      </div>
    </div>
  );
}
