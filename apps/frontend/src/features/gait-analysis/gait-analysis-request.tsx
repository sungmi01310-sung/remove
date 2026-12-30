"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { AnalysisJobView } from "@remove/shared-types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { isTerminal, pollInterval } from "@/features/ai-pipeline/api";
import { useOrg } from "@/features/rehab/use-org";
import { toast } from "@/stores/toast-store";
import { gaitApi, gaitKeys } from "./api";

const STATUS: Record<string, string> = { PENDING: "접수", QUEUED: "대기", RUNNING: "분석 중", RETRYING: "재시도 대기", SUCCEEDED: "완료", FAILED: "실패", CANCEL_REQUESTED: "취소 중", CANCELLED: "취소" };

const ERROR_TEXT: Record<string, string> = {
  GAIT_SESSION_NOT_ANALYZABLE: "보행 분석에 사용할 수 없는 기록입니다(미완료 또는 좌표 없음).",
  GAIT_PROTOCOL_NOT_SET: "보행 촬영 프로토콜(진행 방향·보행 모드)이 없는 기록입니다. 보행 분석 화면에서 다시 기록하세요.",
  CONSENT_REQUIRED: "환자 동의(카메라·AI 처리·좌표 저장)가 필요합니다.",
  RESOURCE_CONFLICT: "이 기록에 진행 중인 분석이 있습니다.",
};

/** 완료된 보행 기록 → GAIT_ANALYSIS 작업(담당 치료사, 202) → 상태 폴링. 결과가 나오기 전에는 수치를 표시하지 않는다. */
export function GaitAnalysisRequest({ patientId, motionSessionId, onDone }: { patientId: string; motionSessionId: string; onDone: () => void }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const [jobId, setJobId] = useState<string | null>(null);
  const req = useMutation({
    mutationFn: () => gaitApi.request(patientId, motionSessionId),
    onSuccess: (r) => setJobId(r.job.id),
    onError: (e: { code?: string }) => toast.error(ERROR_TEXT[e.code ?? ""] ?? "보행 분석을 요청하지 못했습니다."),
  });
  const job = useQuery<AnalysisJobView>({
    queryKey: gaitKeys.job(orgId, jobId ?? "none"),
    queryFn: async () => {
      const j = await gaitApi.job(jobId!);
      if (j.status === "SUCCEEDED") {
        onDone();
        void qc.invalidateQueries({ queryKey: ["gait-results", orgId] });
      }
      return j;
    },
    enabled: Boolean(jobId),
    refetchInterval: (q) => pollInterval(q.state.data, q.state.status === "error"),
  });
  const status = job.data?.status;
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="gait-request">
      {status ? (
        <Badge tone={status === "SUCCEEDED" ? "success" : status === "FAILED" ? "danger" : "info"}>
          {STATUS[status] ?? status}
          {status === "FAILED" && job.data?.error ? ` (${job.data.error.code})` : ""}
        </Badge>
      ) : null}
      {!status || isTerminal(status) ? (
        <Button size="sm" variant="secondary" disabled={req.isPending || status === "SUCCEEDED"} onClick={() => req.mutate()} data-testid="request-gait">
          보행 분석 요청
        </Button>
      ) : null}
    </div>
  );
}
