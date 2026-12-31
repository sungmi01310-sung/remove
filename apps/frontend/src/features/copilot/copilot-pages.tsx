"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import type { ReactNode } from "react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Pagination } from "@/components/ui/pagination";
import { Panel } from "@/components/ui/panel";
import { Select } from "@/components/ui/select";
import { rehabApi, rk } from "@/features/rehab/api";
import { QueryError, QueryState } from "@/features/rehab/common";
import { useOrg } from "@/features/rehab/use-org";
import { toast } from "@/stores/toast-store";
import { formatDateTime } from "@/utils/format";
import { copilotApi, copilotKeys } from "./api";
import { INTENT_LABEL, isRunActive, OUTCOME, RUN_STATUS } from "./labels";
import { CopilotRequestForm } from "./request-form";

/** 기능이 꺼진 서버에서는 화면을 막는다 */
export function CopilotGate({ children }: { children: ReactNode }) {
  const { orgId } = useOrg();
  const q = useQuery({ queryKey: copilotKeys.access(orgId), queryFn: copilotApi.access });
  if (q.isError) return <QueryError error={q.error} onRetry={() => void q.refetch()} />;
  if (q.data && !q.data.enabled) return <Alert tone="info" title="이 서버에서는 AI Copilot이 꺼져 있습니다.">시스템 관리자가 켜면 사용할 수 있습니다.</Alert>;
  return <>{children}</>;
}

/** 내 최근 작업. 담당이 끝난 환자의 작업은 서버가 보내지 않는다. */
export function RecentRuns({ patientId }: { patientId?: string }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [removing, setRemoving] = useState<string | null>(null);
  const q = useQuery({
    queryKey: copilotKeys.threads(orgId, patientId ?? "all", page),
    queryFn: () => copilotApi.threads(page, patientId),
    refetchInterval: (s) => (s.state.data?.items.some((t) => t.runs[0] && isRunActive(t.runs[0].status)) ? 4000 : false),
  });
  const remove = useMutation({
    mutationFn: copilotApi.deleteThread,
    onSuccess: () => (setRemoving(null), toast.success("작업을 삭제했습니다."), void qc.invalidateQueries({ queryKey: copilotKeys.allThreads(orgId) })),
    onError: () => toast.error("삭제하지 못했습니다."),
  });
  return (
    <Panel title="최근 작업" description="보관 기간이 지나면 요청과 결과가 지워집니다.">
      <QueryState query={q} isEmpty={(d) => d.items.length === 0} empty={{ title: "아직 요청한 작업이 없습니다" }}>
        {(d) => (
          <>
            <ul className="divide-y divide-line" data-testid="copilot-threads">
              {d.items.map((t) => {
                const r = t.runs[0];
                return (
                  <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div className="min-w-0 flex-1">
                      {r ? (
                        <Link href={`/therapist/copilot/runs/${r.id}`} className="block truncate font-semibold text-navy hover:text-primary hover:underline">
                          {r.request ?? "지워진 요청"}
                        </Link>
                      ) : (
                        <span className="text-sm text-ink-2">요청 전</span>
                      )}
                      <p className="text-[13px] text-ink-2">
                        {[patientId ? null : (t.patientName ?? "환자 선택 안 함"), r?.intent ? INTENT_LABEL[r.intent] : null, formatDateTime(t.lastActivityAt)].filter(Boolean).join(" · ")}
                      </p>
                    </div>
                    {r ? <Badge tone={RUN_STATUS[r.status].tone}>{RUN_STATUS[r.status].label}</Badge> : null}
                    {r?.outcome && r.outcome !== "ANSWERED" ? <Badge tone={OUTCOME[r.outcome].tone}>{OUTCOME[r.outcome].label}</Badge> : null}
                    <Button size="sm" variant="ghost" aria-label="작업 삭제" onClick={() => setRemoving(t.id)}>
                      <Trash2 aria-hidden className="size-4" />
                    </Button>
                  </li>
                );
              })}
            </ul>
            {d.total > d.pageSize ? <Pagination page={page} pageCount={Math.ceil(d.total / d.pageSize)} totalItems={d.total} onPageChange={setPage} /> : null}
          </>
        )}
      </QueryState>
      <Dialog
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title="작업을 삭제할까요?"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setRemoving(null)}>닫기</Button>
            <Button variant="danger" loading={remove.isPending} onClick={() => removing && remove.mutate(removing)}>삭제</Button>
          </>
        }
      >
        <p className="text-sm text-ink-2">요청과 초안, 검토 내용이 함께 지워집니다. 원래 기록은 그대로 남습니다.</p>
      </Dialog>
    </Panel>
  );
}

/** /therapist/copilot */
export function CopilotHome() {
  const { orgId } = useOrg();
  const [patientId, setPatientId] = useState("");
  const patients = useQuery({ queryKey: ["copilot-patient-picker", orgId], queryFn: () => rehabApi.therapistPatients({ page: 1, limit: 50 }) });
  return (
    <CopilotGate>
      <div className="flex flex-col gap-6">
        <Panel title="업무 요청" description="확정한 기록만 조회해 정리합니다. 결과는 치료사가 확인하는 초안이며, 환자에게 공개되거나 기록을 바꾸지 않습니다.">
          <div className="flex flex-col gap-4">
            <Field id="cp-patient" label="환자" className="max-w-sm" hint={patients.isError ? "담당 환자 목록을 불러오지 못했습니다." : undefined}>
              <Select
                id="cp-patient"
                value={patientId}
                placeholder="선택 안 함(지식 문서만 조회)"
                onChange={(e) => setPatientId(e.target.value)}
                options={patients.data?.items.map((p) => ({ value: p.patientId, label: `${p.displayName} (${p.patientCode})` })) ?? []}
              />
            </Field>
            <CopilotRequestForm key={patientId || "none"} patientId={patientId || null} />
          </div>
        </Panel>
        <RecentRuns />
      </div>
    </CopilotGate>
  );
}

/** /therapist/patients/[id]/copilot */
export function PatientCopilot() {
  const patientId = String(useParams<Record<string, string>>().id ?? "");
  const { orgId } = useOrg();
  const detail = useQuery({ queryKey: rk.patient(orgId, patientId), queryFn: () => rehabApi.patientClinical(patientId), retry: false });
  return (
    <CopilotGate>
      <QueryState query={detail} loadingLabel="환자 정보 불러오는 중">
        {(p) => (
          <div className="flex flex-col gap-6">
            <Panel
              title={p.displayName}
              description={`등록번호 ${p.patientCode}`}
              action={<ButtonLink size="sm" variant="secondary" href={`/therapist/patients/${patientId}`}>환자 기록</ButtonLink>}
            >
              <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
                {(
                  [
                    ["진행 중 프로그램", p.activePlan?.title ?? "없음"],
                    ["평가 기록", `${p.assessmentSummary.total}건`],
                    ["최근 7일 완료 운동", `${p.activity.completedSessions7d}회`],
                    ["최근 활동", p.activity.lastActivityAt ? formatDateTime(p.activity.lastActivityAt) : "없음"],
                  ] as const
                ).map(([k, v]) => (
                  <div key={k}>
                    <dt className="text-[13px] text-ink-2">{k}</dt>
                    <dd className="font-semibold text-navy">{v}</dd>
                  </div>
                ))}
              </dl>
            </Panel>
            <Panel title="업무 요청" description="이 환자의 확정한 기록만 조회합니다. 결과는 치료사가 확인하는 초안입니다.">
              <CopilotRequestForm patientId={patientId} />
            </Panel>
            <RecentRuns patientId={patientId} />
          </div>
        )}
      </QueryState>
    </CopilotGate>
  );
}
