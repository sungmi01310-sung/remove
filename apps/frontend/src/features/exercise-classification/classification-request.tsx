"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { AnalysisJobView } from "@remove/shared-types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { isTerminal, pollInterval } from "@/features/ai-pipeline/api";
import { useOrg } from "@/features/rehab/use-org";
import { toast } from "@/stores/toast-store";
import { classificationApi, classificationKeys } from "./api";

const STATUS: Record<string, string> = { PENDING: "접수", QUEUED: "대기", RUNNING: "분류 중", RETRYING: "재시도 대기", SUCCEEDED: "완료", FAILED: "실패", CANCEL_REQUESTED: "취소 중", CANCELLED: "취소" };

const ERROR_TEXT: Record<string, string> = {
  MODEL_UNAVAILABLE: "운동 분류 모델을 사용할 수 없습니다. 운동을 직접 선택해 주세요.",
  CLASSIFICATION_SESSION_NOT_ANALYZABLE: "분류할 수 없는 기록입니다(미완료 또는 좌표 없음).",
  CONSENT_REQUIRED: "환자 동의(카메라·AI 처리·좌표 저장)가 필요합니다.",
  RESOURCE_CONFLICT: "이 기록에 진행 중인 분석이 있습니다.",
};

/** 완료된 좌표 기록 → 운동 종류 분류 작업(담당 치료사, 202) → 상태 폴링. 결과가 나오기 전에는 예측을 표시하지 않는다. */
export function ClassificationRequest({ patientId, motionSessionId, disabledReason, onDone }: { patientId: string; motionSessionId: string; disabledReason?: string | null; onDone: () => void }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const [jobId, setJobId] = useState<string | null>(null);
  const req = useMutation({
    mutationFn: () => classificationApi.request(patientId, motionSessionId),
    onSuccess: (r) => setJobId(r.job.id),
    onError: (e: { code?: string }) => toast.error(ERROR_TEXT[e.code ?? ""] ?? "분류를 요청하지 못했습니다."),
  });
  const job = useQuery<AnalysisJobView>({
    queryKey: classificationKeys.job(orgId, jobId ?? "none"),
    queryFn: async () => {
      const j = await classificationApi.job(jobId!);
      if (j.status === "SUCCEEDED") {
        onDone();
        void qc.invalidateQueries({ queryKey: ["classification-results", orgId] });
      }
      return j;
    },
    enabled: Boolean(jobId),
    refetchInterval: (q) => pollInterval(q.state.data, q.state.status === "error"),
  });
  const status = job.data?.status;
  if (disabledReason && !status) return <span className="text-[12px] text-ink-3" data-testid="classification-disabled">{disabledReason}</span>;
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="classification-request">
      {status ? (
        <Badge tone={status === "SUCCEEDED" ? "success" : status === "FAILED" ? "danger" : "info"}>
          {STATUS[status] ?? status}
          {status === "FAILED" && job.data?.error ? ` (${job.data.error.code})` : ""}
        </Badge>
      ) : null}
      {!status || isTerminal(status) ? (
        <Button size="sm" variant="secondary" disabled={req.isPending || status === "SUCCEEDED"} onClick={() => req.mutate()} data-testid="request-classification">
          AI 운동 인식 요청
        </Button>
      ) : null}
    </div>
  );
}
