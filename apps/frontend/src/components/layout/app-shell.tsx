import type { ReactNode } from "react";
import { publicEnv } from "@/lib/env";
import type { AppRole } from "./nav-config";
import { ShellFrame } from "./shell-frame";

/**
 * 환자·치료사·관리자 공통 셸.
 * - 시연 모드(데모 진입): STEP 04 가상 데이터 화면 — 인증 API 미사용
 * - 실제 인증 모드: AuthGate(GET /auth/me)로 세션·역할 확인 후 화면 표시
 * NEXT_PUBLIC_DEMO_MODE=false면 시연 모드 진입이 불가능하고 실제 인증만 허용된다.
 */
export function AppShell({ role, children }: { role: AppRole; children: ReactNode }) {
  return (
    <ShellFrame role={role} demoEnabled={publicEnv.demoMode}>
      {children}
    </ShellFrame>
  );
}

export const PatientLayout = ({ children }: { children: ReactNode }) => <AppShell role="patient">{children}</AppShell>;
export const TherapistLayout = ({ children }: { children: ReactNode }) => <AppShell role="therapist">{children}</AppShell>;
export const AdminLayout = ({ children }: { children: ReactNode }) => <AppShell role="admin">{children}</AppShell>;
