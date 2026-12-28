import { cn } from "@/lib/cn";

/** 신뢰도(0~1) → 5칸 막대 + 백분율 + 텍스트. 색만으로 구분하지 않는다. */
export function ConfidenceIndicator({ value, label = "신뢰도", className }: { value: number | null; label?: string; className?: string }) {
  if (value == null) {
    return <span className={cn("text-[13px] text-ink-3", className)}>{label} 정보 없음</span>;
  }
  const level = value >= 0.8 ? "높음" : value >= 0.6 ? "보통" : "낮음";
  const filled = Math.max(1, Math.round(value * 5));
  const color = value >= 0.8 ? "bg-primary" : value >= 0.6 ? "bg-[#6b8fd6]" : "bg-warning";
  return (
    <span className={cn("inline-flex items-center gap-2 text-[13px]", className)} aria-label={`${label} ${Math.round(value * 100)}% (${level})`}>
      <span aria-hidden className="inline-flex gap-0.5">
        {Array.from({ length: 5 }, (_, i) => (
          <span key={i} className={cn("h-3 w-1.5 rounded-[1px]", i < filled ? color : "bg-grid")} />
        ))}
      </span>
      <span aria-hidden className="tabular font-semibold text-ink">{Math.round(value * 100)}%</span>
      <span aria-hidden className="text-ink-2">{level}</span>
    </span>
  );
}
