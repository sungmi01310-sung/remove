import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

export type DemoRole = "PATIENT" | "THERAPIST" | "ADMIN";

/**
 * 시연 모드 세션 상태.
 * ⚠ 인증이 아니다. 어떤 서버 권한도 부여하지 않으며 화면 표시(사용자 메뉴의 역할 라벨 등)에만 쓴다.
 * 실제 인증·권한은 STEP 05(JWT, RBAC)에서 서버가 판단한다.
 */
interface DemoSessionState {
  role: DemoRole | null;
  enteredAt: string | null;
  enter: (role: DemoRole) => void;
  exit: () => void;
}

export const useDemoSession = create<DemoSessionState>()(
  persist(
    (set) => ({
      role: null,
      enteredAt: null,
      enter: (role) => set({ role, enteredAt: new Date().toISOString() }),
      exit: () => set({ role: null, enteredAt: null }),
    }),
    { name: "remove-demo-session", storage: createJSONStorage(() => sessionStorage) },
  ),
);
