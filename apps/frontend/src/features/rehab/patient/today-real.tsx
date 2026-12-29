"use client";

import type { ExerciseScheduleView } from "@remove/shared-types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Play } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, ButtonLink } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Panel } from "@/components/ui/panel";
import { toast } from "@/stores/toast-store";
import { formatMonthDay } from "@/utils/format";
import { rehabApi, rk } from "../api";
import { MutationError, QueryState } from "../common";
import { SCHEDULE_STATUS, StatusPill, targetText } from "../labels";
import { newRequestId, useOrg } from "../use-org";

/** 오늘의 운동(실제 API) — '오늘'은 기관 시간대 기준이며 서버가 본인 일정만 반환한다. */
export function TodayReal({ compact = false }: { compact?: boolean }) {
  const { orgId } = useOrg();
  const q = useQuery({ queryKey: rk.today(orgId), queryFn: () => rehabApi.today() });
  return (
    <QueryState query={q} loadingLabel="오늘의 운동 불러오는 중">
      {(d) =>
        d.state === "WAITING_FOR_PLAN" ? (
          <EmptyState title="담당 치료사가 프로그램을 준비 중입니다" description="재활 프로그램이 활성화되면 오늘의 운동이 여기에 표시됩니다." />
        ) : d.state === "NO_SCHEDULE_TODAY" ? (
          <EmptyState title={`오늘(${formatMonthDay(d.date)})은 예정된 운동이 없습니다`} description="편하게 쉬어 주세요. 다음 일정은 내 재활 프로그램에서 확인할 수 있습니다." action={<ButtonLink size="sm" variant="secondary" href="/patient/rehab-plans">내 재활 프로그램</ButtonLink>} />
        ) : (
          <div className="flex flex-col gap-4" data-testid="today-schedules">
            {d.schedules.map((s) => <ScheduleCard key={s.id} s={s} compact={compact} />)}
          </div>
        )
      }
    </QueryState>
  );
}

function ScheduleCard({ s, compact }: { s: ExerciseScheduleView; compact: boolean }) {
  const { orgId } = useOrg();
  const router = useRouter();
  const qc = useQueryClient();
  // 멱등성 키는 카드 단위로 고정 — 더블 클릭·재시도에도 같은 세션
  const [key] = useState(() => newRequestId());
  const start = useMutation({
    mutationFn: () => rehabApi.startSession(s.id, key),
    onSuccess: (session) => { void qc.invalidateQueries({ queryKey: rk.today(orgId) }); router.push(`/patient/exercises/session/${session.id}`); },
  });
  const skip = useMutation({ mutationFn: () => rehabApi.skipSchedule(s.id), onSuccess: () => { void qc.invalidateQueries({ queryKey: rk.today(orgId) }); void qc.invalidateQueries({ queryKey: rk.progressAll(orgId) }); toast.info("오늘 운동을 건너뛰었습니다"); } });
  const done = s.status === "COMPLETED" || s.status === "PARTIALLY_COMPLETED" || s.status === "SKIPPED";
  return (
    <Panel title={s.planTitle} description={`${formatMonthDay(s.scheduledDate)} · 프로그램 v${s.planVersion}`} action={<StatusPill entry={SCHEDULE_STATUS[s.status]} />}>
      <ol className="flex flex-col gap-2">
        {s.exercises.map((e, i) => (
          <li key={e.itemId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line px-4 py-3">
            <span className="text-[15px] font-semibold text-navy">{i + 1}. {e.title}</span>
            <span className="text-[14px] text-ink-2">{targetText(e)}</span>
            {!compact && e.therapistInstruction ? <p className="w-full text-[13px] text-ink-3">안내: {e.therapistInstruction}</p> : null}
          </li>
        ))}
      </ol>
      <MutationError error={start.error ?? skip.error} />
      <div className="mt-4 flex flex-wrap gap-2">
        {s.activeSessionId ? (
          <ButtonLink href={`/patient/exercises/session/${s.activeSessionId}`} size="lg">이어서 기록하기</ButtonLink>
        ) : !done ? (
          <>
            <Button size="lg" leadingIcon={<Play aria-hidden className="size-4" />} loading={start.isPending} disabled={start.isPending} onClick={() => start.mutate()} data-testid="start-session">운동 시작</Button>
            <Button size="lg" variant="ghost" loading={skip.isPending} disabled={skip.isPending} onClick={() => window.confirm("오늘 운동을 건너뛸까요?") && skip.mutate()}>건너뛰기</Button>
          </>
        ) : <p className="text-[14px] text-ink-2">오늘 일정이 기록되었습니다.</p>}
      </div>
    </Panel>
  );
}
