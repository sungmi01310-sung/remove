"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useCallback } from "react";
import type { AuthSessionResponse, UserRole } from "@remove/shared-types";
import { ApiError } from "@/lib/api-client";
import { useAuthStore } from "@/stores/auth-store";
import { useDemoSession } from "@/stores/demo-session-store";
import { toast } from "@/stores/toast-store";
import { authApi } from "./api/auth.api";

export const ROLE_HOME: Record<UserRole, string> = { PATIENT: "/patient", THERAPIST: "/therapist", ADMIN: "/admin" };

/** 로그인 후 이동 경로: 같은 역할 영역의 내부 경로만 허용(오픈 리다이렉트 방지), 아니면 역할 홈 */
export function safeNext(next: string | null | undefined, role: UserRole): string {
  const home = ROLE_HOME[role];
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.includes("\\")) return home;
  return next === home || next.startsWith(`${home}/`) ? next : home;
}

/** 새로고침 후 로그인 상태 복원: 서버 세션(GET /auth/me)을 확인한다. 필요하면 api-client가 Refresh를 1회 시도한다. */
let bootstrapping: Promise<void> | null = null;
export function bootstrapAuth(force = false): Promise<void> {
  const s = useAuthStore.getState();
  if (!force && (s.status === "authenticated" || s.status === "loading")) return bootstrapping ?? Promise.resolve();
  s.setLoading();
  bootstrapping = authApi
    .me()
    .then((me) => useAuthStore.getState().setSession(me))
    .catch((error: unknown) => {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) useAuthStore.getState().setUnauthenticated();
      else useAuthStore.getState().setError();
    })
    .finally(() => {
      bootstrapping = null;
    });
  return bootstrapping;
}

/** 로그인·기관 전환 성공 공통 처리: 시연 세션 종료, 이전 사용자/기관 캐시 제거 */
function useApplySession() {
  const queryClient = useQueryClient();
  const exitDemo = useDemoSession((s) => s.exit);
  return useCallback(
    (session: AuthSessionResponse) => {
      exitDemo();
      queryClient.clear();
      useAuthStore.getState().setSession(session);
    },
    [exitDemo, queryClient],
  );
}

export function useLogin(next?: string | null) {
  const router = useRouter();
  const apply = useApplySession();
  return useMutation({
    mutationFn: authApi.login,
    onSuccess: (session) => {
      apply(session);
      // 이동 경로는 서버가 돌려준 활성 Membership 역할로만 결정한다(화면 선택값 아님)
      router.replace(safeNext(next, session.activeMembership.role));
    },
  });
}

export function useSwitchOrganization() {
  const router = useRouter();
  const apply = useApplySession();
  return useMutation({
    mutationFn: authApi.switchOrganization,
    onSuccess: (session) => {
      apply(session);
      toast.success(`${session.activeMembership.organizationName}(으)로 전환했습니다`);
      router.replace(ROLE_HOME[session.activeMembership.role]);
    },
    onError: () => toast.error("기관을 전환하지 못했습니다", "권한이 없거나 비활성화된 소속입니다."),
  });
}

/** 로그아웃: 서버 세션 폐기가 확인된 뒤에만 상태·캐시를 지우고 이동한다. 실패하면 오류 안내 + 재시도 */
export function useLogout() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: authApi.logout,
    onSuccess: () => {
      queryClient.clear();
      useAuthStore.getState().setUnauthenticated();
      router.replace("/login?loggedOut=1");
    },
    onError: () => {
      toast.error("로그아웃하지 못했습니다", "서버에 연결할 수 없어 세션이 종료되지 않았습니다. 네트워크를 확인한 뒤 다시 시도해주세요.");
    },
  });
  return mutation;
}
