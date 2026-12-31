"use client";

import type { PostureAnalysisOutput, PostureComparisonView, PostureMetricResult } from "@remove/shared-types";
import { cn } from "@/lib/cn";
import { METRIC_LABEL, METRIC_STATUS_LABEL, VIEW_LABEL } from "@/features/pose-estimation/constants/posture-labels";
import { viewYaw } from "./metric-overlay";
import { SkeletonCanvas } from "./skeleton-canvas";

const scale = (v: number, unit: PostureMetricResult["unit"]) => (unit === "deg" ? v : v * 100);
const unitText = (unit: PostureMetricResult["unit"]) => (unit === "deg" ? "°" : "%");
const name = (code: string) => METRIC_LABEL[code]?.name ?? code;

/** 직전 결과와의 차이. 비교할 수 없는 조건이면 보여 주지 않는다. 늘고 줄어든 것이 좋고 나쁨을 뜻하지 않아 색으로 구분하지 않는다 */
export function deltaOf(code: string, comparison: PostureComparisonView | undefined): { text: string; spoken: string; limited: boolean } | null {
  const m = comparison?.metrics.find((x) => x.code === code);
  if (!m || m.delta === null || m.status === "NOT_COMPARABLE") return null;
  const v = Number(scale(m.delta, m.unit).toFixed(1));
  const u = m.unit === "deg" ? "°" : "%p";
  const limited = m.status === "COMPARISON_LIMITED";
  if (v === 0) return { text: "변화 없음", spoken: "직전과 같음", limited };
  return { text: `${Math.abs(v).toFixed(1)}${u} ${v > 0 ? "▲" : "▼"}`, spoken: `직전보다 ${Math.abs(v).toFixed(1)}${u} ${v > 0 ? "큼" : "작음"}`, limited };
}

/**
 * 자세 측정 결과의 X-ray 스타일 요약. 수치는 모두 서버가 계산한 실제 측정값이다.
 * 골격은 표준 모형이며 환자의 뼈·체형을 나타내지 않는다.
 */
export function PostureXrayView({ analysis, comparison, selected, onSelect }: { analysis: PostureAnalysisOutput; comparison?: PostureComparisonView; selected: string | null; onSelect: (code: string) => void }) {
  const angles = analysis.metrics.filter((m) => m.unit === "deg");
  const ratios = analysis.metrics.filter((m) => m.unit === "ratio");
  const sel = analysis.metrics.find((m) => m.code === selected) ?? null;
  const group = (title: string, items: PostureMetricResult[]) => (
    <section aria-label={title} className="flex flex-col gap-2.5">
      <h4 className="text-center text-[14px] font-semibold text-[#9fd8f0]">{title}</h4>
      <div className="grid grid-cols-2 gap-2.5 md:grid-cols-1">
        {items.map((m) => (
          <MetricCard key={m.code} metric={m} delta={deltaOf(m.code, comparison)} active={m.code === selected} onClick={() => onSelect(m.code)} />
        ))}
      </div>
    </section>
  );
  return (
    <section
      aria-label="자세 측정 요약"
      data-testid="posture-xray"
      className="overflow-hidden rounded-xl bg-[radial-gradient(ellipse_at_50%_35%,#15435c_0%,#0b2839_48%,#071b29_100%)] p-4 text-[#e8f6fc] md:p-6"
    >
      <div className="grid gap-5 md:grid-cols-[minmax(150px,190px)_minmax(0,1fr)_minmax(150px,190px)]">
        <div className="order-2 md:order-1">{group("기울기", angles)}</div>
        <div className="order-1 md:order-2">
          <SkeletonCanvas
            metric={selected}
            value={sel?.value ?? null}
            startYaw={viewYaw(analysis.captureView)}
            label={`표준 골격 모형${sel ? `. ${name(sel.code)} 측정 위치를 표시함` : ""}`}
          />
          <p className="mt-2 text-center text-[12px] leading-5 text-[#a9c9d8]">표준 골격 모형입니다. 실제 뼈나 체형을 촬영한 것이 아닙니다.</p>
          <p className="text-center text-[11px] leading-4 text-[#86a9ba]" lang="en">
            BodyParts3D, © The Database Center for Life Science licensed under{" "}
            <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer" className="underline focus-visible:outline-white">
              CC Attribution 4.0 International
            </a>
          </p>
        </div>
        <div className="order-3">{group("상대 위치", ratios)}</div>
      </div>
      {sel ? <RangeBar metric={sel} view={VIEW_LABEL[analysis.captureView]} /> : null}
    </section>
  );
}

function MetricCard({ metric: m, delta, active, onClick }: { metric: PostureMetricResult; delta: ReturnType<typeof deltaOf>; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      data-testid={`xray-card-${m.code}`}
      className={cn(
        "flex min-h-[104px] flex-col justify-between rounded-lg border bg-[#123a4f]/70 p-3 text-left transition-colors hover:bg-[#194a63] focus-visible:outline-white",
        active ? "border-[#f4cf5e]" : "border-[#2c5a70]",
      )}
    >
      <span className="text-[13px] font-medium leading-[1.35]">{name(m.code)}</span>
      <span className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2">
        {m.value === null ? (
          <span className="text-[15px] font-semibold text-[#a9c9d8]">측정 불가</span>
        ) : (
          <span className="text-[25px] font-bold leading-none tabular-nums">
            {scale(m.value, m.unit).toFixed(1)}
            <span className="ml-0.5 text-[14px] font-medium text-[#a9c9d8]">{unitText(m.unit)}</span>
          </span>
        )}
        {delta ? (
          <span className="text-[12px] tabular-nums text-[#a9dcf2]">
            <span aria-hidden>{delta.text}</span>
            <span className="sr-only">{delta.spoken}</span>
            {delta.limited ? <span className="block text-right text-[11px]">제한적 비교</span> : null}
          </span>
        ) : null}
      </span>
      {m.qualityStatus === "LIMITED" ? <span className="mt-1 text-[11.5px] text-[#f4cf5e]">{METRIC_STATUS_LABEL.LIMITED}</span> : null}
    </button>
  );
}

/** 기록 중 측정값이 퍼진 범위(최솟값~최댓값, 진한 부분 = 가운데 절반). 정상 범위가 아니다 */
function RangeBar({ metric: m, view }: { metric: PostureMetricResult; view: string }) {
  if (m.value === null || m.min === null || m.max === null) {
    return <p className="mt-5 text-center text-[13px] text-[#a9c9d8]">{name(m.code)}: 이 기록에서는 측정하지 못했습니다.</p>;
  }
  const span = m.max - m.min;
  const at = (v: number) => (span === 0 ? 50 : ((v - m.min!) / span) * 100);
  const f = (v: number) => `${scale(v, m.unit).toFixed(1)}${unitText(m.unit)}`;
  return (
    <div className="mx-auto mt-5 max-w-[560px]" data-testid="xray-range">
      <p className="mb-2.5 text-center text-[13px]">
        {name(m.code)} · 기록 중 측정된 범위({view}, {m.validSamples}프레임)
      </p>
      <div className="relative h-2 rounded-full bg-[#2c5a70]" aria-hidden>
        {m.q1 !== null && m.q3 !== null ? <div className="absolute h-2 rounded-full bg-[#7fd4f5]" style={{ left: `${at(m.q1)}%`, width: `${Math.max(1, at(m.q3) - at(m.q1))}%` }} /> : null}
        <div className="absolute top-1/2 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[#0b2839] bg-[#f4cf5e]" style={{ left: `${at(m.value)}%` }} />
      </div>
      <dl className="mt-2 flex justify-between text-[12px] tabular-nums text-[#a9c9d8]">
        <div>
          <dt className="inline">최소 </dt>
          <dd className="inline">{f(m.min)}</dd>
        </div>
        <div className="text-[#f4cf5e]">
          <dt className="inline">대표값 </dt>
          <dd className="inline">{f(m.value)}</dd>
        </div>
        <div>
          <dt className="inline">최대 </dt>
          <dd className="inline">{f(m.max)}</dd>
        </div>
      </dl>
    </div>
  );
}
