"use client";

import type { ClinicalAssessmentView, CreateClinicalAssessmentRequest, RecordVisibility } from "@remove/shared-types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ClipboardPlus, Send } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { IntegrationPending } from "@/components/ui/integration-pending";
import { Panel } from "@/components/ui/panel";
import { Select } from "@/components/ui/select";
import { Table, TableContainer, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Tabs } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/stores/toast-store";
import { formatDate, formatDateTime } from "@/utils/format";
import { rehabApi, rk } from "../api";
import { ClinicalDisclaimer, MutationError, QueryState } from "../common";
import { ASSESSMENT_STATUS, ASSESSMENT_TYPE, GOAL_STATUS, PATIENT_STATUS, PERFORMANCE_STATUS, PLAN_STATUS, SESSION_STATUS, StatusPill, targetText } from "../labels";
import { useOrg } from "../use-org";

const TABS = [
  { id: "info", label: "기본 정보" },
  { id: "assessments", label: "초기 평가" },
  { id: "goals", label: "재활 목표" },
  { id: "plans", label: "재활 프로그램" },
  { id: "sessions", label: "운동 수행 기록" },
  { id: "analysis", label: "AI 분석" },
  { id: "feedback", label: "피드백" },
  { id: "timeline", label: "활동 타임라인" },
];

/** 담당 환자 상세(실제 API). 담당이 아니거나 다른 기관이면 서버가 404를 반환하고 접근 불가 화면을 표시한다. */
export function PatientDetailReal({ patientId }: { patientId: string }) {
  const { orgId } = useOrg();
  const detail = useQuery({ queryKey: rk.patient(orgId, patientId), queryFn: () => rehabApi.patientClinical(patientId), retry: false });
  const [tab, setTab] = useState("info");

  return (
    <QueryState query={detail} loadingLabel="환자 정보 불러오는 중">
      {(p) => (
        <div className="flex flex-col gap-6">
          <section aria-labelledby="patient-header" className="rounded-xl border border-line bg-surface p-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="font-mono text-[13px] text-ink-3">{p.patientCode}</p>
                <h2 id="patient-header" className="text-xl font-bold text-navy" data-testid="patient-name">{p.displayName}</h2>
                <dl className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-[13.5px] text-ink-2">
                  <div className="flex gap-1"><dt className="text-ink-3">담당</dt><dd>{p.assignedTherapists.map((t) => t.displayName).join(", ") || "-"}</dd></div>
                  <div className="flex gap-1"><dt className="text-ink-3">등록일</dt><dd>{formatDate(p.registeredAt)}</dd></div>
                  <div className="flex gap-1"><dt className="text-ink-3">출생연도</dt><dd>{p.birthYear ?? "-"}</dd></div>
                </dl>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <StatusPill entry={PATIENT_STATUS[p.status]} />
                <ButtonLink href={`/therapist/patients/${p.patientId}/analytics`} size="sm" variant="secondary" data-testid="analytics-link">기록 통계</ButtonLink>
                <ButtonLink href={`/therapist/patients/${p.patientId}/reports`} size="sm" variant="secondary" data-testid="reports-link">리포트</ButtonLink>
                <ButtonLink href={`/therapist/patients/${p.patientId}/copilot`} size="sm" variant="secondary" data-testid="copilot-link">AI Copilot</ButtonLink>
                <ButtonLink href={`/therapist/patients/${p.patientId}/analysis/pose`} size="sm" variant="secondary" data-testid="pose-capture-link">실시간 자세 인식</ButtonLink>
                <ButtonLink href={`/therapist/patients/${p.patientId}/analysis/exercise`} size="sm" variant="secondary" data-testid="exercise-capture-link">운동 동작 분석</ButtonLink>
                <ButtonLink href={`/therapist/patients/${p.patientId}/analysis/exercise-recognition`} size="sm" variant="secondary" data-testid="classify-capture-link">AI 운동 인식</ButtonLink>
                <ButtonLink href={`/therapist/patients/${p.patientId}/analysis/gait`} size="sm" variant="secondary" data-testid="gait-capture-link">AI 보행 분석</ButtonLink>
                <ButtonLink href={`/therapist/patients/${p.patientId}/plans/new`} size="sm" data-testid="create-plan-link">프로그램 생성</ButtonLink>
              </div>
            </div>
          </section>
          <Tabs items={TABS} value={tab} onValueChange={setTab} ariaLabel="환자 상세 탭">
            {(active) => (
              <div className="pt-4">
                {active === "info" && <InfoTab p={p} />}
                {active === "assessments" && <AssessmentsTab patientId={patientId} />}
                {active === "goals" && <GoalsTab patientId={patientId} />}
                {active === "plans" && <PlansTab patientId={patientId} />}
                {active === "sessions" && <SessionsTab patientId={patientId} />}
                {active === "analysis" && <AnalysisTab patientId={patientId} />}
                {active === "feedback" && <FeedbackTab patientId={patientId} />}
                {active === "timeline" && <TimelineTab patientId={patientId} />}
              </div>
            )}
          </Tabs>
        </div>
      )}
    </QueryState>
  );
}

function InfoTab({ p }: { p: Awaited<ReturnType<typeof rehabApi.patientClinical>> }) {
  const items: Array<[string, string]> = [
    ["평가 기록", `${p.assessmentSummary.total}건 (임시 저장 ${p.assessmentSummary.draftCount}건)`],
    ["최근 완료 평가", p.assessmentSummary.latestFinalizedAt ? formatDateTime(p.assessmentSummary.latestFinalizedAt) : "없음"],
    ["재활 목표", `${p.goals.total}개 (진행 중 ${p.goals.inProgress} · 달성 ${p.goals.achieved})`],
    ["최근 7일 완료 세션", `${p.activity.completedSessions7d}회`],
    ["최근 활동", p.activity.lastActivityAt ? formatDateTime(p.activity.lastActivityAt) : "기록 없음"],
    ["확인 요청(자기보고)", `${p.activity.openReviewRequests}건`],
  ];
  return (
    <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
      <Panel title="요약">
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
          {items.map(([k, v]) => (
            <div key={k} className="border-b border-line pb-2"><dt className="text-[12.5px] text-ink-3">{k}</dt><dd className="font-semibold text-navy">{v}</dd></div>
          ))}
        </dl>
      </Panel>
      <Panel title="진행 중 프로그램">
        {p.activePlan ? (
          <div className="flex flex-col gap-2">
            <Link href={`/therapist/plans/${p.activePlan.id}`} className="font-semibold text-primary hover:underline">{p.activePlan.title}</Link>
            <StatusPill entry={PLAN_STATUS[p.activePlan.status]} />
            <p className="text-[13px] text-ink-2">v{p.activePlan.version} · {p.activePlan.startDate ? formatDate(p.activePlan.startDate) : "-"} ~ {p.activePlan.endDate ? formatDate(p.activePlan.endDate) : "-"}</p>
          </div>
        ) : (
          <EmptyState title="진행 중 프로그램 없음" action={<ButtonLink size="sm" href={`/therapist/patients/${p.patientId}/plans/new`}>프로그램 생성</ButtonLink>} />
        )}
      </Panel>
    </div>
  );
}

// ── 평가 ──────────────────────────────────────────────────────────────────

const emptyForm = (): CreateClinicalAssessmentRequest => ({ assessmentType: "INITIAL", assessedAt: new Date().toISOString().slice(0, 10), patientReportedComplaint: "", observedMovement: "", functionalGoal: "", therapistNote: "", visibility: "INTERNAL" });

function AssessmentsTab({ patientId }: { patientId: string }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const list = useQuery({ queryKey: rk.assessments(orgId, patientId), queryFn: () => rehabApi.assessments(patientId) });
  const [editing, setEditing] = useState<ClinicalAssessmentView | "new" | null>(null);
  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: rk.assessments(orgId, patientId) });
    void qc.invalidateQueries({ queryKey: rk.patient(orgId, patientId) });
    void qc.invalidateQueries({ queryKey: rk.timeline(orgId, patientId) });
  };
  const revise = useMutation({ mutationFn: (id: string) => rehabApi.reviseAssessment(id), onSuccess: (a) => { invalidate(); setEditing(a); toast.info("수정본을 만들었습니다", "원본은 그대로 보존됩니다."); } });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex justify-end">
        <Button size="sm" leadingIcon={<ClipboardPlus aria-hidden className="size-4" />} onClick={() => setEditing("new")}>평가 작성</Button>
      </div>
      {editing ? <AssessmentForm patientId={patientId} initial={editing === "new" ? null : editing} onDone={() => { setEditing(null); invalidate(); }} onConflict={invalidate} /> : null}
      <MutationError error={revise.error} />
      <QueryState query={list} isEmpty={(d) => d.length === 0} empty={{ title: "평가 기록이 없습니다", description: "초기 평가를 작성해 환자 자기보고와 치료사 관찰을 구분해 기록하세요." }}>
        {(rows) => (
          <ul className="flex flex-col gap-3">
            {rows.map((a) => (
              <li key={a.id} className="rounded-lg border border-line bg-surface p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-navy">{ASSESSMENT_TYPE[a.assessmentType]}</span>
                    <span className="text-[13px] text-ink-3">{formatDate(a.assessedAt)} · v{a.version} · {a.therapist.displayName}</span>
                    <StatusPill entry={ASSESSMENT_STATUS[a.status]} />
                    <Badge tone={a.visibility === "PATIENT_VISIBLE" ? "info" : "neutral"}>{a.visibility === "PATIENT_VISIBLE" ? "환자 공개" : "내부"}</Badge>
                  </div>
                  <div className="flex gap-2">
                    {a.status === "DRAFT" ? <Button size="sm" variant="secondary" onClick={() => setEditing(a)}>이어서 작성</Button> : null}
                    {a.status === "FINALIZED" ? <Button size="sm" variant="secondary" loading={revise.isPending && revise.variables === a.id} onClick={() => revise.mutate(a.id)}>수정본 만들기</Button> : null}
                  </div>
                </div>
                <dl className="mt-3 grid gap-3 text-[14px] md:grid-cols-3">
                  <div><dt className="text-[12px] font-semibold text-ink-3">환자 자기보고</dt><dd className="whitespace-pre-wrap">{a.patientReportedComplaint ?? "-"}</dd></div>
                  <div><dt className="text-[12px] font-semibold text-ink-3">치료사 관찰</dt><dd className="whitespace-pre-wrap">{a.observedMovement ?? "-"}</dd></div>
                  <div><dt className="text-[12px] font-semibold text-ink-3">기능적 목표</dt><dd className="whitespace-pre-wrap">{a.functionalGoal ?? "-"}</dd></div>
                </dl>
                {a.therapistNote ? <p className="mt-2 rounded bg-canvas px-3 py-2 text-[13px] text-ink-2"><span className="font-semibold">내부 메모</span> · {a.therapistNote}</p> : null}
              </li>
            ))}
          </ul>
        )}
      </QueryState>
    </div>
  );
}

function AssessmentForm({ patientId, initial, onDone, onConflict }: { patientId: string; initial: ClinicalAssessmentView | null; onDone: () => void; onConflict: () => void }) {
  const [f, setF] = useState<CreateClinicalAssessmentRequest>(() =>
    initial
      ? {
          assessmentType: initial.assessmentType,
          assessedAt: initial.assessedAt,
          patientReportedComplaint: initial.patientReportedComplaint ?? "",
          observedMovement: initial.observedMovement ?? "",
          functionalGoal: initial.functionalGoal ?? "",
          therapistNote: initial.therapistNote ?? "",
          visibility: initial.visibility,
        }
      : emptyForm(),
  );
  const [current, setCurrent] = useState<ClinicalAssessmentView | null>(initial);
  const set = (k: keyof CreateClinicalAssessmentRequest) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const save = useMutation({
    mutationFn: async (finalize: boolean) => {
      let saved = current ? await rehabApi.updateAssessment(current.id, { ...f, revision: current.revision }) : await rehabApi.createAssessment(patientId, f);
      setCurrent(saved);
      if (finalize) saved = await rehabApi.finalizeAssessment(saved.id, saved.revision);
      return { saved, finalize };
    },
    onSuccess: ({ finalize }) => {
      toast.success(finalize ? "평가를 완료했습니다" : "임시 저장했습니다");
      if (finalize) onDone();
    },
  });
  return (
    <Panel title={initial ? (initial.version > 1 ? `평가 수정본 v${initial.version}` : "평가 이어서 작성") : "평가 작성"} description="환자가 말한 내용과 치료사가 관찰한 내용을 구분해 기록합니다. 자동 진단·판독 기능은 없습니다.">
      <form className="grid gap-4 md:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(false); }} data-testid="assessment-form">
        <Field id="as-type" label="평가 유형" required>
          <Select id="as-type" value={f.assessmentType} onChange={set("assessmentType")} options={Object.entries(ASSESSMENT_TYPE).map(([value, label]) => ({ value, label }))} />
        </Field>
        <Field id="as-date" label="평가 날짜" required>
          <Input id="as-date" type="date" value={f.assessedAt} onChange={set("assessedAt")} required />
        </Field>
        <Field id="as-complaint" label="환자 자기보고 내용" hint="환자가 직접 말한 불편·증상">
          <Textarea id="as-complaint" value={f.patientReportedComplaint ?? ""} onChange={set("patientReportedComplaint")} maxLength={2000} />
        </Field>
        <Field id="as-observed" label="치료사 관찰 내용" hint="치료사가 직접 관찰한 움직임(AI 추론 아님)">
          <Textarea id="as-observed" value={f.observedMovement ?? ""} onChange={set("observedMovement")} maxLength={4000} />
        </Field>
        <Field id="as-goal" label="기능적 목표">
          <Textarea id="as-goal" rows={3} value={f.functionalGoal ?? ""} onChange={set("functionalGoal")} maxLength={2000} />
        </Field>
        <Field id="as-note" label="치료사 메모(내부)" hint="환자·관리자 화면에 표시되지 않습니다">
          <Textarea id="as-note" rows={3} value={f.therapistNote ?? ""} onChange={set("therapistNote")} maxLength={4000} />
        </Field>
        <Field id="as-vis" label="공개 범위">
          <Select id="as-vis" value={f.visibility} onChange={(e) => setF((x) => ({ ...x, visibility: e.target.value as RecordVisibility }))} options={[{ value: "INTERNAL", label: "내부 기록" }, { value: "PATIENT_VISIBLE", label: "환자에게 공개(내부 메모 제외)" }]} />
        </Field>
        <div className="md:col-span-2"><MutationError error={save.error} onReload={() => { onConflict(); onDone(); }} /></div>
        <div className="flex flex-wrap gap-2 md:col-span-2">
          <Button type="submit" variant="secondary" loading={save.isPending && save.variables === false} disabled={save.isPending}>임시 저장</Button>
          <Button type="button" loading={save.isPending && save.variables === true} disabled={save.isPending} onClick={() => save.mutate(true)} data-testid="assessment-finalize">평가 완료</Button>
          <Button type="button" variant="ghost" onClick={onDone} disabled={save.isPending}>취소</Button>
        </div>
      </form>
    </Panel>
  );
}

// ── 목표 ──────────────────────────────────────────────────────────────────

function GoalsTab({ patientId }: { patientId: string }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const goals = useQuery({ queryKey: rk.goals(orgId, patientId), queryFn: () => rehabApi.goals(patientId) });
  const [title, setTitle] = useState("");
  const [targetDate, setTargetDate] = useState("");
  const [internal, setInternal] = useState(false);
  const invalidate = () => { void qc.invalidateQueries({ queryKey: rk.goals(orgId, patientId) }); void qc.invalidateQueries({ queryKey: rk.patient(orgId, patientId) }); };
  const create = useMutation({
    mutationFn: () => rehabApi.createGoal(patientId, { title: title.trim(), targetDate: targetDate || null, visibility: internal ? "INTERNAL" : "PATIENT_VISIBLE" }),
    onSuccess: () => { setTitle(""); setTargetDate(""); invalidate(); toast.success("재활 목표를 등록했습니다"); },
  });
  const setStatus = useMutation({ mutationFn: (v: { id: string; revision: number; status: string }) => rehabApi.setGoalStatus(v.id, v.revision, v.status), onSuccess: invalidate, onError: invalidate });
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
      <QueryState query={goals} isEmpty={(d) => d.length === 0} empty={{ title: "재활 목표가 없습니다" }}>
        {(rows) => (
          <TableContainer label="재활 목표">
            <Table>
              <THead><TR><TH>목표</TH><TH>목표일</TH><TH>공개</TH><TH>상태(치료사 검토)</TH></TR></THead>
              <TBody>
                {rows.map((g) => (
                  <TR key={g.id}>
                    <TD className="font-semibold text-navy">{g.title}</TD>
                    <TD>{g.targetDate ? formatDate(g.targetDate) : "-"}</TD>
                    <TD>{g.visibility === "PATIENT_VISIBLE" ? "환자 공개" : "내부"}</TD>
                    <TD>
                      <Select aria-label={`${g.title} 상태`} value={g.status} disabled={setStatus.isPending} onChange={(e) => setStatus.mutate({ id: g.id, revision: g.revision, status: e.target.value })} options={Object.entries(GOAL_STATUS).map(([value, e]) => ({ value, label: e.label }))} />
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </TableContainer>
        )}
      </QueryState>
      <Panel title="목표 등록" description="달성 여부는 치료사가 검토해 변경합니다. 운동 횟수로 자동 판정하지 않습니다.">
        <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); if (title.trim()) create.mutate(); }}>
          <Field id="goal-title" label="목표" required><Input id="goal-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} /></Field>
          <Field id="goal-date" label="목표일"><Input id="goal-date" type="date" value={targetDate} onChange={(e) => setTargetDate(e.target.value)} /></Field>
          <Checkbox id="goal-internal" label="내부 목표(환자 비공개)" checked={internal} onChange={(e) => setInternal(e.target.checked)} />
          <MutationError error={create.error ?? setStatus.error} onReload={invalidate} />
          <Button type="submit" loading={create.isPending} disabled={!title.trim()}>등록</Button>
        </form>
      </Panel>
    </div>
  );
}

// ── 프로그램 ──────────────────────────────────────────────────────────────

function PlansTab({ patientId }: { patientId: string }) {
  const { orgId } = useOrg();
  const plans = useQuery({ queryKey: rk.plans(orgId, patientId), queryFn: () => rehabApi.plansOf(patientId) });
  return (
    <div className="flex flex-col gap-4">
      <div className="flex justify-end"><ButtonLink size="sm" href={`/therapist/patients/${patientId}/plans/new`}>프로그램 생성</ButtonLink></div>
      <QueryState query={plans} isEmpty={(d) => d.length === 0} empty={{ title: "재활 프로그램이 없습니다" }}>
        {(rows) => (
          <TableContainer label="재활 프로그램 목록">
            <Table>
              <THead><TR><TH>프로그램</TH><TH>상태</TH><TH>기간</TH><TH numeric>운동</TH><TH numeric>버전</TH><TH className="text-right">상세</TH></TR></THead>
              <TBody>
                {rows.map((p) => (
                  <TR key={p.id}>
                    <TD className="font-semibold text-navy">{p.title}</TD>
                    <TD><StatusPill entry={PLAN_STATUS[p.status]} /></TD>
                    <TD>{p.startDate ? formatDate(p.startDate) : "-"} ~ {p.endDate ? formatDate(p.endDate) : "-"}</TD>
                    <TD numeric>{p.exerciseCount}</TD>
                    <TD numeric>v{p.version}</TD>
                    <TD className="text-right"><Link className="font-semibold text-primary hover:underline" href={`/therapist/plans/${p.id}`}>상세<span className="sr-only"> {p.title}</span></Link></TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </TableContainer>
        )}
      </QueryState>
    </div>
  );
}

// ── 수행 기록 · 자기보고 ─────────────────────────────────────────────────

function SessionsTab({ patientId }: { patientId: string }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const sessions = useQuery({ queryKey: rk.sessions(orgId, patientId), queryFn: () => rehabApi.patientSessions(patientId, { limit: 30 }) });
  const checkIns = useQuery({ queryKey: rk.checkIns(orgId, patientId), queryFn: () => rehabApi.patientCheckIns(patientId) });
  const ack = useMutation({ mutationFn: (id: string) => rehabApi.acknowledgeCheckIn(id), onSuccess: () => void qc.invalidateQueries({ queryKey: rk.checkIns(orgId, patientId) }) });
  return (
    <div className="grid gap-6 xl:grid-cols-[3fr_2fr]">
      <Panel title="운동 수행 기록" description="환자가 직접 입력한 수동 기록입니다. 목표는 수행 당시 프로그램 버전 기준입니다.">
        <QueryState query={sessions} isEmpty={(d) => d.length === 0} empty={{ title: "수행 기록이 없습니다" }}>
          {(rows) => (
            <ul className="flex flex-col gap-3" data-testid="session-records">
              {rows.map((s) => (
                <li key={s.id} className="rounded-lg border border-line p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-navy">{formatDate(s.scheduledDate)}</span>
                    <StatusPill entry={SESSION_STATUS[s.status]} />
                    <span className="text-[12.5px] text-ink-3">프로그램 v{s.planVersion} · {s.source === "MANUAL" ? "수동 기록" : "AI"}</span>
                  </div>
                  {s.performances.length ? (
                    <ul className="mt-2 grid gap-1 text-[13.5px]">
                      {s.performances.map((p) => (
                        <li key={p.id} className="flex flex-wrap items-center gap-2">
                          <span>{p.title}</span>
                          <StatusPill entry={PERFORMANCE_STATUS[p.completionStatus]} />
                          <span className="text-ink-3">목표 {targetText(p)} · 기록 {p.completedSets ?? "-"}세트 {p.completedRepetitions ?? "-"}회 {p.durationSeconds != null ? `${p.durationSeconds}초` : ""}</span>
                        </li>
                      ))}
                    </ul>
                  ) : <p className="mt-1 text-[13px] text-ink-3">항목 기록 없음{s.abortReason ? ` · 중단 사유: ${s.abortReason}` : ""}</p>}
                </li>
              ))}
            </ul>
          )}
        </QueryState>
      </Panel>
      <Panel title="환자 상태 기록(자기보고)" description="환자가 직접 입력한 값이며 진단·회복 지표가 아닙니다.">
        <QueryState query={checkIns} isEmpty={(d) => d.length === 0} empty={{ title: "상태 기록이 없습니다" }}>
          {(rows) => (
            <ul className="flex flex-col gap-3" data-testid="check-in-records">
              {rows.map((c) => (
                <li key={c.id} className="rounded-lg border border-line p-3 text-[13.5px]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-ink-3">{formatDateTime(c.recordedAt)} · 자기보고</span>
                    {c.requestsTherapistReview && !c.acknowledgedAt ? (
                      <Button size="sm" variant="secondary" loading={ack.isPending && ack.variables === c.id} onClick={() => ack.mutate(c.id)}>확인 처리</Button>
                    ) : c.requestsTherapistReview ? <Badge tone="success">확인함</Badge> : null}
                  </div>
                  <p className="mt-1">불편감 {c.discomfortScore ?? "-"}/10 · 체감 난이도 {c.perceivedDifficulty ?? "-"}/5</p>
                  {c.conditionNote ? <p className="mt-1 whitespace-pre-wrap text-ink-2">{c.conditionNote}</p> : null}
                  {c.requestsTherapistReview ? <Badge tone="warning" className="mt-1">치료사 확인 요청</Badge> : null}
                </li>
              ))}
            </ul>
          )}
        </QueryState>
      </Panel>
    </div>
  );
}

// ── AI 분석 ───────────────────────────────────────────────────────────────

/** STEP 08~12 분석 결과 연결 경계: 현재 서버는 NOT_CONNECTED와 빈 목록을 반환한다(가짜 결과 없음). */
function AnalysisTab({ patientId }: { patientId: string }) {
  const { orgId } = useOrg();
  const q = useQuery({ queryKey: rk.analyses(orgId, patientId), queryFn: () => rehabApi.analyses(patientId) });
  return (
    <QueryState query={q}>
      {(d) =>
        d.items.length === 0 ? (
          <IntegrationPending title="AI 분석 기록 없음 · 실제 분석 연동 미완료" step="STEP 08~12">
            <p>MediaPipe 자세·운동 동작·보행 분석이 연결되면 치료사 검토(NOT_REVIEWED → REVIEWED) 후 이 탭에 표시됩니다. 현재는 분석을 실행하지 않으며 임의 결과를 만들지 않습니다.</p>
          </IntegrationPending>
        ) : null
      }
    </QueryState>
  );
}

// ── 피드백 ────────────────────────────────────────────────────────────────

function FeedbackTab({ patientId }: { patientId: string }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const list = useQuery({ queryKey: rk.feedback(orgId, patientId), queryFn: () => rehabApi.patientFeedback(patientId) });
  const [content, setContent] = useState("");
  const [internal, setInternal] = useState(false);
  const invalidate = () => void qc.invalidateQueries({ queryKey: rk.feedback(orgId, patientId) });
  const create = useMutation({ mutationFn: () => rehabApi.createFeedback(patientId, { content: content.trim(), visibility: internal ? "INTERNAL" : "PATIENT_VISIBLE" }), onSuccess: () => { setContent(""); invalidate(); toast.success("피드백 초안을 저장했습니다", "공개 전에는 환자에게 보이지 않습니다."); } });
  const publish = useMutation({ mutationFn: (v: { id: string; revision: number }) => rehabApi.publishFeedback(v.id, v.revision), onSuccess: () => { invalidate(); void qc.invalidateQueries({ queryKey: rk.timeline(orgId, patientId) }); toast.success("환자에게 공개했습니다"); }, onError: invalidate });
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
      <QueryState query={list} isEmpty={(d) => d.length === 0} empty={{ title: "작성한 피드백이 없습니다" }}>
        {(rows) => (
          <ul className="flex flex-col gap-3" data-testid="feedback-list">
            {rows.map((f) => (
              <li key={f.id} className="rounded-lg border border-line bg-surface p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-[13px] text-ink-3">
                    <span>{formatDateTime(f.createdAt)} · {f.therapist.displayName}</span>
                    <Badge tone={f.visibility === "INTERNAL" ? "neutral" : f.status === "PUBLISHED" ? "success" : "warning"}>{f.visibility === "INTERNAL" ? "내부 기록" : f.status === "PUBLISHED" ? "환자 공개" : "공개 전 초안"}</Badge>
                  </div>
                  {f.status === "DRAFT" && f.visibility === "PATIENT_VISIBLE" ? (
                    <Button size="sm" leadingIcon={<Send aria-hidden className="size-4" />} loading={publish.isPending && publish.variables?.id === f.id} onClick={() => publish.mutate({ id: f.id, revision: f.revision })}>환자에게 공개</Button>
                  ) : null}
                </div>
                <p className="mt-2 whitespace-pre-wrap text-[14px]">{f.content}</p>
              </li>
            ))}
          </ul>
        )}
      </QueryState>
      <Panel title="피드백 작성">
        <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); if (content.trim()) create.mutate(); }}>
          <Field id="fb-content" label="내용" required><Textarea id="fb-content" rows={5} value={content} onChange={(e) => setContent(e.target.value)} maxLength={2000} /></Field>
          <Checkbox id="fb-internal" label="내부 기록(환자에게 공개하지 않음)" checked={internal} onChange={(e) => setInternal(e.target.checked)} />
          <MutationError error={create.error ?? publish.error} onReload={invalidate} />
          <Button type="submit" loading={create.isPending} disabled={!content.trim()}>초안 저장</Button>
          <p className="text-[12.5px] text-ink-3">채팅·SMS·이메일·Push 알림은 아직 연동되지 않았습니다.</p>
        </form>
      </Panel>
    </div>
  );
}

// ── 타임라인 ──────────────────────────────────────────────────────────────

function TimelineTab({ patientId }: { patientId: string }) {
  const { orgId } = useOrg();
  const q = useQuery({ queryKey: rk.timeline(orgId, patientId), queryFn: () => rehabApi.timeline(patientId) });
  return (
    <Panel title="활동 타임라인" description="실제 기록을 시간 역순으로 보여줍니다. 내부 메모·자기보고 원문은 표시하지 않습니다.">
      <QueryState query={q} isEmpty={(d) => d.items.length === 0} empty={{ title: "활동 기록이 없습니다" }}>
        {(d) => (
          <ol className="relative flex flex-col gap-3 border-l border-line pl-5" data-testid="timeline">
            {d.items.map((e) => (
              <li key={e.id} className="relative">
                <span aria-hidden className="absolute -left-[27px] top-1.5 size-3 rounded-full border-2 border-primary bg-surface" />
                <p className="text-[12.5px] text-ink-3">{formatDateTime(e.occurredAt)}</p>
                <p className="text-[14px] text-navy">{e.summary}</p>
              </li>
            ))}
          </ol>
        )}
      </QueryState>
      <ClinicalDisclaimer>타임라인은 기록 사실만 표시하며 임상적 해석을 포함하지 않습니다.</ClinicalDisclaimer>
    </Panel>
  );
}

