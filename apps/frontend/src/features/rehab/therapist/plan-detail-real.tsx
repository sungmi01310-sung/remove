"use client";

import type { RehabPlanAction } from "@remove/shared-types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Panel } from "@/components/ui/panel";
import { Table, TableContainer, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { toast } from "@/stores/toast-store";
import { formatDate, formatDateTime, formatMonthDay } from "@/utils/format";
import { rehabApi, rk } from "../api";
import { MutationError, QueryState } from "../common";
import { PLAN_STATUS, SCHEDULE_STATUS, StatusPill, targetText, weekdayLabel } from "../labels";
import { useOrg } from "../use-org";

const ACTION_LABEL: Record<RehabPlanAction, string> = { activate: "활성화", pause: "일시 중지", resume: "재개", complete: "종료", cancel: "취소" };
const DANGER = new Set<RehabPlanAction>(["complete", "cancel"]);

/**
 * 재활 프로그램 상세(실제 API). 버튼은 서버가 알려준 allowedTransitions만 표시하며, 서버가 모든 전환을 다시 검증한다.
 * 상태 변경은 낙관적 업데이트 없이 서버 응답 후 반영한다. 409(동시 수정)면 최신 내용을 다시 불러온다.
 */
export function PlanDetailReal({ planId }: { planId: string }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const plan = useQuery({ queryKey: rk.plan(orgId, planId), queryFn: () => rehabApi.plan(planId), retry: false });
  const versions = useQuery({ queryKey: rk.planVersions(orgId, planId), queryFn: () => rehabApi.planVersions(planId), enabled: plan.isSuccess });
  const schedules = useQuery({ queryKey: rk.schedules(orgId, `plan-${planId}`, "upcoming"), queryFn: () => rehabApi.patientSchedules(plan.data!.patientId), enabled: plan.isSuccess && plan.data.status !== "DRAFT" });
  const [confirm, setConfirm] = useState<RehabPlanAction | null>(null);
  const [editEnd, setEditEnd] = useState<string | null>(null);
  const [targets, setTargets] = useState<Record<string, { sets: string; reps: string; secs: string }>>({});
  const openEdit = () => {
    const d = plan.data!;
    setTargets(Object.fromEntries(d.exercises.map((e) => [e.id, { sets: String(e.targetSets ?? ""), reps: String(e.targetRepetitions ?? ""), secs: String(e.targetDurationSeconds ?? "") }])));
    setEditEnd(d.endDate ?? "");
  };
  const [reason, setReason] = useState("");
  const reload = () => {
    void qc.invalidateQueries({ queryKey: rk.plan(orgId, planId) });
    void qc.invalidateQueries({ queryKey: rk.planVersions(orgId, planId) });
    void qc.invalidateQueries({ queryKey: ["exercise-schedules", orgId] });
  };
  const transition = useMutation({
    mutationFn: (a: RehabPlanAction) => rehabApi.transitionPlan(planId, a, plan.data!.revision, reason.trim() || undefined),
    onSuccess: (p, a) => {
      qc.setQueryData(rk.plan(orgId, planId), p);
      reload();
      void qc.invalidateQueries({ queryKey: rk.plans(orgId, p.patientId) });
      void qc.invalidateQueries({ queryKey: rk.patient(orgId, p.patientId) });
      void qc.invalidateQueries({ queryKey: rk.dashboard(orgId) });
      setConfirm(null);
      setReason("");
      toast.success(`프로그램을 ${ACTION_LABEL[a]}했습니다`);
    },
  });
  const changeEnd = useMutation({
    mutationFn: () => {
      const d = plan.data!;
      const n = (v: string | undefined) => (v === undefined || v === "" ? null : Number(v));
      return rehabApi.updatePlan(planId, {
        revision: d.revision,
        endDate: editEnd || null,
        // 기존 항목 ID를 유지해 수행 기록 연결을 보존하고, 목표값만 바꾼다
        exercises: d.exercises.map((e) => ({
          itemId: e.id,
          exerciseVersionId: e.exerciseVersionId,
          orderIndex: e.orderIndex,
          targetType: e.targetType,
          targetSets: n(targets[e.id]?.sets),
          targetRepetitions: e.targetType === "REPETITION" ? n(targets[e.id]?.reps) : null,
          targetDurationSeconds: e.targetType === "DURATION" ? n(targets[e.id]?.secs) : null,
          restDurationSeconds: e.restDurationSeconds,
          scheduleDays: e.scheduleDays,
          therapistInstruction: e.therapistInstruction,
        })),
        ...(d.status === "DRAFT" ? {} : { changeReason: reason.trim() }),
      });
    },
    onSuccess: (p) => { qc.setQueryData(rk.plan(orgId, planId), p); reload(); setEditEnd(null); setReason(""); toast.success(p.status === "DRAFT" ? "저장했습니다" : `변경했습니다 (v${p.version})`); },
  });

  return (
    <QueryState query={plan} loadingLabel="프로그램 불러오는 중">
      {(p) => (
        <div className="flex flex-col gap-6" data-testid="plan-detail">
          <section className="rounded-xl border border-line bg-surface p-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-xl font-bold text-navy">{p.title}</h2>
                  <StatusPill entry={PLAN_STATUS[p.status]} />
                  <Badge tone="navy">v{p.version}</Badge>
                </div>
                <p className="mt-1 text-[13.5px] text-ink-2">
                  <Link href={`/therapist/patients/${p.patientId}`} className="text-primary hover:underline">환자 상세로</Link> · 담당 {p.therapist.displayName} · {p.startDate ? formatDate(p.startDate) : "시작일 미정"} ~ {p.endDate ? formatDate(p.endDate) : "종료일 미정"}
                </p>
                {p.description ? <p className="mt-2 max-w-3xl whitespace-pre-wrap text-[14px] text-ink-2">{p.description}</p> : null}
              </div>
              <div className="flex flex-wrap gap-2" data-testid="plan-actions">
                {["DRAFT", "ACTIVE", "PAUSED"].includes(p.status) ? <Button size="sm" variant="secondary" onClick={openEdit} data-testid="plan-edit">수정</Button> : null}
                {p.allowedTransitions.map((a) => (
                  <Button key={a} size="sm" variant={DANGER.has(a) ? "danger" : a === "activate" || a === "resume" ? "primary" : "secondary"} onClick={() => setConfirm(a)}>
                    {ACTION_LABEL[a]}
                  </Button>
                ))}
              </div>
            </div>
            <dl className="mt-4 grid grid-cols-2 gap-3 text-center sm:grid-cols-6">
              {([["전체 일정", p.scheduleSummary.total], ["완료", p.scheduleSummary.completed], ["부분 완료", p.scheduleSummary.partial], ["건너뜀", p.scheduleSummary.skipped], ["취소", p.scheduleSummary.cancelled], ["남은 예정", p.scheduleSummary.upcoming]] as const).map(([k, v]) => (
                <div key={k} className="rounded-lg bg-canvas px-2 py-2"><dt className="text-[12px] text-ink-3">{k}</dt><dd className="text-lg font-bold text-navy tabular-nums">{v}</dd></div>
              ))}
            </dl>
          </section>
          <MutationError error={transition.error} onReload={reload} />

          <div className="grid gap-6 xl:grid-cols-[3fr_2fr]">
            <Panel title="운동 항목">
              <TableContainer label="운동 항목">
                <Table>
                  <THead><TR><TH numeric>순서</TH><TH>운동</TH><TH>목표</TH><TH>요일</TH><TH>안내</TH></TR></THead>
                  <TBody>
                    {p.exercises.map((e) => (
                      <TR key={e.id}>
                        <TD numeric>{e.orderIndex + 1}</TD>
                        <TD><span className="font-semibold text-navy">{e.title}</span> <span className="text-[12px] text-ink-3">콘텐츠 v{e.exerciseVersion}</span></TD>
                        <TD>{targetText(e)}{e.restDurationSeconds ? ` · 휴식 ${e.restDurationSeconds}초` : ""}</TD>
                        <TD>{weekdayLabel(e.scheduleDays)}</TD>
                        <TD className="max-w-[16rem] text-[13px] text-ink-2">{e.therapistInstruction ?? "-"}</TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </TableContainer>
            </Panel>
            <Panel title="변경 이력" description="활성화·변경 시점의 구성이 버전으로 보존됩니다. 과거 수행 기록은 당시 버전의 목표를 유지합니다.">
              <QueryState query={versions} isEmpty={(d) => d.length === 0} empty={{ title: "아직 활성화되지 않았습니다", description: "활성화하면 v1 스냅샷이 저장됩니다." }}>
                {(vs) => (
                  <ol className="flex flex-col gap-2" data-testid="plan-versions">
                    {vs.map((v) => (
                      <li key={v.id} className="rounded border border-line px-3 py-2 text-[13.5px]">
                        <div className="flex items-center justify-between"><span className="font-semibold text-navy">v{v.version}</span><span className="text-ink-3">{formatDateTime(v.createdAt)}</span></div>
                        <p className="text-ink-2">{v.changeReason ?? "-"} · 운동 {v.exerciseCount}개</p>
                      </li>
                    ))}
                  </ol>
                )}
              </QueryState>
            </Panel>
          </div>

          {p.status !== "DRAFT" ? (
            <Panel title="운동 일정(다음 2주)">
              <QueryState query={schedules} isEmpty={(d) => d.filter((s) => s.rehabPlanId === planId).length === 0} empty={{ title: "예정된 일정이 없습니다" }}>
                {(rows) => (
                  <ul className="flex flex-wrap gap-2">
                    {rows.filter((s) => s.rehabPlanId === planId).map((s) => (
                      <li key={s.id} className="rounded-lg border border-line px-3 py-2 text-[13px]">
                        <p className="font-semibold text-navy">{formatMonthDay(s.scheduledDate)}</p>
                        <StatusPill entry={SCHEDULE_STATUS[s.status]} />
                      </li>
                    ))}
                  </ul>
                )}
              </QueryState>
            </Panel>
          ) : null}

          <Dialog
            open={confirm !== null}
            onClose={() => !transition.isPending && setConfirm(null)}
            title={confirm ? `프로그램 ${ACTION_LABEL[confirm]}` : ""}
            description={confirm === "activate" ? "활성화하면 v1 스냅샷과 오늘 이후 일정이 생성됩니다." : confirm === "pause" ? "오늘 이후 수행 전 일정이 취소됩니다(수행 기록은 보존)." : confirm && DANGER.has(confirm) ? "종료·취소된 프로그램은 다시 활성화할 수 없습니다." : undefined}
            footer={
              <>
                <Button variant="ghost" onClick={() => setConfirm(null)} disabled={transition.isPending}>닫기</Button>
                <Button variant={confirm && DANGER.has(confirm) ? "danger" : "primary"} loading={transition.isPending} onClick={() => confirm && transition.mutate(confirm)} data-testid="confirm-transition">{confirm ? ACTION_LABEL[confirm] : ""}</Button>
              </>
            }
          >
            <Field id="tr-reason" label="사유(선택)"><Input id="tr-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} /></Field>
            {transition.error ? <div className="mt-3"><MutationError error={transition.error} onReload={() => { reload(); setConfirm(null); }} /></div> : null}
          </Dialog>

          <Dialog
            open={editEnd !== null}
            onClose={() => !changeEnd.isPending && setEditEnd(null)}
            title="프로그램 수정"
            description={p.status === "DRAFT" ? "작성 중인 프로그램입니다." : "진행 중인 프로그램 변경은 새 버전으로 기록되고, 오늘 이후 수행 전 일정만 갱신됩니다."}
            footer={
              <>
                <Button variant="ghost" onClick={() => setEditEnd(null)} disabled={changeEnd.isPending}>닫기</Button>
                <Button loading={changeEnd.isPending} disabled={p.status !== "DRAFT" && !reason.trim()} onClick={() => changeEnd.mutate()}>저장</Button>
              </>
            }
          >
            <div className="flex flex-col gap-3">
              <Field id="ed-end" label="종료일"><Input id="ed-end" type="date" value={editEnd ?? ""} onChange={(e) => setEditEnd(e.target.value)} /></Field>
              {p.status !== "DRAFT" ? <Field id="ed-reason" label="변경 사유" required><Input id="ed-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} /></Field> : null}
              <fieldset className="flex flex-col gap-2">
                <legend className="text-[14px] font-semibold text-navy">운동 목표(치료사 입력값)</legend>
                {p.exercises.map((e) => (
                  <div key={e.id} className="grid grid-cols-[1fr_80px_90px] items-end gap-2">
                    <span className="pb-2 text-[13.5px]">{e.title}</span>
                    <Field id={`ed-sets-${e.id}`} label="세트"><Input id={`ed-sets-${e.id}`} type="number" min={1} max={50} value={targets[e.id]?.sets ?? ""} onChange={(ev) => setTargets((t) => ({ ...t, [e.id]: { ...t[e.id]!, sets: ev.target.value } }))} /></Field>
                    {e.targetType === "DURATION" ? (
                      <Field id={`ed-secs-${e.id}`} label="시간(초)"><Input id={`ed-secs-${e.id}`} type="number" min={1} max={7200} value={targets[e.id]?.secs ?? ""} onChange={(ev) => setTargets((t) => ({ ...t, [e.id]: { ...t[e.id]!, secs: ev.target.value } }))} /></Field>
                    ) : e.targetType === "REPETITION" ? (
                      <Field id={`ed-reps-${e.id}`} label="횟수"><Input id={`ed-reps-${e.id}`} type="number" min={1} max={1000} value={targets[e.id]?.reps ?? ""} onChange={(ev) => setTargets((t) => ({ ...t, [e.id]: { ...t[e.id]!, reps: ev.target.value } }))} /></Field>
                    ) : <span className="pb-2 text-[12.5px] text-ink-3">안내형</span>}
                  </div>
                ))}
              </fieldset>
              <MutationError error={changeEnd.error} onReload={() => { reload(); setEditEnd(null); }} />
            </div>
          </Dialog>
        </div>
      )}
    </QueryState>
  );
}
