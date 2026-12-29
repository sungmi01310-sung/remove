"use client";

import { createContext, useContext, useSyncExternalStore } from "react";
import { useDemoSession } from "@/stores/demo-session-store";

/**
 * 셸 모드
 * - demo: STEP 04 시연 모드(데모 진입으로 선택). 가상 데이터만 표시, 인증 API를 호출하지 않는다.
 * - auth: 실제 로그인 세션(AuthGate 통과). 계정·세션·기관 관리 화면은 실제 API를 사용한다.
 */
export type ShellMode = "demo" | "auth";

const ShellModeContext = createContext<ShellMode>("demo");
export const ShellModeProvider = ShellModeContext.Provider;
export const useShellMode = () => useContext(ShellModeContext);

/** sessionStorage의 시연 세션 복원 완료 여부(복원 전에는 어떤 모드도 렌더링하지 않는다) */
export function useDemoHydrated(): boolean {
  return useSyncExternalStore(
    (cb) => useDemoSession.persist.onFinishHydration(cb),
    () => useDemoSession.persist.hasHydrated(),
    () => false,
  );
}

/** 모드에 따라 시연 화면 또는 실제 화면을 렌더링 */
export function ModeSwitch({ demo, auth }: { demo: React.ReactNode; auth: React.ReactNode }) {
  return <>{useShellMode() === "demo" ? demo : auth}</>;
}
