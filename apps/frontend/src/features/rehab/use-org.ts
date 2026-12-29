"use client";

import { useAuthStore } from "@/stores/auth-store";

/** 현재 기관 컨텍스트(서버 검증 세션에서 받은 값). Query Key에 포함해 기관 간 캐시 혼입을 막는다. */
export function useOrg() {
  const m = useAuthStore((s) => s.activeMembership);
  return { orgId: m?.organizationId ?? "none", membership: m };
}

/** 멱등성 키(네트워크 재전송 시 서버가 같은 요청으로 처리). 보안 토큰이 아니며 Web Crypto로 생성한다. */
export function newRequestId(): string {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  const b = globalThis.crypto.getRandomValues(new Uint8Array(16));
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}
