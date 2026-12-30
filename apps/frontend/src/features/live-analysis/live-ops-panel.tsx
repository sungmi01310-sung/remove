"use client";

import { useQuery } from "@tanstack/react-query";
import { Alert } from "@/components/ui/alert";
import { Panel } from "@/components/ui/panel";
import { useOrg } from "@/features/rehab/use-org";
import { liveApi, liveKeys } from "./api";

/** ADMIN 운영 지표(현재 응답한 인스턴스 기준) — 연결·세션 수와 저장소 종류만. 환자·좌표·임상 값 없음 */
export function LiveOpsPanel() {
  const { orgId } = useOrg();
  const q = useQuery({ queryKey: liveKeys.ops(orgId), queryFn: liveApi.ops, refetchInterval: 10_000 });
  return (
    <Panel title="실시간 분석 운영 상태" description="응답한 서버 인스턴스 1대의 값입니다. 임상 데이터는 포함하지 않습니다.">
      <div className="p-5" data-testid="live-ops">
        {q.isError ? <Alert tone="danger" title="운영 지표를 불러오지 못했습니다." /> : null}
        {q.data ? (
          <dl className="grid grid-cols-2 gap-3 md:grid-cols-5 text-[13px]">
            <div><dt className="text-ink-3">저장소</dt><dd className="font-semibold">{q.data.store}</dd></div>
            <div><dt className="text-ink-3">Socket 연결</dt><dd className="font-semibold tabular-nums">{q.data.connections}</dd></div>
            <div><dt className="text-ink-3">처리 중 세션(Writer)</dt><dd className="font-semibold tabular-nums">{q.data.writerSessions}</dd></div>
            <div><dt className="text-ink-3">모니터 구독</dt><dd className="font-semibold tabular-nums">{q.data.monitorSubscriptions}</dd></div>
            <div><dt className="text-ink-3">프레임 드롭 발생 세션</dt><dd className="font-semibold tabular-nums">{q.data.queuePressureSessions}</dd></div>
          </dl>
        ) : null}
      </div>
    </Panel>
  );
}
