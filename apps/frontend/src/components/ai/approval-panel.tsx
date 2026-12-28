"use client";

import { Check, Send, X } from "lucide-react";
import { useId, useState } from "react";
import type { TherapyNoteStatus } from "@remove/shared-types";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { StatusBadge } from "@/components/ui/status-badge";
import { Textarea } from "@/components/ui/textarea";
import type { NoteRevision } from "@/types/domain";
import { formatDateTime } from "@/utils/format";

export interface ApprovalPanelProps {
  status: TherapyNoteStatus;
  revisions: NoteRevision[];
  canEdit: boolean;
  hasEmptyItems: boolean;
  onRequestReview: () => void;
  onApprove: () => void;
  onReject: (reason: string) => void;
}

/** 검토 요청 → 승인/반려. 시연 상태로만 바뀌며 서버에 저장하지 않는다(STEP 15에서 PATCH/approve 연결). */
export function ApprovalPanel({ status, revisions, canEdit, hasEmptyItems, onRequestReview, onApprove, onReject }: ApprovalPanelProps) {
  const [confirm, setConfirm] = useState<"approve" | "reject" | null>(null);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string>();
  const reasonId = useId();

  return (
    <section aria-labelledby="approval-title" className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <h2 id="approval-title" className="text-[15px] font-bold text-navy">검토 · 승인</h2>
        <StatusBadge kind="note" status={status} />
      </div>
      {hasEmptyItems ? <p className="text-[13px] text-warning" role="status">⚠ 내용이 비어 있는 항목이 있습니다. 승인 전에 입력하거나 삭제하세요.</p> : null}
      <div className="flex flex-wrap gap-2">
        {status === "DRAFT" ? (
          <Button size="sm" variant="secondary" leadingIcon={<Send aria-hidden className="size-4" />} onClick={onRequestReview} disabled={!canEdit}>
            검토 요청
          </Button>
        ) : null}
        {status === "DRAFT" || status === "PENDING_REVIEW" ? (
          <>
            <Button size="sm" leadingIcon={<Check aria-hidden className="size-4" />} onClick={() => setConfirm("approve")} disabled={hasEmptyItems}>
              승인
            </Button>
            <Button size="sm" variant="secondary" className="text-danger" leadingIcon={<X aria-hidden className="size-4" />} onClick={() => setConfirm("reject")}>
              반려
            </Button>
          </>
        ) : null}
      </div>
      <div>
        <h3 className="text-[13px] font-semibold text-ink-2">수정 이력</h3>
        <ol className="mt-2 flex flex-col gap-2">
          {[...revisions].reverse().map((r, i) => (
            <li key={`${r.version}-${i}`} className="flex flex-col gap-0.5 rounded-md bg-canvas px-3 py-2 text-[13px]">
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-[12px] text-ink-2">v{r.version}</span>
                <StatusBadge kind="note" status={r.status} />
              </span>
              <span className="text-ink">{r.summary}</span>
              <span className="text-[12px] text-ink-2">
                {r.actor} · <span className="tabular">{formatDateTime(r.at)}</span>
              </span>
            </li>
          ))}
        </ol>
      </div>

      <Dialog
        open={confirm === "approve"}
        onClose={() => setConfirm(null)}
        title="치료 일지를 승인할까요?"
        description="승인하면 치료사 승인 기록으로 표시됩니다. (시연: 저장되지 않음)"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirm(null)}>취소</Button>
            <Button onClick={() => (onApprove(), setConfirm(null))}>승인</Button>
          </>
        }
      >
        <p className="text-sm text-ink">AI 초안의 모든 문장을 직접 확인했는지 다시 한 번 확인하세요. 승인 주체는 치료사입니다.</p>
      </Dialog>

      <Dialog
        open={confirm === "reject"}
        onClose={() => (setConfirm(null), setReasonError(undefined))}
        title="초안 반려"
        description="반려 사유는 수정 이력에 남습니다. (시연)"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirm(null)}>취소</Button>
            <Button
              variant="danger"
              onClick={() => {
                if (reason.trim().length < 5) {
                  setReasonError("반려 사유를 5자 이상 입력하세요.");
                  return;
                }
                onReject(reason.trim());
                setReason("");
                setReasonError(undefined);
                setConfirm(null);
              }}
            >
              반려
            </Button>
          </>
        }
      >
        <Field id={reasonId} label="반려 사유" required error={reasonError}>
          <Textarea id={reasonId} value={reason} onChange={(e) => setReason(e.target.value)} invalid={!!reasonError} aria-describedby={reasonError ? `${reasonId}-error` : undefined} />
        </Field>
      </Dialog>
    </section>
  );
}
