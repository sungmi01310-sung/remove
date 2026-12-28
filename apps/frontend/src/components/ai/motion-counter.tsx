import { cn } from "@/lib/cn";

export interface MotionCounterProps {
  count: number | null;
  target: number | null;
  set?: number;
  totalSets?: number | null;
  className?: string;
  tone?: "light" | "dark";
}

/** 운동 횟수 표시. 변경 시 짧은 강조 애니메이션(모션 감소 설정 시 생략), aria-live로 낭독. */
export function MotionCounter({ count, target, set, totalSets, className, tone = "light" }: MotionCounterProps) {
  const dark = tone === "dark";
  return (
    <div className={cn("flex flex-col gap-1", className)}>
      {set && totalSets ? (
        <p className={cn("text-[13px] font-semibold", dark ? "text-navy-300" : "text-ink-2")}>
          세트 <span className="tabular">{set}</span> / <span className="tabular">{totalSets}</span>
        </p>
      ) : null}
      <p aria-live="polite" aria-atomic="true" className="flex items-baseline gap-2">
        <span className="sr-only">측정된 횟수</span>
        <span key={count ?? "none"} className={cn("tabular text-metric-xl font-bold animate-count", dark ? "text-white" : "text-navy")}>
          {count ?? "—"}
        </span>
        <span className={cn("tabular text-2xl font-semibold", dark ? "text-navy-300" : "text-ink-2")}>/ {target ?? "—"}회</span>
      </p>
    </div>
  );
}
