"use client";

import { useQuery } from "@tanstack/react-query";
import { ButtonLink } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { ProgressBar } from "@/components/ui/progress-bar";
import { formatDate, formatDateTime } from "@/utils/format";
import { rehabApi, rk } from "../api";
import { ClinicalDisclaimer, QueryState } from "../common";
import { PLAN_STATUS, StatusPill } from "../labels";
import { useOrg } from "../use-org";
import { TodayReal } from "./today-real";

/** 환자 홈(실제 API). '회복률' 같은 검증되지 않은 임상 수치를 표시하지 않고 운동 이행률만 표기한다. */
export function PatientHomeReal() {
  const { orgId } = useOrg();
  const me = useQuery({ queryKey: rk.me(orgId), queryFn: () => rehabApi.me() });
  const plans = useQuery({ queryKey: rk.myPlans(orgId), queryFn: () => rehabApi.myPlans() });
  const progress = useQuery({ queryKey: rk.progress(orgId, "me", "home-7d"), queryFn: async () => { const t = await rehabApi.today(); const from = new Date(`${t.date}T00:00:00Z`); from.setUTCDate(from.getUTCDate() - 6); return rehabApi.myProgress(from.toISOString().slice(0, 10), t.date); } });
  const feedback = useQuery({ queryKey: rk.feedback(orgId, "me"), queryFn: () => rehabApi.myFeedback() });
  const active = plans.data?.find((p) => p.status === "ACTIVE" || p.status === "PAUSED") ?? null;
  return (
    <div className="flex flex-col gap-6" data-testid="patient-home">
      <QueryState query={me}>
        {(p) => (
          <section className="rounded-xl border border-line bg-surface p-5">
            <p className="text-[14px] text-ink-3">{p.patientCode}</p>
            <h2 className="text-xl font-bold text-navy">{p.displayName}님, 안녕하세요</h2>
            <p className="mt-1 text-[14px] text-ink-2">담당 치료사: {p.assignedTherapists.map((t) => t.displayName).join(", ") || "배정 대기"}</p>
          </section>
        )}
      </QueryState>
      <div className="grid gap-6 lg:grid-cols-[3fr_2fr]">
        <section aria-labelledby="today-title" className="flex flex-col gap-3">
          <h2 id="today-title" className="text-[17px] font-bold text-navy">오늘의 운동</h2>
          <TodayReal compact />
        </section>
        <div className="flex flex-col gap-6">
          <Panel title="현재 재활 프로그램" action={<ButtonLink size="sm" variant="ghost" href="/patient/rehab-plans">전체 보기</ButtonLink>}>
            <QueryState query={plans}>
              {() => (active ? (
                <div className="flex flex-col gap-1">
                  <p className="font-semibold text-navy">{active.title}</p>
                  <StatusPill entry={PLAN_STATUS[active.status]} />
                  <p className="text-[13px] text-ink-2">{active.startDate ? formatDate(active.startDate) : ""} ~ {active.endDate ? formatDate(active.endDate) : ""} · 운동 {active.exercises.length}개</p>
                </div>
              ) : <p className="text-[14px] text-ink-3">진행 중인 프로그램이 없습니다.</p>)}
            </QueryState>
          </Panel>
          <Panel title="이번 주 운동 이행 현황" action={<ButtonLink size="sm" variant="ghost" href="/patient/progress">기록 보기</ButtonLink>}>
            <QueryState query={progress}>
              {(d) => (
                <div className="flex flex-col gap-2">
                  {d.adherence.completionRate === null ? <p className="text-[14px] text-ink-3">아직 집계할 일정이 없습니다(데이터 부족).</p> : <ProgressBar value={d.adherence.completionRate} label="최근 7일 운동 이행률" />}
                  <p className="text-[13px] text-ink-2">완료 {d.adherence.completedCount} · 부분 {d.adherence.partialCount} · 건너뜀 {d.adherence.skippedCount} · 미수행 {d.adherence.missedCount}</p>
                  <ClinicalDisclaimer />
                </div>
              )}
            </QueryState>
          </Panel>
          <Panel title="최근 피드백">
            <QueryState query={feedback} isEmpty={(d) => d.length === 0} empty={{ title: "공개된 피드백이 없습니다" }}>
              {(rows) => <div className="text-[14px]"><p className="text-[12.5px] text-ink-3">{rows[0]!.therapist.displayName} · {rows[0]!.publishedAt ? formatDateTime(rows[0]!.publishedAt) : ""}</p><p className="mt-1 whitespace-pre-wrap">{rows[0]!.content}</p></div>}
            </QueryState>
          </Panel>
        </div>
      </div>
    </div>
  );
}
