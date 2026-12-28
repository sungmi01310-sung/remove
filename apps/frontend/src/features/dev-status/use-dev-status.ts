"use client";

import { useQueries } from "@tanstack/react-query";
import type { AiConnectionResponse, LivenessResponse, ReadinessResponse } from "@remove/shared-types";
import { backendApi } from "@/lib/backend-api";
import type { ApiClient } from "@/lib/api-client";

export const devStatusKeys = {
  live: ["health", "live"] as const,
  ready: ["health", "ready"] as const,
  ai: ["health", "ai"] as const,
};

export function useDevStatus(client: ApiClient = backendApi) {
  const [live, ready, ai] = useQueries({
    queries: [
      {
        queryKey: devStatusKeys.live,
        queryFn: async () => (await client.get<LivenessResponse>("/health/live", { timeoutMs: 4_000 })).data,
      },
      {
        queryKey: devStatusKeys.ready,
        // 필수 의존성 실패 시 503 + 상세 checks 본문이 오므로 정상 데이터로 받는다.
        queryFn: async () =>
          (await client.get<ReadinessResponse>("/health/ready", { timeoutMs: 6_000, acceptStatuses: [503] })).data,
      },
      {
        queryKey: devStatusKeys.ai,
        queryFn: async () =>
          (await client.get<AiConnectionResponse>("/health/ai", { timeoutMs: 6_000, acceptStatuses: [503] })).data,
      },
    ],
  });

  const lastCheckedAt = Math.max(live.dataUpdatedAt, live.errorUpdatedAt, ready.dataUpdatedAt, ready.errorUpdatedAt, ai.dataUpdatedAt, ai.errorUpdatedAt);
  const isFetching = live.isFetching || ready.isFetching || ai.isFetching;

  const refetchAll = () => Promise.all([live.refetch(), ready.refetch(), ai.refetch()]);

  return { live, ready, ai, lastCheckedAt, isFetching, refetchAll };
}
