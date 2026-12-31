"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Send } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { AGENT_REQUEST_MAX_LENGTH, AGENT_REQUEST_MIN_LENGTH } from "@remove/shared-types";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { newRequestId, useOrg } from "@/features/rehab/use-org";
import { ApiError } from "@/lib/api-client";
import { copilotApi, copilotKeys } from "./api";
import { KNOWLEDGE_SUGGESTIONS, PERIOD_OPTIONS, SUGGESTIONS, withPeriod } from "./labels";

/** 요청 실패 안내. 동의 필요와 권한 없음을 다른 오류와 구분한다. */
export function CopilotError({ error, title = "요청하지 못했습니다." }: { error: unknown; title?: string }) {
  if (!error) return null;
  const e = error instanceof ApiError ? error : null;
  if (e?.code === "CONSENT_REQUIRED")
    return (
      <Alert live tone="warning" title="환자 동의가 필요합니다.">
        환자가 ‘AI 기록 종합 정리’에 동의해야 기록을 모아 볼 수 있습니다. 치료사는 대신 동의할 수 없습니다.
      </Alert>
    );
  if (e?.status === 403 || e?.status === 404) return <Alert live tone="danger" title="볼 수 없는 정보입니다.">담당 환자가 아니거나 삭제된 작업입니다.</Alert>;
  return <Alert live tone="danger" title={title}>{e?.message ?? "잠시 후 다시 시도해 주세요."}</Alert>;
}

/**
 * 업무 요청. threadId가 있으면 그 대화에 이어서, 없으면 새 대화를 만들어 보낸다.
 * 환자는 대화에 고정되며 요청 문장으로 바꿀 수 없다.
 */
export function CopilotRequestForm({ patientId, threadId }: { patientId: string | null; threadId?: string }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const router = useRouter();
  const [text, setText] = useState("");
  const [period, setPeriod] = useState("");
  const [experimental, setExperimental] = useState(false);
  // 네트워크 오류 뒤 다시 보내도 같은 대화·같은 작업으로 처리되도록 성공할 때까지 유지한다
  const attempt = useRef<{ sig: string; key: string; threadId?: string } | null>(null);
  const request = withPeriod(text, period);
  const invalid = text.trim().length < AGENT_REQUEST_MIN_LENGTH || request.length > AGENT_REQUEST_MAX_LENGTH;

  const send = useMutation({
    mutationFn: async () => {
      const sig = JSON.stringify([patientId, threadId, request, experimental]);
      if (attempt.current?.sig !== sig) attempt.current = { sig, key: newRequestId(), threadId };
      const a = attempt.current;
      a.threadId ??= (await copilotApi.createThread(patientId)).id;
      return copilotApi.createRun({ threadId: a.threadId, request, includeExperimental: experimental }, a.key);
    },
    onSuccess: (r) => {
      attempt.current = null;
      void qc.invalidateQueries({ queryKey: copilotKeys.allThreads(orgId) });
      router.push(`/therapist/copilot/runs/${r.runId}`);
    },
  });
  const submit = () => {
    if (!invalid && !send.isPending) send.mutate();
  };

  return (
    <form
      className="flex flex-col gap-4"
      data-testid="copilot-form"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <Field id="cp-text" label={threadId ? "이어서 요청" : "요청 내용"} hint="환자 이름, 연락처, 등록번호는 적지 마세요. 진단·처방·계획 변경은 하지 않습니다.">
        <Textarea
          id="cp-text"
          rows={2}
          value={text}
          maxLength={AGENT_REQUEST_MAX_LENGTH - 20}
          aria-describedby="cp-text-hint"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
        />
      </Field>
      {threadId ? null : (
        <ul className="flex flex-wrap gap-2" aria-label="요청 예시">
          {(patientId ? SUGGESTIONS : KNOWLEDGE_SUGGESTIONS).map((x) => (
            <li key={x}>
              <button type="button" onClick={() => setText(x)} className="rounded-md border border-line-strong bg-surface px-3 py-1.5 text-left text-[13.5px] text-ink hover:border-primary">
                {x}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-end gap-4">
        {patientId ? (
          <>
            <Field id="cp-period" label="조회 기간" className="w-52">
              <Select id="cp-period" value={period} placeholder="요청 문장대로" onChange={(e) => setPeriod(e.target.value)} options={PERIOD_OPTIONS} />
            </Field>
            <Checkbox id="cp-exp" label="실험용 운동 자동 분류 포함" checked={experimental} onChange={(e) => setExperimental(e.target.checked)} />
          </>
        ) : null}
        <Button type="submit" className="ml-auto" disabled={invalid} loading={send.isPending} leadingIcon={<Send aria-hidden className="size-4" />}>
          요청
        </Button>
      </div>
      <CopilotError error={send.error} />
    </form>
  );
}
