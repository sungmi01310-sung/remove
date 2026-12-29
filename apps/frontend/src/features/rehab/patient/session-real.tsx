"use client";

import type { PerformanceStatus } from "@remove/shared-types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PendingBadge } from "@/components/ui/integration-pending";
import { Panel } from "@/components/ui/panel";
import { Select } from "@/components/ui/select";
import { toast } from "@/stores/toast-store";
import { formatMonthDay } from "@/utils/format";
import { rehabApi, rk } from "../api";
import { MutationError, QueryState } from "../common";
import { PERFORMANCE_STATUS, SESSION_STATUS, StatusPill, targetText } from "../labels";
import { newRequestId, useOrg } from "../use-org";

/**
 * 운동 수행 화면(수동 기록). 카메라 기반 자동 횟수 측정은 STEP 08~10 이후 연결하며, 지금은 분석 애니메이션·결과를 만들지 않는다.
 * 저장은 서버 응답 후 반영(낙관적 업데이트 없음). 각 요청은 멱등성 키를 갖는다.
 */
export function SessionReal({ sessionId }: { sessionId: string }) {
  const { orgId } = useOrg();
  const router = useRouter();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: rk.session(orgId, sessionId), queryFn: () => rehabApi.session(sessionId), retry: false });
  const [index, setIndex] = useState(0);
  const [form, setForm] = useState<Record<string, { sets: string; reps: string; secs: string; status: PerformanceStatus }>>({});
  const [abortOpen, setAbortOpen] = useState(false);
  const [abort, setAbort] = useState({ reason: "", discomfort: "", review: false });
  const refresh = (s?: Awaited<ReturnType<typeof rehabApi.session>>) => {
    if (s) qc.setQueryData(rk.session(orgId, sessionId), s);
    void qc.invalidateQueries({ queryKey: rk.today(orgId) });
    void qc.invalidateQueries({ queryKey: rk.progressAll(orgId) });
  };
  const record = useMutation({
    // 화면에 보이는 값(수정하지 않았으면 치료사 목표 기본값)을 그대로 전달한다
    mutationFn: (v: { itemId: string; f: { sets: string; reps: string; secs: string; status: PerformanceStatus } }) => {
      const n = (x: string) => (x === "" ? null : Number(x));
      const skipped = v.f.status === "SKIPPED";
      return rehabApi.recordPerformance(sessionId, {
        rehabPlanItemId: v.itemId,
        completedSets: skipped ? null : n(v.f.sets),
        completedRepetitions: skipped ? null : n(v.f.reps),
        durationSeconds: skipped ? null : n(v.f.secs),
        completionStatus: v.f.status,
        clientRequestId: newRequestId(),
      });
    },
    onSuccess: (s) => { refresh(s); toast.success("기록을 저장했습니다"); },
  });
  const complete = useMutation({ mutationFn: () => rehabApi.completeSession(sessionId), onSuccess: (s) => { refresh(s); toast.success("오늘 운동 기록을 완료했습니다"); router.push("/patient/progress?checkin=1&session=" + sessionId); } });
  const abortM = useMutation({
    mutationFn: () => rehabApi.abortSession(sessionId, { reason: abort.reason.trim() || null, discomfortScore: abort.discomfort === "" ? null : Number(abort.discomfort), requestsTherapistReview: abort.review, clientRequestId: newRequestId() }),
    onSuccess: (s) => { refresh(s); setAbortOpen(false); toast.info("운동을 중단했습니다", abort.review ? "담당 치료사에게 확인을 요청했습니다." : undefined); router.push("/patient/exercises"); },
  });

  return (
    <QueryState query={q} loadingLabel="운동 세션 불러오는 중">
      {(s) => {
        const ex = s.exercises[index];
        const done = new Map(s.performances.map((p) => [p.rehabPlanItemId, p]));
        const closed = s.status !== "IN_PROGRESS";
        const f = ex ? (form[ex.itemId] ?? { sets: String(done.get(ex.itemId)?.completedSets ?? ex.targetSets ?? ""), reps: String(done.get(ex.itemId)?.completedRepetitions ?? ex.targetRepetitions ?? ""), secs: String(done.get(ex.itemId)?.durationSeconds ?? ex.targetDurationSeconds ?? ""), status: done.get(ex.itemId)?.completionStatus ?? "COMPLETED" }) : null;
        const setF = (patch: Partial<NonNullable<typeof f>>) => ex && setForm((x) => ({ ...x, [ex.itemId]: { ...f!, ...patch } }));
        return (
          <div className="mx-auto flex w-full max-w-2xl flex-col gap-4" data-testid="exercise-session">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[14px] text-ink-2">{formatMonthDay(s.scheduledDate)} · 프로그램 v{s.planVersion} · {index + 1}/{s.exercises.length}</p>
              <StatusPill entry={SESSION_STATUS[s.status]} />
            </div>
            <ol className="flex gap-1" aria-label="진행">
              {s.exercises.map((e, i) => (
                <li key={e.itemId} className={`h-2 flex-1 rounded ${done.has(e.itemId) ? "bg-primary" : i === index ? "bg-primary-100" : "bg-grid"}`} aria-label={`${e.title} ${done.has(e.itemId) ? "기록됨" : "미기록"}`} />
              ))}
            </ol>
            {ex && f ? (
              <Panel title={ex.title} description={`목표 ${targetText(ex)}${ex.restDurationSeconds ? ` · 휴식 ${ex.restDurationSeconds}초` : ""} (치료사 지정)`} action={done.get(ex.itemId) ? <StatusPill entry={PERFORMANCE_STATUS[done.get(ex.itemId)!.completionStatus]} /> : null}>
                {ex.therapistInstruction ? <Alert tone="info" title="치료사 안내">{ex.therapistInstruction}</Alert> : null}
                <div className="mt-3 flex items-center gap-2 text-[13px] text-ink-3"><PendingBadge step="STEP 08~10" /> 카메라 자동 횟수 측정은 개발 예정입니다. 지금은 직접 입력해 주세요.</div>
                <form className="mt-4 grid gap-3 sm:grid-cols-4" onSubmit={(e) => { e.preventDefault(); record.mutate({ itemId: ex.itemId, f }); }}>
                  <Field id="pf-status" label="수행 결과" className="sm:col-span-4">
                    <Select id="pf-status" value={f.status} disabled={closed} onChange={(e) => setF({ status: e.target.value as PerformanceStatus })} options={[{ value: "COMPLETED", label: "완료" }, { value: "PARTIAL", label: "일부만 했어요" }, { value: "SKIPPED", label: "이 운동은 건너뛰었어요" }]} />
                  </Field>
                  {f.status !== "SKIPPED" ? (
                    <>
                      <Field id="pf-sets" label="세트"><Input id="pf-sets" type="number" inputMode="numeric" min={0} max={50} value={f.sets} disabled={closed} onChange={(e) => setF({ sets: e.target.value })} /></Field>
                      {ex.targetType !== "DURATION" ? <Field id="pf-reps" label="횟수"><Input id="pf-reps" type="number" inputMode="numeric" min={0} max={1000} value={f.reps} disabled={closed} onChange={(e) => setF({ reps: e.target.value })} /></Field> : null}
                      <Field id="pf-secs" label="운동 시간(초)"><Input id="pf-secs" type="number" inputMode="numeric" min={0} max={7200} value={f.secs} disabled={closed} onChange={(e) => setF({ secs: e.target.value })} /></Field>
                    </>
                  ) : null}
                  <div className="sm:col-span-4"><MutationError error={record.error} /></div>
                  {!closed ? <Button type="submit" className="sm:col-span-4" size="lg" loading={record.isPending} disabled={record.isPending} data-testid="save-performance">{done.has(ex.itemId) ? "기록 수정" : "기록 저장"}</Button> : null}
                </form>
              </Panel>
            ) : null}
            <div className="flex justify-between">
              <Button variant="secondary" leadingIcon={<ChevronLeft aria-hidden className="size-4" />} disabled={index === 0} onClick={() => setIndex((i) => i - 1)}>이전 운동</Button>
              <Button variant="secondary" disabled={index >= s.exercises.length - 1} onClick={() => setIndex((i) => i + 1)}>다음 운동<ChevronRight aria-hidden className="ml-1 size-4" /></Button>
            </div>
            <MutationError error={complete.error ?? abortM.error} />
            {!closed ? (
              <div className="flex flex-col gap-2 border-t border-line pt-4 sm:flex-row sm:justify-between">
                <Button variant="danger" size="lg" onClick={() => setAbortOpen(true)}>불편해요 · 중단하기</Button>
                <Button size="lg" loading={complete.isPending} disabled={complete.isPending || s.performances.length === 0} onClick={() => complete.mutate()} data-testid="complete-session">오늘 운동 완료</Button>
              </div>
            ) : <Alert tone="success" title="이 세션은 종료되었습니다">기록은 담당 치료사가 확인할 수 있습니다. 운동 완료가 회복이나 목표 달성을 의미하지는 않습니다.</Alert>}
            <Dialog
              open={abortOpen}
              onClose={() => !abortM.isPending && setAbortOpen(false)}
              title="운동 중단"
              description="불편감이 있으면 언제든 멈춰도 됩니다. 입력한 내용은 담당 치료사에게 자기보고로 전달됩니다."
              footer={<><Button variant="ghost" onClick={() => setAbortOpen(false)} disabled={abortM.isPending}>계속하기</Button><Button variant="danger" loading={abortM.isPending} onClick={() => abortM.mutate()}>중단</Button></>}
            >
              <div className="flex flex-col gap-3">
                <Field id="ab-discomfort" label="불편감(0~10, 선택)" hint="자기보고 값이며 진단 지표가 아닙니다"><Input id="ab-discomfort" type="number" min={0} max={10} value={abort.discomfort} onChange={(e) => setAbort({ ...abort, discomfort: e.target.value })} /></Field>
                <Field id="ab-reason" label="중단 사유(선택)"><Input id="ab-reason" value={abort.reason} onChange={(e) => setAbort({ ...abort, reason: e.target.value })} maxLength={300} /></Field>
                <Checkbox id="ab-review" label="담당 치료사에게 확인 요청" checked={abort.review} onChange={(e) => setAbort({ ...abort, review: e.target.checked })} />
              </div>
            </Dialog>
          </div>
        );
      }}
    </QueryState>
  );
}
