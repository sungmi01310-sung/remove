"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { Panel } from "@/components/ui/panel";
import { formatDateTime, formatMonthDay } from "@/utils/format";
import { rehabApi, rk } from "./api";
import { QueryState } from "./common";
import { PERFORMANCE_STATUS, SCHEDULE_STATUS, SESSION_STATUS, StatusPill, targetText } from "./labels";
import { useOrg } from "./use-org";

/** 환자 수행 기록(실제 API) */
export function MySessionsReal() {
  const { orgId } = useOrg();
  const q = useQuery({ queryKey: rk.sessions(orgId, "me"), queryFn: () => rehabApi.mySessions({ limit: 30 }) });
  return (
    <Panel title="운동 수행 기록" description="직접 입력한 수동 기록입니다. 목표는 수행 당시 프로그램 기준입니다." action={<Link href="/patient/progress" className="text-sm font-semibold text-primary">이행 현황 보기</Link>}>
      <QueryState query={q} isEmpty={(d) => d.length === 0} empty={{ title: "수행 기록이 없습니다", description: "오늘의 운동에서 운동을 시작하면 기록이 쌓입니다." }}>
        {(rows) => (
          <ul className="flex flex-col gap-3">
            {rows.map((s) => (
              <li key={s.id} className="rounded-lg border border-line p-3">
                <div className="flex flex-wrap items-center gap-2"><span className="font-semibold text-navy">{formatMonthDay(s.scheduledDate)}</span><StatusPill entry={SESSION_STATUS[s.status]} /><span className="text-[12.5px] text-ink-3">{formatDateTime(s.startedAt)}</span></div>
                <ul className="mt-1 grid gap-1 text-[13.5px]">
                  {s.performances.map((p) => <li key={p.id} className="flex flex-wrap items-center gap-2"><span>{p.title}</span><StatusPill entry={PERFORMANCE_STATUS[p.completionStatus]} /><span className="text-ink-3">목표 {targetText(p)} · 기록 {p.completedSets ?? "-"}세트 {p.completedRepetitions ?? "-"}회</span></li>)}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </QueryState>
    </Panel>
  );
}

/** 환자 일정(실제 API, 오늘부터 2주) */
export function MySchedulesReal() {
  const { orgId } = useOrg();
  const q = useQuery({ queryKey: rk.schedules(orgId, "me", "14d"), queryFn: () => rehabApi.mySchedules() });
  return (
    <Panel title="재활 일정(오늘부터 2주)" description="한국 시간 기준 날짜입니다.">
      <QueryState query={q} isEmpty={(d) => d.length === 0} empty={{ title: "예정된 일정이 없습니다", description: "담당 치료사가 프로그램을 활성화하면 일정이 생깁니다." }}>
        {(rows) => (
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {rows.map((s) => (
              <li key={s.id} className="rounded-lg border border-line p-3">
                <div className="flex items-center justify-between"><span className="font-semibold text-navy">{formatMonthDay(s.scheduledDate)}</span><StatusPill entry={SCHEDULE_STATUS[s.status]} /></div>
                <p className="mt-1 text-[13px] text-ink-2">{s.planTitle} · 운동 {s.exercises.length}개</p>
              </li>
            ))}
          </ul>
        )}
      </QueryState>
    </Panel>
  );
}

/** 치료사 운동 수행 현황(실제 API, 담당 환자 최근 기록) */
export function RecentSessionsReal() {
  const { orgId } = useOrg();
  const q = useQuery({ queryKey: rk.dashboard(orgId), queryFn: () => rehabApi.therapistDashboard() });
  return (
    <Panel title="담당 환자 최근 운동 수행" description="환자별 상세 기록은 환자 상세의 '운동 수행 기록' 탭에서 확인합니다.">
      <QueryState query={q} isEmpty={(d) => d.recentSessions.length === 0} empty={{ title: "최근 수행 기록이 없습니다" }}>
        {(d) => (
          <ul className="flex flex-col gap-2 text-[14px]">
            {d.recentSessions.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2">
                <Link href={`/therapist/patients/${s.patientId}`} className="font-semibold text-primary hover:underline">{s.patientName}</Link>
                <span className="flex items-center gap-2"><StatusPill entry={SESSION_STATUS[s.status]} /><span className="text-ink-3">{formatDateTime(s.endedAt ?? s.startedAt)}</span></span>
              </li>
            ))}
          </ul>
        )}
      </QueryState>
    </Panel>
  );
}
