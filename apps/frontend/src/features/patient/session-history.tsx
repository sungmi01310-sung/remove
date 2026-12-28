"use client";

import { useState } from "react";
import { ChartFrame } from "@/components/charts/chart-frame";
import { LazyBarChart, LazyDonutChart } from "@/components/charts/lazy";
import { SERIES } from "@/components/charts/palette";
import { Select } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import type { MotionSessionDetail } from "@/types/domain";
import { formatDateTime, formatDuration, formatPercent } from "@/utils/format";

/** 환자 수행 기록: 상태 필터 + 세션별 횟수 막대 + 완료 비율 도넛 + 목록 */
export function SessionHistory({ sessions }: { sessions: MotionSessionDetail[] }) {
  const [filter, setFilter] = useState("");
  const rows = sessions.filter((s) => !filter || s.status === filter);
  const done = sessions.filter((s) => s.status === "COMPLETED").length;
  const other = sessions.length - done;
  const chartData = [...sessions].reverse().filter((s) => s.status === "COMPLETED").map((s) => ({ label: s.startedAt ? formatDateTime(s.startedAt).slice(5, 16) : "—", reps: s.detectedRepetitions, target: s.targetRepetitionsSnapshot }));
  const period = sessions.length ? `${formatDateTime(sessions.at(-1)!.startedAt!).slice(0, 12)} ~ ${formatDateTime(sessions[0]!.startedAt!).slice(0, 12)}` : "—";
  return (
    <div className="flex flex-col gap-6">
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <section className="rounded-lg border border-line bg-surface p-5" aria-label="세션별 반복 횟수">
          <ChartFrame
            title="세션별 측정 횟수"
            description="완료 세션만 · 세로축: 횟수(회)"
            source="시연용 가상 데이터 · mocks/motion-sessions.ts"
            period={period}
            legend={[{ label: "측정 횟수", color: SERIES[0] }, { label: "목표 횟수", color: SERIES[1] }]}
            empty={chartData.length === 0}
            table={{ caption: "세션별 횟수", columns: ["세션", "측정", "목표"], rows: chartData.map((d) => [d.label, d.reps ?? "—", d.target ?? "—"]) }}
          >
            <LazyBarChart data={chartData} categoryKey="label" series={[{ key: "reps", label: "측정 횟수", color: SERIES[0] }, { key: "target", label: "목표 횟수", color: SERIES[1] }]} xLabel="세션 일시" yLabel="횟수 (회)" yUnit="회" />
          </ChartFrame>
        </section>
        <section className="rounded-lg border border-line bg-surface p-5" aria-label="세션 완료 비율">
          <ChartFrame
            title="세션 결과 비율"
            description="완료 vs 실패·취소"
            source="시연용 가상 데이터"
            period={period}
            legend={[{ label: "완료", color: SERIES[0] }, { label: "실패·취소", color: "#9FB0C6" }]}
            height={200}
            table={{ caption: "세션 결과", columns: ["구분", "세션 수"], rows: [["완료", done], ["실패·취소", other]] }}
          >
            <LazyDonutChart segments={[{ label: "완료", value: done, color: SERIES[0] }, { label: "실패·취소", value: other, color: "#9FB0C6" }]} centerValue={`${done}/${sessions.length}`} centerLabel="완료 세션" unit="회" />
          </ChartFrame>
        </section>
      </div>
      <section aria-labelledby="hist-list" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 id="hist-list" className="text-[17px] font-bold text-navy">세션 목록</h2>
          <label className="flex items-center gap-2 text-sm text-ink-2">
            상태
            <Select value={filter} onChange={(e) => setFilter(e.target.value)} options={[{ value: "", label: "전체" }, { value: "COMPLETED", label: "완료" }, { value: "FAILED", label: "실패" }, { value: "CANCELLED", label: "취소" }]} className="w-32" />
          </label>
        </div>
        <ul className="flex flex-col gap-2" aria-live="polite">
          {rows.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-x-5 gap-y-1 rounded-lg border border-line bg-surface px-4 py-3.5">
              <span className="tabular w-36 text-[14px] text-ink-2">{s.startedAt ? formatDateTime(s.startedAt) : "—"}</span>
              <span className="min-w-[11rem] flex-1 text-[16px] font-semibold text-ink">{s.exerciseName}</span>
              <span className="tabular text-[15px] text-ink">{s.detectedRepetitions == null ? "횟수 미확정" : `${s.detectedRepetitions} / ${s.targetRepetitionsSnapshot}회`}</span>
              <span className="tabular text-[14px] text-ink-2">{formatDuration(s.durationMs)} · 유효 {formatPercent(s.totalFrameCount ? (s.validFrameCount ?? 0) / s.totalFrameCount : null)}</span>
              <StatusBadge kind="session" status={s.status} />
              {s.failureReason ? <p className="basis-full text-[13px] text-ink-2">{s.failureReason}</p> : null}
            </li>
          ))}
          {rows.length === 0 ? <li className="py-6 text-center text-sm text-ink-2">해당 상태의 세션이 없습니다.</li> : null}
        </ul>
      </section>
    </div>
  );
}
