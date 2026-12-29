"use client";

import { Bell } from "lucide-react";
import Link from "next/link";
import { Logo } from "@/components/brand/logo";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { DemoBadge } from "@/components/ui/demo-notice";
import { useAuthStore } from "@/stores/auth-store";
import { MobileMenuButton } from "./mobile-navigation";
import { roleMeta, type AppRole } from "./nav-config";
import { useShellMode } from "./shell-mode";
import { TopbarSearch } from "./topbar-search";
import { UserMenu } from "./user-menu";

const ROLE_LABEL = { PATIENT: "환자", THERAPIST: "치료사", ADMIN: "관리자" } as const;

export function Topbar({ role }: { role: AppRole }) {
  const mode = useShellMode();
  const user = useAuthStore((s) => s.user);
  const membership = useAuthStore((s) => s.activeMembership);
  const meta = roleMeta[role];
  const name = mode === "auth" ? (user?.name ?? "") : meta.userName;
  const sub = mode === "auth" ? `${membership ? ROLE_LABEL[membership.role] : ""} · ${membership?.organizationName ?? ""}` : meta.userSub;

  return (
    <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-line bg-surface/95 px-3 backdrop-blur md:px-6">
      <MobileMenuButton role={role} />
      <Link href={meta.home} className="lg:hidden" aria-label={`${meta.label} 홈`}>
        <Logo size="sm" />
      </Link>
      {role === "therapist" ? <TopbarSearch /> : <div className="hidden flex-1 lg:block" />}
      <div className="ml-auto flex items-center gap-1.5 md:gap-3">
        {mode === "demo" ? <DemoBadge className="hidden sm:inline-flex" label="시연 모드" /> : <Badge tone="info" className="hidden sm:inline-flex">실제 계정</Badge>}
        {role !== "admin" && mode === "demo" ? (
          <Link
            href={role === "patient" ? "/patient/notifications" : "/therapist/notes"}
            aria-label={role === "patient" ? "알림 (읽지 않음 2건)" : "검토 대기 기록 (2건)"}
            className="relative inline-flex size-11 items-center justify-center rounded-md text-ink-2 hover:bg-canvas"
          >
            <Bell aria-hidden className="size-5" />
            <span aria-hidden className="absolute right-2 top-2 inline-flex min-w-4 items-center justify-center rounded-sm bg-danger px-1 text-[10px] font-bold leading-4 text-white">
              2
            </span>
          </Link>
        ) : null}
        <div className="hidden items-center gap-2.5 md:flex">
          <Avatar name={name || "?"} size="sm" />
          <div className="leading-tight">
            <p className="text-sm font-semibold text-ink" data-testid="topbar-user-name">{name}</p>
            <p className="text-[12px] text-ink-2">{sub}</p>
          </div>
        </div>
        <UserMenu role={role} />
      </div>
    </header>
  );
}
