import { create } from "zustand";
import type { AuthMembershipView, AuthSessionResponse, AuthUserView } from "@remove/shared-types";

/**
 * 실제 인증 상태(UI 표시용). 토큰은 HttpOnly Cookie에만 있으며 여기에 저장하지 않는다.
 * persist를 사용하지 않는다 — 새로고침하면 GET /auth/me로 서버 세션을 다시 확인한다.
 * 이 상태는 화면 분기에만 쓰며 권한 판단의 근거가 아니다(서버 Guard·Policy가 판단).
 */
export type AuthStatus = "idle" | "loading" | "authenticated" | "unauthenticated" | "expired" | "error";

interface AuthState {
  status: AuthStatus;
  user: AuthUserView | null;
  activeMembership: AuthMembershipView | null;
  memberships: AuthMembershipView[];
  setLoading: () => void;
  setSession: (s: AuthSessionResponse) => void;
  setUnauthenticated: () => void;
  setExpired: () => void;
  setError: () => void;
  updateUserName: (name: string) => void;
}

const empty = { user: null, activeMembership: null, memberships: [] };

export const useAuthStore = create<AuthState>((set) => ({
  status: "idle",
  ...empty,
  setLoading: () => set({ status: "loading" }),
  setSession: (s) => set({ status: "authenticated", user: s.user, activeMembership: s.activeMembership, memberships: s.memberships }),
  setUnauthenticated: () => set({ status: "unauthenticated", ...empty }),
  setExpired: () => set({ status: "expired", ...empty }),
  setError: () => set({ status: "error" }),
  updateUserName: (name) => set((st) => ({ user: st.user ? { ...st.user, name } : null })),
}));
