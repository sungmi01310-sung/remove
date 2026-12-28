import { Bell } from "lucide-react";
import Link from "next/link";
import { Logo } from "@/components/brand/logo";
import { Avatar } from "@/components/ui/avatar";
import { DemoBadge } from "@/components/ui/demo-notice";
import { cn } from "@/lib/cn";
import { MobileMenuButton } from "./mobile-navigation";
import { roleMeta, type AppRole } from "./nav-config";
import { TopbarSearch } from "./topbar-search";
import { UserMenu } from "./user-menu";

export function Topbar({ role }: { role: AppRole }) {
  const meta = roleMeta[role];
  return (
    <header className={cn("sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-line bg-surface/95 px-3 backdrop-blur md:px-6")}>
      <MobileMenuButton role={role} />
      <Link href={meta.home} className="lg:hidden" aria-label={`${meta.label} 홈`}>
        <Logo size="sm" />
      </Link>
      {role === "therapist" ? <TopbarSearch /> : <div className="hidden flex-1 lg:block" />}
      <div className="ml-auto flex items-center gap-1.5 md:gap-3">
        <DemoBadge className="hidden sm:inline-flex" label="시연 모드" />
        {role !== "admin" ? (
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
          <Avatar name={meta.userName} size="sm" />
          <div className="leading-tight">
            <p className="text-sm font-semibold text-ink">{meta.userName}</p>
            <p className="text-[12px] text-ink-2">{meta.userSub}</p>
          </div>
        </div>
        <UserMenu role={role} />
      </div>
    </header>
  );
}
