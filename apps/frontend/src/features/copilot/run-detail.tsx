"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useRef, useState } from "react";
import type { AgentReviewDecision, AgentReviewRequestView, AgentRunDetail } from "@remove/shared-types";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Panel } from "@/components/ui/panel";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { QueryState } from "@/features/rehab/common";
import { newRequestId, useOrg } from "@/features/rehab/use-org";
import { toast } from "@/stores/toast-store";
import { formatDateTime } from "@/utils/format";
import { copilotApi, copilotKeys } from "./api";
import { CopilotGate } from "./copilot-pages";
import { DraftContent } from "./draft-content";
import { DECISION_LABEL, INTENT_LABEL, isRunActive, OUTCOME, RUN_STATUS } from "./labels";
import { CopilotError, CopilotRequestForm } from "./request-form";
import { TraceTimeline } from "./trace-timeline";

const POLL_MS = 2000;

/** /therapist/copilot/runs/[id] */
export function CopilotRunPage() {
  const id = String(useParams<Record<string, string>>().id ?? "");
  return (
    <CopilotGate>
      <CopilotRun key={id} id={id} />
    </CopilotGate>
  );
}

export function CopilotRun({ id }: { id: string }) {
  const { orgId } = useOrg();
  const run = useQuery({
    queryKey: copilotKeys.run(orgId, id),
    queryFn: () => copilotApi.run(id),
    retry: false,
    refetchInterval: (q) => (q.state.data && isRunActive(q.state.data.status) ? POLL_MS : false),
  });
  return <QueryState query={run} loadingLabel="작업 불러오는 중">{(r) => <RunView run={r} />}</QueryState>;
}

function RunView({ run: r }: { run: AgentRunDetail }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const active = isRunActive(r.status);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: copilotKeys.run(orgId, r.id) });
    void qc.invalidateQueries({ queryKey: copilotKeys.allThreads(orgId) });
  };
  // 상태가 바뀌면 타임라인을 다시 읽는다. 키에 상태를 넣어 끝난 뒤의 기록이 빠지지 않게 한다
  const trace = useQuery({
    queryKey: [...copilotKeys.trace(orgId, r.id), r.status],
    queryFn: () => copilotApi.trace(r.id),
    refetchInterval: active ? POLL_MS : false,
    placeholderData: (prev) => prev,
  });
  const cancel = useMutation({ mutationFn: () => copilotApi.cancel(r.id), onSuccess: () => (toast.success("작업을 취소했습니다."), refresh()), onError: refresh });
  const status = RUN_STATUS[r.status];
  const done = r.status === "COMPLETED" || r.status === "PARTIAL";
  return (
    <div className="flex flex-col gap-6" data-testid="copilot-run" data-status={r.status} data-outcome={r.outcome ?? ""}>
      <Panel
        title={r.request ?? "보관 기간이 지나 요청 내용이 지워졌습니다."}
        action={active || r.status === "WAITING_FOR_REVIEW" ? <Button size="sm" variant="secondary" loading={cancel.isPending} onClick={() => cancel.mutate()} data-testid="copilot-cancel">작업 취소</Button> : undefined}
      >
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2" role="status">
            {active ? <Spinner size="sm" label="" /> : null}
            <Badge tone={status.tone}>{status.label}</Badge>
            {r.outcome && !active ? <Badge tone={OUTCOME[r.outcome].tone}>{OUTCOME[r.outcome].label}</Badge> : null}
            {r.isMock ? <Badge tone="demo">테스트용 모의 출력</Badge> : null}
            <span className="text-[13px] text-ink-2">
              {[r.patientId ? null : "환자 선택 안 함", r.intent ? INTENT_LABEL[r.intent] : null, formatDateTime(r.createdAt), r.llmModelId && r.usage?.llmCalls ? r.llmModelId : null].filter(Boolean).join(" · ")}
              {r.patientId ? (
                <>
                  {" · "}
                  <Link href={`/therapist/patients/${r.patientId}/copilot`} className="font-semibold text-primary hover:underline">{r.patientName ?? "환자"}</Link>
                </>
              ) : null}
            </span>
          </div>
          {active ? <p className="text-sm text-ink-2">화면을 나가도 계속 처리합니다. 문장 작성이 필요한 요청은 로컬 모델이라 몇 분 걸릴 수 있습니다.</p> : null}
          <CopilotError error={cancel.error} title="취소하지 못했습니다." />
          <RunProblem run={r} />
        </div>
      </Panel>

      {r.status === "WAITING_FOR_REVIEW" ? <ReviewSection run={r} onDecided={refresh} /> : null}
      {done ? <ResultSection run={r} /> : null}
      {r.reviews.length ? (
        <Panel title="검토 이력">
          <ul className="flex flex-col gap-2 text-sm" data-testid="copilot-reviews">
            {r.reviews.map((v) => (
              <li key={v.id}>
                <span className="font-semibold text-navy">초안 {v.draftVersion} {DECISION_LABEL[v.decision]}</span> <span className="text-ink-2">{formatDateTime(v.createdAt)}</span>
                {v.comment ? <p className="whitespace-pre-wrap text-ink">{v.comment}</p> : null}
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
      <Panel title="실행 과정">
        <QueryState query={trace} loadingLabel="실행 기록 불러오는 중">{(t) => <TraceTimeline trace={t} />}</QueryState>
      </Panel>
      {!active && r.status !== "WAITING_FOR_REVIEW" ? (
        <Panel title="이어서 요청" description="앞 작업의 기록 종류와 기간을 이어받습니다. 예: ‘그중 보행 기록만 다시 정리해 줘.’">
          <CopilotRequestForm patientId={r.patientId} threadId={r.threadId} />
        </Panel>
      ) : null}
    </div>
  );
}

/** 실패·취소·만료 안내. 모델을 쓸 수 없는 경우와 동의 문제를 구분한다. */
function RunProblem({ run: r }: { run: AgentRunDetail }) {
  if (r.status === "FAILED" || (r.status === "CANCELLED" && r.errorCode && r.errorCode !== "AGENT_RUN_CANCELLED")) {
    const title =
      r.errorCode === "AGENT_MODEL_UNAVAILABLE" ? "언어 모델을 사용할 수 없습니다." : r.errorCode === "AGENT_CONSENT_REVOKED" ? "환자 동의가 없어 중단했습니다." : r.errorCode === "AGENT_CONTEXT_INVALID" ? "권한이 바뀌어 중단했습니다." : "작업을 끝내지 못했습니다.";
    return (
      <Alert tone={r.errorCode === "AGENT_CONSENT_REVOKED" ? "warning" : "danger"} title={title}>
        <span data-testid="copilot-error" data-code={r.errorCode}>
          {r.errorMessage}
          {r.errorCode === "AGENT_MODEL_UNAVAILABLE" ? " 측정값 비교나 기록 누락 확인처럼 문장을 새로 쓰지 않는 요청은 계속 사용할 수 있습니다." : ""}
        </span>
      </Alert>
    );
  }
  if (r.status === "EXPIRED") return <Alert tone="info" title="검토 기한이 지나 초안을 닫았습니다.">필요하면 다시 요청해 주세요.</Alert>;
  if (r.status === "REJECTED") return <Alert tone="info" title="반려한 초안입니다.">결과로 확정하지 않았습니다.</Alert>;
  return null;
}

function ResultSection({ run: r }: { run: AgentRunDetail }) {
  const { orgId } = useOrg();
  const q = useQuery({ queryKey: copilotKeys.content(orgId, r.id, "result"), queryFn: () => copilotApi.result(r.id), retry: false, staleTime: 0, gcTime: 0 });
  return (
    <Panel>
      {q.isPending ? <p role="status" className="text-sm text-ink-2">결과를 불러오는 중…</p> : null}
      <CopilotError error={q.error} title="결과를 불러오지 못했습니다." />
      {q.data ? <DraftContent draft={q.data} /> : null}
    </Panel>
  );
}

function ReviewSection({ run: r, onDecided }: { run: AgentRunDetail; onDecided: () => void }) {
  const { orgId } = useOrg();
  // 볼 때마다 동의와 원본 상태를 다시 확인한다
  const q = useQuery({ queryKey: copilotKeys.content(orgId, r.id, `review-${r.currentDraftVersion}`), queryFn: () => copilotApi.reviewRequest(r.id), retry: false, staleTime: 0, gcTime: 0 });
  return (
    <Panel title="검토할 초안" description={q.data?.reviewExpiresAt ? `${formatDateTime(q.data.reviewExpiresAt)}까지 결정하지 않으면 닫힙니다.` : undefined}>
      {q.isPending ? <p role="status" className="text-sm text-ink-2">초안을 불러오는 중…</p> : null}
      <CopilotError error={q.error} title="초안을 불러오지 못했습니다." />
      {q.data ? (
        <div className="flex flex-col gap-6">
          <DraftContent draft={q.data.draft} />
          <ReviewForm view={q.data} onDecided={onDecided} onConflict={() => (onDecided(), void q.refetch())} />
        </div>
      ) : null}
    </Panel>
  );
}

function ReviewForm({ view, onDecided, onConflict }: { view: AgentReviewRequestView; onDecided: () => void; onConflict: () => void }) {
  const [comment, setComment] = useState("");
  const keys = useRef(new Map<string, string>());
  const d = view.draft;
  const decide = useMutation({
    mutationFn: (decision: AgentReviewDecision) => {
      const body = { draftVersion: d.version, draftContentHash: d.contentSha256, evidenceSnapshotHash: d.evidenceSnapshotHash, ...(comment.trim() ? { comment: comment.trim() } : {}) };
      if (decision === "REJECT") return copilotApi.reject(d.runId, body);
      const sig = `${decision}:${comment.trim()}`;
      if (!keys.current.has(sig)) keys.current.set(sig, newRequestId());
      return (decision === "APPROVE" ? copilotApi.approve : copilotApi.requestChanges)(d.runId, body, keys.current.get(sig)!);
    },
    onSuccess: (_r, decision) => (toast.success({ APPROVE: "승인했습니다.", REQUEST_CHANGES: "수정을 요청했습니다. 최신 기록으로 다시 정리합니다.", REJECT: "반려했습니다." }[decision]), onDecided()),
    onError: onConflict,
  });
  const button = (decision: AgentReviewDecision, variant: "primary" | "secondary" | "danger", disabled = false) => (
    <Button variant={variant} disabled={disabled || decide.isPending} loading={decide.isPending && decide.variables === decision} onClick={() => decide.mutate(decision)} data-testid={`review-${decision}`}>
      {DECISION_LABEL[decision]}
    </Button>
  );
  return (
    <div className="flex flex-col gap-4 border-t border-line pt-5" data-testid="copilot-review">
      {view.approvable ? null : (
        <Alert tone="warning" title={view.blockedReason === "AGENT_REVIEW_EXPIRED" ? "검토 기한이 지났습니다." : "근거 기록이 바뀌어 승인할 수 없습니다."}>
          {view.blockedReason === "AGENT_REVIEW_EXPIRED" ? "다시 요청해 주세요." : "수정 요청을 보내면 최신 기록으로 다시 정리합니다."}
        </Alert>
      )}
      <Field id="cp-comment" label="검토 의견" hint="수정 요청에는 꼭 적어 주세요. 환자 이름이나 연락처는 적지 마세요.">
        <Textarea id="cp-comment" rows={2} maxLength={500} aria-describedby="cp-comment-hint" value={comment} onChange={(e) => setComment(e.target.value)} />
      </Field>
      <CopilotError error={decide.error} title="결정을 저장하지 못했습니다." />
      <div className="flex flex-wrap gap-2">
        {button("APPROVE", "primary", !view.approvable)}
        {button("REQUEST_CHANGES", "secondary", comment.trim().length < 2)}
        {button("REJECT", "danger")}
      </div>
      <p className="text-[13px] text-ink-2">승인하면 이 작업의 결과로 확정합니다. 환자에게 보내거나 치료 일지·운동 계획을 바꾸지 않습니다.</p>
    </div>
  );
}
