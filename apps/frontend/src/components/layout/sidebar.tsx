"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { LogoMark, Logo } from "@/components/brand/logo";
import { cn } from "@/lib/cn";
import { isActive, navConfig, roleMeta, type AppRole } from "./nav-config";

const themes: Record<AppRole, { root: string; group: string; item: string; active: string; idle: string }> = {
  patient: {
    root: "bg-surface border-r border-line",
    group: "text-ink-3",
    item: "text-[16px] min-h-12",
    active: "bg-primary-50 text-primary font-bold",
    idle: "text-ink hover:bg-canvas",
  },
  therapist: {
    root: "bg-navy text-white",
    group: "text-navy-300",
    item: "text-[14.5px] min-h-10",
    active: "bg-white/12 text-white font-semibold shadow-[inset_3px_0_0_#7FB0FF]",
    idle: "text-[#d5dfec] hover:bg-white/6 hover:text-white",
  },
  admin: {
    root: "bg-[#0E1B2C] text-white",
    group: "text-navy-300 font-mono",
    item: "text-[14px] min-h-10",
    active: "bg-white/10 text-white font-semibold",
    idle: "text-[#c9d4e2] hover:bg-white/6 hover:text-white",
  },
};

export function SidebarNav({ role, onNavigate }: { role: AppRole; onNavigate?: () => void }) {
  const pathname = usePathname();
  const t = themes[role];
  return (
    <nav aria-label={`${roleMeta[role].label} 메뉴`} className="flex flex-col gap-5">
      {navConfig[role].map((group, gi) => (
        <div key={gi} className="flex flex-col gap-1">
          {group.label ? <p className={cn("px-3 pb-1 text-[12px] font-semibold uppercase tracking-wide", t.group)}>{group.label}</p> : null}
          <ul className="flex flex-col gap-0.5">
            {group.items.map((item) => {
              const active = isActive(pathname, item);
              const Icon = item.icon;
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    onClick={onNavigate}
                    aria-current={active ? "page" : undefined}
                    className={cn("flex items-center gap-3 rounded-md px-3 transition-colors", t.item, active ? t.active : t.idle)}
                  >
                    <Icon aria-hidden className="size-[18px] shrink-0" />
                    {item.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

export function Sidebar({ role }: { role: AppRole }) {
  const t = themes[role];
  return (
    <aside className={cn("sticky top-0 hidden h-dvh w-64 shrink-0 flex-col overflow-y-auto lg:flex", t.root)}>
      <div className="flex h-16 items-center gap-2.5 px-5">
        <Link href="/" aria-label="RE:MOVE 서비스 홈" className="flex items-center gap-2.5 rounded-sm">
          <LogoMark size={28} tone={role === "patient" ? "dark" : "light"} />
          <Logo size="sm" tone={role === "patient" ? "dark" : "light"} />
        </Link>
      </div>
      <div className="flex-1 px-3 pb-6 pt-2">
        <SidebarNav role={role} />
      </div>
      <p className={cn("px-5 pb-5 text-[12px] leading-relaxed", role === "patient" ? "text-ink-3" : "text-navy-300")}>
        포트폴리오 시연 프로젝트
        <br />
        가상 데이터만 표시됩니다.
      </p>
    </aside>
  );
}
