"use client";

import type { AnalyticsComparison, AnalyticsMetricDefinition, MeasurementAnalytics, MetricSeries } from "@remove/shared-types";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ValuesHiddenNotice } from "@/components/ai/values-hidden-notice";
import { ChartFrame } from "@/components/charts/chart-frame";
import { CONTEXT, SERIES } from "@/components/charts/palette";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { Panel } from "@/components/ui/panel";
import { Select } from "@/components/ui/select";
import { Table, TableContainer, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { exerciseApi, exerciseKeys } from "@/features/pose-estimation/api/exercise.api";
import { AngleTimeSeriesChart, toAngleRows } from "@/features/pose-estimation/components/exercise-charts";
import { QueryState } from "@/features/rehab/common";
import { useOrg } from "@/features/rehab/use-org";
import { formatDateTime } from "@/utils/format";
import { analyticsApi, type PeriodFilter } from "./api";
import { MetricLineChart } from "./charts";
import { deltaText, periodText, REASON_LABEL, valueText } from "./labels";
import { Stats, useAnalytics } from "./parts";

export function ChangeText({ change, metric }: { change: AnalyticsComparison; metric: AnalyticsMetricDefinition }) {
  const why = change.reasons.map((r) => REASON_LABEL[r]).join(", ");
  if (change.delta === null) return <span className="text-ink-2">{why || "비교할 수 없습니다"}</span>;
  return (
    <span>
      <span className="tabular font-semibold">{deltaText(change.delta, metric.unit, metric.displayPrecision)}</span>
      {change.percent === null ? null : <span className="tabular text-ink-2"> ({change.percent > 0 ? "+" : ""}{change.percent.toFixed(1)}%)</span>}
      {why ? <span className="block text-[12.5px] text-ink-2">{why}</span> : null}
    </span>
  );
}

/**
 * 측정값 변화. 조건(촬영 방향·운동·측면·촬영 규칙·분석 주 버전)이 다른 기록은 나눠서 보여 준다.
 * 늘거나 준 것을 좋고 나쁨으로 표시하지 않는다.
 */
export function MeasurementSection({ data, patientId, filter }: { data: MeasurementAnalytics; patientId?: string; filter: PeriodFilter }) {
  const groups = [...new Map(data.series.map((s) => [s.group.key, s.group])).values()];
  const [groupKey, setGroup] = useState("");
  const [metricId, setMetric] = useState("");
  const group = groups.find((g) => g.key === groupKey) ?? groups[0];
  const own = data.series.filter((s) => s.group.key === group?.key);
  const series = own.find((s) => s.metricId === metricId) ?? own[0];
  const def = (id: string) => data.metrics.find((m) => m.metricId === id)!;
  if (data.valuesHidden) return <Panel title="측정값 변화"><ValuesHiddenNotice /></Panel>;
  if (!group || !series) return <Panel title="측정값 변화"><EmptyState title="이 기간에 표시할 확정 측정값이 없습니다" description="기간을 넓히거나, 검토하지 않은 결과가 있으면 먼저 검토하세요." /></Panel>;
  const metric = def(series.metricId);
  return (
    <>
      <Panel title="측정값 변화" description="세션마다 값 하나를 씁니다. 촬영 조건이 다른 기록은 섞지 않습니다.">
        <div className="mb-4 flex flex-wrap gap-3">
          <Field id="an-group" label="촬영 조건" className="min-w-52"><Select id="an-group" value={group.key} onChange={(e) => setGroup(e.target.value)} options={groups.map((g) => ({ value: g.key, label: g.label }))} /></Field>
          <Field id="an-metric" label="지표" className="min-w-52"><Select id="an-metric" value={series.metricId} onChange={(e) => setMetric(e.target.value)} options={own.map((s) => ({ value: s.metricId, label: def(s.metricId).label }))} /></Field>
        </div>
        <MetricLineChart metric={metric} series={series} timezone={data.period.timezone} period={periodText(data.period)} />
        <div className="mt-5 border-t border-line pt-4"><Aggregates metric={metric} series={series} /></div>
        {patientId ? <PeriodChange patientId={patientId} metric={metric} groupKey={group.key} filter={filter} /> : null}
      </Panel>
      <Panel title="이 조건의 모든 지표" description="직전 측정과의 차이는 산술 차이이며 좋아졌거나 나빠졌다는 뜻이 아닙니다.">
        <TableContainer label="지표별 요약">
          <Table>
            <THead><TR><TH>지표</TH><TH numeric>최근 값</TH><TH numeric>중앙값</TH><TH numeric>최소~최대</TH><TH numeric>값이 있는 세션</TH><TH>직전 측정과의 차이</TH></TR></THead>
            <TBody>
              {own.map((s) => {
                const m = def(s.metricId);
                const v = (x: number | null) => valueText(x, m.unit, m.displayPrecision);
                return (
                  <TR key={s.metricId}>
                    <TD>{m.label}</TD>
                    <TD numeric>{v(s.aggregate.latest)}</TD>
                    <TD numeric>{m.supportedAggregation.includes("MEDIAN") ? v(s.aggregate.median) : "계산하지 않음"}</TD>
                    <TD numeric>{s.aggregate.min === null ? "–" : `${v(s.aggregate.min)} ~ ${v(s.aggregate.max)}`}</TD>
                    <TD numeric>{s.aggregate.sessions} / {s.totalSessions}</TD>
                    <TD><ChangeText change={s.change} metric={m} /></TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        </TableContainer>
      </Panel>
    </>
  );
}

function Aggregates({ metric, series: { aggregate: a } }: { metric: AnalyticsMetricDefinition; series: MetricSeries }) {
  const v = (x: number | null) => valueText(x, metric.unit, metric.displayPrecision);
  const spread = a.sessions < 2 ? "세션 2회부터 계산" : null;
  return (
    <Stats
      rows={[
        ["최근 값", v(a.latest), a.latestAt ? formatDateTime(a.latestAt) : undefined],
        ...(metric.supportedAggregation.includes("MEDIAN")
          ? ([["중앙값", v(a.median), `세션 ${a.sessions}회`], ["가운데 50% 범위(IQR)", spread ?? v(a.iqr)], ["중앙값과의 거리(MAD)", spread ?? v(a.mad)]] as [string, string, string?][])
          : ([["값이 있는 세션", `${a.sessions}회`, "촬영 길이에 따라 달라지는 개수라 중앙값을 만들지 않습니다"]] as [string, string, string?][])),
      ]}
    />
  );
}

function PeriodChange({ patientId, metric, groupKey, filter }: { patientId: string; metric: AnalyticsMetricDefinition; groupKey: string; filter: PeriodFilter }) {
  const q = useAnalytics(patientId, "compare", filter, () => analyticsApi.compare(patientId, metric.metricId, filter), { metricId: metric.metricId });
  if (!q.data || q.isPlaceholderData) return null;
  const g = q.data.groups.find((x) => x.group.key === groupKey);
  return (
    <div className="mt-4 border-t border-line pt-4 text-sm" data-testid="period-change">
      <h3 className="font-semibold text-navy">앞 기간과 비교</h3>
      {q.data.previousPeriod ? (
        <p className="mt-1">
          {periodText(q.data.previousPeriod)}({g?.previous.sessions ?? 0}회)과 이번 기간({g?.current.sessions ?? 0}회)의 {metric.supportedAggregation.includes("MEDIAN") ? "중앙값" : "최근 값"} 차이:{" "}
          {g ? <ChangeText change={g.comparison} metric={metric} /> : "비교할 값이 없습니다"}
        </p>
      ) : <p className="mt-1 text-ink-2">전체 기간은 앞 기간이 없어 비교하지 않습니다.</p>}
    </div>
  );
}

/** 가장 최근 확정 결과의 관절 각도(저장된 시계열). 가장 높고 낮은 점과 끊긴 곳을 남기고 점 수만 줄인다. */
export function JointAngleTimeSeries({ resultId }: { resultId: string }) {
  const { orgId } = useOrg();
  const detail = useQuery({ queryKey: exerciseKeys.detail(orgId, resultId), queryFn: () => exerciseApi.detail(resultId), retry: false });
  const ts = useQuery({ queryKey: exerciseKeys.timeSeries(orgId, resultId), queryFn: () => exerciseApi.timeSeries(resultId), enabled: Boolean(detail.data?.timeSeriesAvailable), retry: false });
  if (detail.data && !detail.data.timeSeriesAvailable) return <EmptyState title="저장된 관절 각도 시계열이 없습니다" />;
  return (
    <QueryState query={ts} loadingLabel="관절 각도 불러오는 중">
      {(d) => {
        const rows = toAngleRows(d.timeSeries);
        return (
          <ChartFrame
            title="가장 최근 확정 결과의 관절 각도"
            description="영상에서 추정한 각도입니다. 임상 관절가동범위(ROM)가 아닙니다."
            source="운동 동작 분석 시계열"
            period={detail.data ? formatDateTime(detail.data.createdAt) : "–"}
            legend={[{ label: "원본", color: CONTEXT }, { label: "평활", color: SERIES[0] }]}
            empty={rows.every((r) => r.smoothed === null && r.raw === null)}
            table={{ caption: "관절 각도", columns: ["시간(초)", "원본(°)", "평활(°)"], rows: rows.map((r) => [r.t, r.raw ?? "측정값 없음", r.smoothed ?? "측정값 없음"]) }}
          >
            <AngleTimeSeriesChart rows={rows} repetitions={detail.data?.analysis.repetitions ?? []} />
          </ChartFrame>
        );
      }}
    </QueryState>
  );
}
