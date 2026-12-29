"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { BarChart } from "@/components/charts/bar-chart";
import { ChartFrame } from "@/components/charts/chart-frame";
import { SERIES, CONTEXT } from "@/components/charts/palette";
import { Badge } from "@/components/ui/badge";
import { Panel } from "@/components/ui/panel";
import { formatDateTime, formatMonthDay } from "@/utils/format";
import { rehabApi, rk } from "../api";
import { ClinicalDisclaimer, QueryState } from "../common";
import { SESSION_STATUS, StatusPill } from "../labels";
import { useOrg } from "../use-org";
import { PatientListReal } from "./patient-list-real";

/** 치료사 대시보드(실제 API) — 모든 수치는 서버가 담당 환자 범위로 집계한 값이다. */
export function TherapistDashboardReal() {
  const { orgId } = useOrg();
  const q = useQuery({ queryKey: rk.dashboard(orgId), queryFn: () => rehabApi.therapistDashboard() });
  return (
    <QueryState query={q} loadingLabel="대시보드 불러오는 중">
      {(d) => (
        <div className="flex flex-col gap-6" data-testid="therapist-dashboard">
          <section aria-label="오늘의 환자 관리 현황" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {([
              ["담당 환자", d.assignedPatientCount, "명"],
              ["진행 중 프로그램", d.activePlanCount, "개"],
              ["확인 필요한 환자 기록", d.openReviewRequestCount, "건"],
              ["오늘 일정 · 수행", `${d.todayCompletedCount}/${d.todayScheduleCount}`, ""],
            ] as const).map(([label, value, unit]) => (
              <div key={label} className="rounded-xl border border-line bg-surface p-4">
                <p className="text-[13px] text-ink-3">{label}</p>
                <p className="mt-1 text-2xl font-bold text-navy tabular-nums">{value}<span className="ml-0.5 text-sm font-medium text-ink-3">{unit}</span></p>
              </div>
            ))}
          </section>
          <div className="grid gap-6 xl:grid-cols-[3fr_2fr]">
            <PatientListReal />
            <div className="flex flex-col gap-6">
              <Panel title="최근 운동 수행">
                {d.recentSessions.length ? (
                  <ul className="flex flex-col gap-2 text-[13.5px]">
                    {d.recentSessions.map((s) => (
                      <li key={s.id} className="flex flex-wrap items-center justify-between gap-2">
                        <Link href={`/therapist/patients/${s.patientId}`} className="font-semibold text-primary hover:underline">{s.patientName}</Link>
                        <span className="flex items-center gap-2"><StatusPill entry={SESSION_STATUS[s.status]} /><span className="text-ink-3">{formatDateTime(s.endedAt ?? s.startedAt)}</span></span>
                      </li>
                    ))}
                  </ul>
                ) : <p className="text-[13px] text-ink-3">최근 수행 기록이 없습니다.</p>}
              </Panel>
              <Panel title="최근 환자 상태 기록(자기보고)">
                {d.recentCheckIns.length ? (
                  <ul className="flex flex-col gap-2 text-[13.5px]">
                    {d.recentCheckIns.map((c) => (
                      <li key={c.id} className="flex flex-wrap items-center justify-between gap-2">
                        <Link href={`/therapist/patients/${c.patientId}`} className="font-semibold text-primary hover:underline">{c.patientName}</Link>
                        <span className="flex items-center gap-2">
                          {c.requestsTherapistReview && !c.acknowledgedAt ? <Badge tone="warning">확인 요청</Badge> : null}
                          <span className="text-ink-3">불편감 {c.discomfortScore ?? "-"}/10 · {formatDateTime(c.recordedAt)}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : <p className="text-[13px] text-ink-3">최근 상태 기록이 없습니다.</p>}
              </Panel>
            </div>
          </div>
          <div className="grid gap-6 xl:grid-cols-[3fr_2fr]">
            <ChartFrame title="주간 운동 수행 현황" description="최근 7일 담당 환자 일정 결과(건)" source="RE:MOVE 운동 일정 기록(서버 집계)" period={`${formatMonthDay(d.weekly[0]?.date ?? d.date)} ~ ${formatMonthDay(d.date)}`} legend={[{ label: "완료", color: SERIES[0] }, { label: "부분 완료", color: SERIES[2] }, { label: "미수행", color: CONTEXT }]} empty={d.weekly.every((p) => p.scheduled === 0)} emptyText="최근 7일 일정이 없습니다" table={{ caption: "주간 운동 수행 현황", columns: ["날짜", "예정", "완료", "부분 완료", "건너뜀", "미수행"], rows: d.weekly.map((p) => [formatMonthDay(p.date), p.scheduled, p.completed, p.partial, p.skipped, p.missed]) }}>
              <BarChart data={d.weekly.map((p) => ({ date: formatMonthDay(p.date), completed: p.completed, partial: p.partial, missed: p.missed }))} categoryKey="date" series={[{ key: "completed", label: "완료", color: SERIES[0] }, { key: "partial", label: "부분 완료", color: SERIES[2] }, { key: "missed", label: "미수행", color: CONTEXT }]} xLabel="날짜" yLabel="일정" yUnit="건" />
            </ChartFrame>
            <Panel title="최근 프로그램 변경 · 피드백">
              <ul className="flex flex-col gap-2 text-[13.5px]">
                {d.recentPlanChanges.map((v) => (
                  <li key={`${v.planId}-${v.version}`}><Link href={`/therapist/plans/${v.planId}`} className="font-semibold text-primary hover:underline">{v.patientName} · {v.title}</Link> <span className="text-ink-3">v{v.version} · {formatDateTime(v.createdAt)}</span></li>
                ))}
                {d.recentFeedback.map((f) => (
                  <li key={f.id} className="text-ink-2">피드백 {f.status === "PUBLISHED" ? "공개" : "초안"} · {f.patientName} <span className="text-ink-3">{formatDateTime(f.createdAt)}</span></li>
                ))}
                {!d.recentPlanChanges.length && !d.recentFeedback.length ? <li className="text-ink-3">최근 변경이 없습니다.</li> : null}
              </ul>
            </Panel>
          </div>
          <ClinicalDisclaimer />
        </div>
      )}
    </QueryState>
  );
}
