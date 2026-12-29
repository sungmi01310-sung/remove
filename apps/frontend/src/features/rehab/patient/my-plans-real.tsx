"use client";

import { useQuery } from "@tanstack/react-query";
import { Alert } from "@/components/ui/alert";
import { Panel } from "@/components/ui/panel";
import { formatDate } from "@/utils/format";
import { rehabApi, rk } from "../api";
import { QueryState } from "../common";
import { GOAL_STATUS, PLAN_STATUS, StatusPill, targetText, weekdayLabel } from "../labels";
import { useOrg } from "../use-org";

/** 내 재활 프로그램(실제 API, 조회 전용). 치료사가 지정한 프로그램·목표를 환자가 수정할 수 없다. */
export function MyPlansReal() {
  const { orgId, membership } = useOrg();
  const plans = useQuery({ queryKey: rk.myPlans(orgId), queryFn: () => rehabApi.myPlans() });
  const goals = useQuery({ queryKey: rk.goals(orgId, "me"), queryFn: () => rehabApi.goals(membership!.patientId!), enabled: Boolean(membership?.patientId) });
  return (
    <div className="flex flex-col gap-6">
      <Alert tone="info">프로그램 내용과 목표는 담당 치료사가 정합니다. 변경이 필요하면 상태 기록의 &lsquo;치료사 확인 요청&rsquo;을 이용해 주세요.</Alert>
      <Panel title="재활 목표" description="치료사가 공개한 목표">
        <QueryState query={goals} isEmpty={(d) => d.length === 0} empty={{ title: "공개된 재활 목표가 없습니다" }}>
          {(rows) => <ul className="flex flex-col gap-2">{rows.map((g) => <li key={g.id} className="flex flex-wrap items-center justify-between gap-2 text-[14px]"><span className="font-semibold text-navy">{g.title}</span><span className="flex items-center gap-2">{g.targetDate ? <span className="text-ink-3">목표일 {formatDate(g.targetDate)}</span> : null}<StatusPill entry={GOAL_STATUS[g.status]} /></span></li>)}</ul>}
        </QueryState>
      </Panel>
      <QueryState query={plans} isEmpty={(d) => d.length === 0} empty={{ title: "아직 배정된 재활 프로그램이 없습니다", description: "담당 치료사가 프로그램을 활성화하면 여기에 표시됩니다." }}>
        {(rows) => (
          <div className="flex flex-col gap-4" data-testid="my-plans">
            {rows.map((p) => (
              <Panel key={p.id} title={p.title} description={`${p.startDate ? formatDate(p.startDate) : ""} ~ ${p.endDate ? formatDate(p.endDate) : ""} · 담당 ${p.therapist.displayName}`} action={<StatusPill entry={PLAN_STATUS[p.status]} />}>
                {p.description ? <p className="mb-3 whitespace-pre-wrap text-[14px] text-ink-2">{p.description}</p> : null}
                <ol className="flex flex-col gap-2">
                  {p.exercises.map((e, i) => (
                    <li key={e.id} className="rounded-lg border border-line px-4 py-3">
                      <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-semibold text-navy">{i + 1}. {e.title}</span><span className="text-[14px] text-ink-2">{targetText(e)} · {weekdayLabel(e.scheduleDays)}</span></div>
                      {e.therapistInstruction ? <p className="mt-1 text-[13px] text-ink-2">치료사 안내: {e.therapistInstruction}</p> : null}
                      {e.precautions ? <p className="mt-1 text-[13px] text-ink-3">주의: {e.precautions}</p> : null}
                    </li>
                  ))}
                </ol>
                <p className="mt-3 text-[12.5px] text-ink-3">일정 {p.scheduleSummary.total}건 · 완료 {p.scheduleSummary.completed} · 남은 예정 {p.scheduleSummary.upcoming}</p>
              </Panel>
            ))}
          </div>
        )}
      </QueryState>
    </div>
  );
}
