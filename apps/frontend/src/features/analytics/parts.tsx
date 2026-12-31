"use client";

import type { AnalyticsPeriod, AnalyticsPeriodKey, MeasurementCounts } from "@remove/shared-types";
import { ANALYTICS_PERIODS } from "@remove/shared-types";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useOrg } from "@/features/rehab/use-org";
import { formatDateTime } from "@/utils/format";
import { analyticsKey, type PeriodFilter } from "./api";
import { PERIOD_LABEL, periodText } from "./labels";

/** 기간이 바뀌는 동안 앞 결과를 흐리게 남기고 '새로 계산하는 중'을 알린다. 권한 오류는 다시 시도하지 않는다. */
export function useAnalytics<T>(subject: string, part: string, f: PeriodFilter, load: () => Promise<T>, extra: object = {}) {
  const { orgId, membership } = useOrg();
  return useQuery({ queryKey: analyticsKey({ org: orgId, member: membership?.id ?? "none" }, subject, part, f, extra), queryFn: load, placeholderData: keepPreviousData, retry: false, staleTime: 30_000 });
}

/** 기간 고르기. 날짜는 기관 시간대의 달력 날짜이고 오늘을 포함한다. */
export function PeriodPicker({ value, onChange, children }: { value: PeriodFilter; onChange: (f: PeriodFilter) => void; children?: ReactNode }) {
  const [custom, setCustom] = useState<{ from: string; to: string } | null>(value.period === "CUSTOM" ? { from: value.from!, to: value.to! } : null);
  const invalid = custom && (!custom.from || !custom.to ? "시작일과 종료일을 모두 고르세요." : custom.from > custom.to ? "종료일이 시작일보다 빠릅니다." : null);
  return (
    <div className="flex flex-wrap items-end gap-3" role="group" aria-label="조회 조건">
      <Field id="an-period" label="기간" className="w-40">
        <Select
          id="an-period"
          value={custom ? "CUSTOM" : value.period}
          options={ANALYTICS_PERIODS.map((p) => ({ value: p, label: PERIOD_LABEL[p] }))}
          onChange={(e) => {
            const period = e.target.value as AnalyticsPeriodKey;
            if (period === "CUSTOM") return setCustom({ from: "", to: "" });
            setCustom(null);
            onChange({ period });
          }}
        />
      </Field>
      {custom ? (
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!invalid) onChange({ period: "CUSTOM", ...custom });
          }}
        >
          <Field id="an-from" label="시작일" className="w-40"><Input id="an-from" type="date" value={custom.from} onChange={(e) => setCustom({ ...custom, from: e.target.value })} /></Field>
          <Field id="an-to" label="종료일" className="w-40"><Input id="an-to" type="date" value={custom.to} onChange={(e) => setCustom({ ...custom, to: e.target.value })} /></Field>
          <Button type="submit" variant="secondary" disabled={Boolean(invalid)}>적용</Button>
          {invalid && (custom.from || custom.to) ? <p role="alert" className="pb-3 text-[13px] text-danger">{invalid}</p> : null}
        </form>
      ) : null}
      {children}
    </div>
  );
}

/** 결과 위의 기간·계산 시각. 다시 계산하는 동안에는 앞 결과임을 알린다. */
export function Computed({ data, stale, children }: { data: { period: AnalyticsPeriod; generatedAt: string }; stale: boolean; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-5" aria-busy={stale}>
      <p className="text-[13px] text-ink-2" role="status">
        {stale ? "새 조건으로 다시 계산하는 중입니다. 아래는 앞 조건의 결과입니다." : `${periodText(data.period)} · ${formatDateTime(data.generatedAt)} 계산`}
      </p>
      <div className={stale ? "flex flex-col gap-5 opacity-60" : "flex flex-col gap-5"}>{children}</div>
    </div>
  );
}

export function Stats({ rows }: { rows: [label: string, value: string | number, hint?: string][] }) {
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3 lg:grid-cols-4">
      {rows.map(([k, v, hint]) => (
        <div key={k}>
          <dt className="text-[13px] text-ink-2">{k}</dt>
          <dd className="tabular text-lg font-bold text-navy">{typeof v === "number" ? v.toLocaleString("ko-KR") : v}</dd>
          {hint ? <dd className="text-[12.5px] text-ink-3">{hint}</dd> : null}
        </div>
      ))}
    </dl>
  );
}

export const countRows = (c: MeasurementCounts): [string, number, string?][] => [
  ["촬영 세션", c.sessions, "다시 분석해도 한 번만 셉니다"],
  ["확정(검토 완료)", c.confirmed],
  ["검토 전", c.pendingReview],
  ["검토 제외", c.rejected],
  ["품질 제한적", c.limitedQuality],
  ["품질 부족", c.insufficientQuality, "값을 통계에 넣지 않습니다"],
];
