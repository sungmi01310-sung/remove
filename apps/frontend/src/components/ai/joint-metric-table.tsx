import type { AssessmentMetricView } from "@remove/shared-types";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatDelta, formatMetric } from "@/utils/format";
import { ConfidenceIndicator } from "./confidence-indicator";

const sideLabel: Record<string, string> = { LEFT: "왼쪽", RIGHT: "오른쪽", BILATERAL: "양측", NONE: "—" };

export interface JointMetricTableProps {
  metrics: AssessmentMetricView[];
  previous?: AssessmentMetricView[];
  labels: Record<string, string>;
  caption: string;
}

/** 관절·자세 지표 표. 이전 측정과의 차이는 부호 있는 수치로만 표시(개선·악화 판정 없음). */
export function JointMetricTable({ metrics, previous, labels, caption }: JointMetricTableProps) {
  const prev = new Map(previous?.map((m) => [m.metricCode, m]));
  return (
    <div className="overflow-x-auto" role="region" aria-label={caption} tabIndex={0}>
      <table className="w-full min-w-[520px] text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="text-[12.5px] text-ink-2">
          <tr className="border-b border-line">
            <th scope="col" className="py-2 pr-3 font-semibold">지표</th>
            <th scope="col" className="py-2 pr-3 font-semibold">부위</th>
            <th scope="col" className="py-2 pr-3 text-right font-semibold">측정값</th>
            {previous ? <th scope="col" className="py-2 pr-3 text-right font-semibold">이전 대비</th> : null}
            <th scope="col" className="py-2 pr-3 font-semibold">신뢰도</th>
            <th scope="col" className="py-2 font-semibold">상태</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {metrics.map((m) => {
            const p = prev.get(m.metricCode);
            const delta = m.value != null && p?.value != null ? m.value - p.value : null;
            const digits = m.unit === "normalized_coordinate" ? 3 : 1;
            return (
              <tr key={m.metricCode}>
                <th scope="row" className="py-2.5 pr-3 font-medium text-ink">{labels[m.metricCode] ?? m.metricCode}</th>
                <td className="py-2.5 pr-3 text-ink-2">{sideLabel[m.bodySide]}</td>
                <td className="tabular py-2.5 pr-3 text-right font-semibold text-navy">{formatMetric(m.value, m.unit, digits)}</td>
                {previous ? <td className="tabular py-2.5 pr-3 text-right text-ink">{p ? formatDelta(delta, m.unit, digits) : "이전 없음"}</td> : null}
                <td className="py-2.5 pr-3"><ConfidenceIndicator value={m.confidence} /></td>
                <td className="py-2.5"><StatusBadge kind="metric" status={m.status} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
