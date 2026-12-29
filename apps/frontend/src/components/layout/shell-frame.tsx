"use client";

import { Suspense, type ReactNode } from "react";
import type { UserRole } from "@remove/shared-types";
import { AuthGate, AuthStatusScreen } from "@/features/auth/auth-gate";
import { cn } from "@/lib/cn";
import { useDemoSession } from "@/stores/demo-session-store";
import { AuthModeBanner } from "./auth-mode-banner";
import { DemoModeBanner } from "./demo-mode-banner";
import { MobileNavigation } from "./mobile-navigation";
import type { AppRole } from "./nav-config";
import { ShellModeProvider, useDemoHydrated, type ShellMode } from "./shell-mode";
import { Sidebar } from "./sidebar";
import { Topbar } from "./topbar";

const widths: Record<AppRole, string> = { patient: "max-w-[1200px]", therapist: "max-w-[1600px]", admin: "max-w-[1440px]" };
const ROLE_OF: Record<AppRole, UserRole> = { patient: "PATIENT", therapist: "THERAPIST", admin: "ADMIN" };

function ShellLayout({ role, mode, children }: { role: AppRole; mode: ShellMode; children: ReactNode }) {
  return (
    <ShellModeProvider value={mode}>
      <div className={cn("flex min-h-dvh flex-1", role === "patient" ? "bg-canvas" : "bg-[#f3f6fa]")} data-shell-mode={mode}>
        <Suspense fallback={<div className="hidden w-64 shrink-0 bg-navy lg:block" />}>
          <Sidebar role={role} />
        </Suspense>
        <div className="flex min-w-0 flex-1 flex-col">
          {mode === "demo" ? <DemoModeBanner /> : <AuthModeBanner />}
          <Topbar role={role} />
          <main id="main" className={cn("mx-auto w-full flex-1 px-4 py-6 md:px-6 lg:px-8 lg:py-8", widths[role], role === "patient" && "pb-28 lg:pb-10")}>
            {children}
          </main>
        </div>
        {role === "patient" ? (
          <Suspense fallback={null}>
            <MobileNavigation />
          </Suspense>
        ) : null}
      </div>
    </ShellModeProvider>
  );
}

/** 시연 세션 복원 → 모드 결정. 판단 전에는 보호 화면을 렌더링하지 않는다. */
export function ShellFrame({ role, demoEnabled, children }: { role: AppRole; demoEnabled: boolean; children: ReactNode }) {
  const hydrated = useDemoHydrated();
  const demoRole = useDemoSession((s) => s.role);
  if (!hydrated) return <AuthStatusScreen screen="loading" />;
  if (demoEnabled && demoRole) {
    return (
      <ShellLayout role={role} mode="demo">
        {children}
      </ShellLayout>
    );
  }
  return (
    <AuthGate role={ROLE_OF[role]}>
      <ShellLayout role={role} mode="auth">
        {children}
      </ShellLayout>
    </AuthGate>
  );
}
