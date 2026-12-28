import { cn } from "@/lib/cn";
import { ProgressBar } from "@/components/ui/progress-bar";

export type QualityGrade = "GOOD" | "FAIR" | "POOR";

export function gradeQuality(validFrameRatio: number | null): QualityGrade | null {
  if (validFrameRatio == null) return null;
  return validFrameRatio >= 0.8 ? "GOOD" : validFrameRatio >= 0.6 ? "FAIR" : "POOR";
}

const text: Record<QualityGrade, { label: string; mark: string; hint: string; cls: string }> = {
  GOOD: { label: "좋음", mark: "✓", hint: "필수 관절이 안정적으로 인식되었습니다.", cls: "text-success" },
  FAIR: { label: "보통", mark: "!", hint: "일부 프레임에서 관절이 가려졌습니다. 결과를 참고용으로 확인하세요.", cls: "text-warning" },
  POOR: { label: "낮음", mark: "×", hint: "유효 프레임이 60% 미만입니다. 조명과 거리를 조정해 다시 측정하세요.", cls: "text-danger" },
};

/** 측정 품질: 유효 프레임 비율 + 등급 + 행동 안내. 품질이 낮은 결과를 정상처럼 표시하지 않는다. */
export function MeasurementQuality({ validFrameRatio, qualityScore, className, compact }: { validFrameRatio: number | null; qualityScore?: number | null; className?: string; compact?: boolean }) {
  const grade = gradeQuality(validFrameRatio);
  if (!grade) return <p className={cn("text-sm text-ink-3", className)}>측정 품질 정보 없음</p>;
  const t = text[grade];
  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[13px] font-medium text-ink-2">측정 품질</span>
        <span className={cn("text-[15px] font-bold", t.cls)}>
          <span aria-hidden>{t.mark} </span>
          {t.label}
        </span>
      </div>
      <ProgressBar value={validFrameRatio} label="유효 프레임 비율" tone={grade === "GOOD" ? "primary" : grade === "FAIR" ? "warning" : "danger"} size="sm" />
      {qualityScore != null ? <p className="text-[12.5px] text-ink-2">품질 점수 <span className="tabular font-semibold text-ink">{qualityScore.toFixed(2)}</span> / 1.00</p> : null}
      {!compact ? <p className="text-[13px] leading-relaxed text-ink-2">{t.hint}</p> : null}
    </div>
  );
}
