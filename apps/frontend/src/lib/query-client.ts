import { QueryClient } from "@tanstack/react-query";
import { ApiError } from "./api-client";

export function makeQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        refetchOnWindowFocus: false,
        // 4xx·설정 오류는 재시도하지 않고, 네트워크/5xx만 1회 재시도한다(무한 재시도 금지).
        retry: (failureCount, error) => {
          if (error instanceof ApiError && error.status !== null && error.status < 500) return false;
          if (error instanceof ApiError && error.code === "CONFIG_ERROR") return false;
          return failureCount < 1;
        },
      },
    },
  });
}
