"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { LiveSessionView } from "@remove/shared-types";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { useOrg } from "@/features/rehab/use-org";
import { toast } from "@/stores/toast-store";
import { liveApi, liveKeys } from "./api";
import { ERROR_TEXT } from "./labels";
import { useLiveStore } from "./live-store";
import { LiveStatusView } from "./live-status";
import { LiveSummaryCard } from "./live-analysis-panel";
import { useLiveSocket } from "./use-live-socket";

/**
 * 담당 치료사의 실시간 확인 화면(STEP 13). 환자가 실시간 확인(F)에 동의하고 진행 중인 세션이 있을 때만 연결된다.
 * 원본 좌표·영상은 받지 않고 각도·반복·품질 Metric만 받는다. 응급 감시 기능이 아니며, 연결이 의료 감독을 의미하지 않는다.
 */
export function TherapistLiveMonitor({ patientId }: { patientId: string }) {
  const { orgId } = useOrg();
  const active = useQuery({ queryKey: liveKeys.active(orgId, patientId), queryFn: () => liveApi.activeForPatient(patientId), refetchInterval: 5000 });
  const session = active.data?.session ?? null;
  // 종료 후에도 마지막 세션을 유지(확정 분석 요청·요약 확인용) — 파생 상태 갱신
  const [last, setLast] = useState<LiveSessionView | null>(null);
  if (session && session.id !== last?.id) setLast(session);
  useLiveSocket(session?.id ?? null, "MONITOR");
  const summary = useQuery({ queryKey: liveKeys.summary(orgId, last?.id ?? "none"), queryFn: () => liveApi.summary(last!.id), enabled: Boolean(last && !session), refetchInterval: 10_000 });
  const error = useLiveStore((s) => s.error);
  const ended = useLiveStore((s) => s.ended);
  const final = useMutation({
    mutationFn: (id: string) => liveApi.finalAnalysis(id),
    onSuccess: (r) => toast.success(r.replayed ? "이미 요청된 확정 분석이 있습니다." : "확정 분석을 요청했습니다."),
    onError: () => toast.error("확정 분석을 요청하지 못했습니다. 기록이 완료되었는지 확인해 주세요."),
  });

  return (
    <Panel title="실시간 확인(잠정)" description="환자가 기록 중인 운동의 관절 각도·반복을 실시간 잠정 값으로 확인합니다." meta={<Badge tone="neutral">응급 감시 기능 아님</Badge>}>
      <div className="flex flex-col gap-4 p-5" data-testid="therapist-live-monitor">
        {active.isError ? <Alert tone="danger" title="실시간 세션 상태를 불러오지 못했습니다." /> : null}
        {!active.isLoading && !session && !last ? (
          <Alert tone="info" title="진행 중인 실시간 세션이 없습니다.">환자가 실시간 분석(E)과 치료사 실시간 확인(F)에 동의하고 기록을 시작하면 이곳에 표시됩니다.</Alert>
        ) : null}
        {error ? <Alert tone="warning" title={ERROR_TEXT[error] ?? `실시간 연결 오류(${error})`} /> : null}
        {session ? <LiveStatusView showNetwork={false} /> : null}
        {last && (!session || ended) ? (
          <div className="flex flex-col gap-3" data-testid="therapist-live-ended">
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-[13px] text-ink-2">실시간 세션이 종료되었습니다. 기록이 완료되면 확정 분석(STEP 10)을 요청할 수 있습니다.</span>
              <Button size="sm" onClick={() => final.mutate(last.id)} disabled={final.isPending} data-testid="live-final-analysis">
                확정 분석 요청
              </Button>
            </div>
            {summary.data ? <LiveSummaryCard s={summary.data} /> : null}
          </div>
        ) : null}
        <p className="text-[12px] text-ink-3">표시 값은 실시간 잠정 결과입니다. 진단·처방·강도 조절 판단에 사용하지 않으며, 확정 결과는 확정 분석과 치료사 검토로 확인합니다.</p>
      </div>
    </Panel>
  );
}
