"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { AnalysisJobView } from "@remove/shared-types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { isTerminal, pollInterval } from "@/features/ai-pipeline/api";
import { useOrg } from "@/features/rehab/use-org";
import { toast } from "@/stores/toast-store";
import { postureApi, postureKeys } from "../api/posture.api";

const STATUS: Record<string, string> = { PENDING: "접수", QUEUED: "대기", RUNNING: "분석 중", RETRYING: "재시도 대기", SUCCEEDED: "완료", FAILED: "실패", CANCEL_REQUESTED: "취소 중", CANCELLED: "취소" };

const ERROR_TEXT: Record<string, string> = {
  POSTURE_SESSION_NOT_ANALYZABLE: "분석할 수 없는 기록입니다(촬영 방향 미지정·미완료·좌표 없음).",
  CONSENT_REQUIRED: "환자 동의(카메라·AI 처리·좌표 저장)가 필요합니다.",
  RESOURCE_CONFLICT: "이미 진행 중인 분석이 있습니다.",
};

/**
 * 완료된 좌표 기록 → 자세 분석 작업 요청(담당 치료사, 202) → 상태 폴링(STEP 07 간격 규칙).
 * 분석이 끝나기 전에는 측정값을 표시하지 않는다.
 */
export function PostureAnalysisRequest({ patientId, motionSessionId, captureView, onDone }: { patientId: string; motionSessionId: string; captureView: string; onDone: () => void }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const [jobId, setJobId] = useState<string | null>(null);
  const req = useMutation({
    mutationFn: (reanalyze: boolean) => postureApi.requestAnalysis(patientId, motionSessionId, reanalyze),
    onSuccess: (r) => setJobId(r.job.id),
    onError: (e: { code?: string }) => toast.error(ERROR_TEXT[e.code ?? ""] ?? "분석을 요청하지 못했습니다."),
  });
  const job = useQuery<AnalysisJobView>({
    queryKey: postureKeys.job(orgId, jobId ?? "none"),
    queryFn: async () => {
      const j = await postureApi.job(jobId!);
      if (j.status === "SUCCEEDED") {
        onDone();
        void qc.invalidateQueries({ queryKey: ["posture-results", orgId] });
      }
      return j;
    },
    enabled: Boolean(jobId),
    refetchInterval: (q) => pollInterval(q.state.data, q.state.status === "error"),
  });
  if (captureView === "UNKNOWN") return <span className="text-[12px] text-ink-3">촬영 방향 미지정</span>;
  const status = job.data?.status;
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="posture-request">
      {status ? (
        <Badge tone={status === "SUCCEEDED" ? "success" : status === "FAILED" ? "danger" : "info"}>
          {STATUS[status] ?? status}
          {status === "FAILED" && job.data?.error ? ` (${job.data.error.code})` : ""}
        </Badge>
      ) : null}
      {!status || isTerminal(status) ? (
        <Button size="sm" variant="secondary" disabled={req.isPending} onClick={() => req.mutate(status === "SUCCEEDED")} data-testid="request-posture-analysis">
          {status === "SUCCEEDED" ? "다시 분석" : "자세 분석 요청"}
        </Button>
      ) : null}
    </div>
  );
}
