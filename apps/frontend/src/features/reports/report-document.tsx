import { type ChartLayout, layoutBarChart, layoutLineChart, refText, REPORT_CHART_COLORS as C, type ReportContent, type ReportElement, valueText } from "@remove/shared-types";
import { Badge } from "@/components/ui/badge";
import { Table, TableContainer, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Stats } from "@/features/analytics/parts";

const Ref = ({ refs }: { refs: number[] }) => (refs.length ? <span className="text-[12px] text-primary"> [{refText(refs)}]</span> : null);

/** PDF와 같은 배치 계산으로 그린다 */
function ReportChart({ chart, label }: { chart: ChartLayout; label: string }) {
  return (
    <svg viewBox={`0 0 ${chart.width} ${chart.height}`} role="img" aria-label={label} className="h-auto w-full">
      {chart.primitives.map((p, i) => {
        if (p.t === "line") return <line key={i} x1={p.x1} y1={p.y1} x2={p.x2} y2={p.y2} stroke={p.role === "axis" ? C.axis : C.grid} />;
        if (p.t === "path") return <path key={i} d={p.d} fill="none" stroke={C.series} strokeWidth={1.6} strokeLinejoin="round" />;
        if (p.t === "circle") return <circle key={i} cx={p.cx} cy={p.cy} r={p.r} fill={p.hollow ? "#fff" : C.series} stroke={p.hollow ? C.series : "#fff"} strokeWidth={1.2} />;
        if (p.t === "rect") return <rect key={i} x={p.x} y={p.y} width={p.width} height={p.height} rx={1.5} fill={C.series} />;
        const value = p.role === "value";
        return <text key={i} x={p.x} y={p.y} textAnchor={p.anchor} fontSize={value ? 9.5 : 8.5} fontWeight={value ? 700 : 400} fill={value ? C.value : C.tick}>{p.text}</text>;
      })}
    </svg>
  );
}

function Element({ e }: { e: ReportElement }) {
  switch (e.type) {
    case "HEADING":
      return <h4 className="mt-2 font-bold text-navy">{e.text}</h4>;
    case "PARAGRAPH":
      return (
        <div className={e.label ? "grid gap-1 text-[15px] sm:grid-cols-[8rem_1fr]" : "text-[15px]"}>
          {e.label ? <b className="text-navy">{e.label}</b> : null}
          <p className="whitespace-pre-line break-words">{e.origin === "AI_ASSISTED" ? <><Badge tone="ai">AI 보조</Badge> </> : null}{e.text}<Ref refs={e.refs} /></p>
        </div>
      );
    case "STATS":
      return <Stats rows={e.items.map((i) => [i.label, i.value])} />;
    case "TABLE":
      return (
        <div className="flex flex-col gap-2">
          <p className="text-sm font-bold text-navy" aria-hidden>{e.caption}</p>
          <TableContainer label={e.caption}>
            <Table>
              <THead><TR>{e.columns.map((c, i) => <TH key={i} numeric={c.align === "right"}>{c.label}</TH>)}</TR></THead>
              <TBody>{e.rows.map((r, i) => <TR key={i}>{r.map((x, j) => <TD key={j} numeric={e.columns[j]!.align === "right"}>{x}</TD>)}</TR>)}</TBody>
            </Table>
          </TableContainer>
        </div>
      );
    case "LINE_CHART":
      return (
        <figure className="min-w-0 max-w-xl">
          <figcaption className="text-sm"><b className="block text-navy">{e.title}</b><span className="text-ink-2">{e.subtitle}<Ref refs={e.refs} /></span></figcaption>
          <ReportChart chart={layoutLineChart(e.points, (n) => valueText(n, e.unit, e.precision), e.precision)} label={`${e.title} 변화`} />
        </figure>
      );
    case "BAR_CHART":
      return <figure className="max-w-3xl"><figcaption className="text-sm font-bold text-navy">{e.title}</figcaption><ReportChart chart={layoutBarChart(e.bars)} label={e.title} /></figure>;
    case "WARNING":
      return <p className="rounded-md border border-[#f6dcb5] bg-warning-50 px-3 py-2 text-sm font-semibold text-[#78350f]">{e.text}</p>;
    case "NOTE":
      return <p className="text-[13px] text-ink-2">{e.text}</p>;
  }
}

/** 서버가 만든 내용을 그대로 보여 준다. PDF와 같은 데이터이고, 글은 모두 글자로만 넣는다. */
export function ReportDocument({ content }: { content: ReportContent }) {
  return (
    <div className="flex flex-col gap-8" data-testid="report-document">
      {content.sections.map((s) => {
        const charts = s.elements.filter((e) => e.type === "LINE_CHART");
        const first = s.elements.findIndex((e) => e.type === "LINE_CHART");
        return (
          <section key={s.type} aria-label={s.title} className="flex flex-col gap-3">
            <h3 className="border-b-2 border-primary pb-1.5 text-lg font-bold text-navy">{s.title}</h3>
            {s.elements.map((e, i) => (i === first ? <div key={i} className="grid gap-5 md:grid-cols-2">{charts.map((c, k) => <Element key={k} e={c} />)}</div> : e.type === "LINE_CHART" ? null : <Element key={i} e={e} />))}
          </section>
        );
      })}
    </div>
  );
}
