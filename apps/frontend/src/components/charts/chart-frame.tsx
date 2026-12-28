import type { ReactNode } from "react";
import { EmptyState } from "@/components/ui/empty-state";
import { cn } from "@/lib/cn";

export interface ChartTable {
  caption: string;
  columns: string[];
  rows: Array<Array<string | number>>;
}

export interface ChartFrameProps {
  title: string;
  /** 축 단위·분석 조건 */
  description?: ReactNode;
  /** 데이터 출처 (필수) */
  source: string;
  /** 측정 시간 또는 분석 기간 (필수) */
  period: string;
  legend?: Array<{ label: string; color: string; dashed?: boolean }>;
  table: ChartTable;
  empty?: boolean;
  emptyText?: string;
  height?: number;
  children: ReactNode;
  className?: string;
  headingLevel?: 2 | 3;
}

/**
 * 모든 차트의 공통 틀: 제목·단위·출처·기간·범례 + 스크린 리더/키보드 사용자용 "표로 보기".
 * 데이터가 없으면 임의의 그래프를 그리지 않고 빈 상태를 보여 준다.
 */
export function ChartFrame({ title, description, source, period, legend, table, empty, emptyText, height = 260, children, className, headingLevel = 3 }: ChartFrameProps) {
  const H = headingLevel === 2 ? "h2" : "h3";
  return (
    <figure className={cn("flex flex-col gap-3", className)}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div>
          <H className="text-[15px] font-bold text-navy">{title}</H>
          {description ? <p className="mt-0.5 text-[13px] text-ink-2">{description}</p> : null}
        </div>
        {legend && legend.length > 1 ? (
          <ul aria-label="범례" className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {legend.map((l) => (
              <li key={l.label} className="flex items-center gap-1.5 text-[13px] text-ink">
                <svg aria-hidden width="22" height="8">
                  <line x1="1" y1="4" x2="21" y2="4" stroke={l.color} strokeWidth="2.5" strokeDasharray={l.dashed ? "4 3" : undefined} strokeLinecap="round" />
                </svg>
                {l.label}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {empty ? (
        <EmptyState title={emptyText ?? "표시할 측정 데이터가 없습니다"} description="데이터가 없을 때는 그래프를 그리지 않습니다." className="py-8" />
      ) : (
        <div aria-hidden style={{ height }} className="w-full min-w-0">
          {children}
        </div>
      )}
      <figcaption className="flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-ink-2">
        <span>출처: {source}</span>
        <span>기간: {period}</span>
      </figcaption>
      {!empty ? (
        <details className="group text-[13px]">
          <summary className="inline-flex min-h-9 cursor-pointer items-center font-semibold text-primary">표로 보기</summary>
          <div className="mt-2 max-h-64 overflow-auto rounded-md border border-line">
            <table className="w-full text-left">
              <caption className="sr-only">{table.caption}</caption>
              <thead className="sticky top-0 bg-canvas">
                <tr>
                  {table.columns.map((c) => (
                    <th key={c} scope="col" className="px-3 py-2 font-semibold text-ink-2">
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {table.rows.map((r, i) => (
                  <tr key={i}>
                    {r.map((v, j) => (
                      <td key={j} className="tabular px-3 py-1.5 text-ink">
                        {v}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      ) : null}
    </figure>
  );
}
