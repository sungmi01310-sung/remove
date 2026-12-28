import { Suspense, type ReactNode } from "react";
import { publicEnv } from "@/lib/env";
import { cn } from "@/lib/cn";
import { DemoModeBanner } from "./demo-mode-banner";
import { MobileNavigation } from "./mobile-navigation";
import type { AppRole } from "./nav-config";
import { Sidebar } from "./sidebar";
import { Topbar } from "./topbar";

function DemoDisabled() {
  return (
    <main id="main" className="container-page flex flex-1 flex-col items-center justify-center gap-3 py-24 text-center">
      <h1 className="text-section font-bold text-navy">시연 화면이 비활성화되어 있습니다</h1>
      <p className="max-w-lg text-ink-2">이 배포에서는 NEXT_PUBLIC_DEMO_MODE=false로 설정되어 가상 데이터 화면을 제공하지 않습니다. 실제 로그인은 STEP 05에서 연결됩니다.</p>
    </main>
  );
}

const widths: Record<AppRole, string> = {
  patient: "max-w-[1200px]",
  therapist: "max-w-[1600px]",
  admin: "max-w-[1440px]",
};

/** 환자·치료사·관리자 공통 셸. 역할별로 사이드바 테마, 정보 밀도, 모바일 내비게이션이 다르다. */
export function AppShell({ role, children }: { role: AppRole; children: ReactNode }) {
  if (!publicEnv.demoMode) return <DemoDisabled />;
  return (
    <div className={cn("flex min-h-dvh flex-1", role === "patient" ? "bg-canvas" : "bg-[#f3f6fa]")}>
      <Suspense fallback={<div className="hidden w-64 shrink-0 bg-navy lg:block" />}>
        <Sidebar role={role} />
      </Suspense>
      <div className="flex min-w-0 flex-1 flex-col">
        <DemoModeBanner />
        <Suspense fallback={<div className="h-16 border-b border-line bg-surface" />}>
          <Topbar role={role} />
        </Suspense>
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
  );
}

export const PatientLayout = ({ children }: { children: ReactNode }) => <AppShell role="patient">{children}</AppShell>;
export const TherapistLayout = ({ children }: { children: ReactNode }) => <AppShell role="therapist">{children}</AppShell>;
export const AdminLayout = ({ children }: { children: ReactNode }) => <AppShell role="admin">{children}</AppShell>;
