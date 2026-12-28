"use client";

import { QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { makeQueryClient } from "@/lib/query-client";

export function AppProvider({ children }: { children: ReactNode }) {
  // 컴포넌트 인스턴스마다 하나의 QueryClient를 유지한다(요청 간 캐시 공유 방지).
  const [queryClient] = useState(makeQueryClient);
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}
