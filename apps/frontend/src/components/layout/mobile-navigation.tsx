"use client";

import { Menu, MoreHorizontal } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Drawer } from "@/components/ui/drawer";
import { cn } from "@/lib/cn";
import { useUiStore } from "@/stores/ui-store";
import { isActive, navConfig, roleMeta, type AppRole } from "./nav-config";
import { SidebarNav } from "./sidebar";

/** 전체 메뉴 Drawer (모든 역할 공통, lg 미만) */
export function MobileMenuButton({ role }: { role: AppRole }) {
  const open = useUiStore((s) => s.mobileNavOpen);
  const setOpen = useUiStore((s) => s.setMobileNavOpen);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="전체 메뉴 열기"
        aria-expanded={open}
        className="inline-flex size-11 items-center justify-center rounded-md text-ink hover:bg-canvas lg:hidden"
      >
        <Menu aria-hidden className="size-6" />
      </button>
      <Drawer open={open} onClose={() => setOpen(false)} title={`${roleMeta[role].label} 메뉴`} description="시연 모드 · 가상 데이터">
        <div className={cn(role !== "patient" && "rounded-lg bg-navy p-2")}>
          <SidebarNav role={role} onNavigate={() => setOpen(false)} />
        </div>
      </Drawer>
    </>
  );
}

/** 환자용 하단 내비게이션: 주요 4개 + 더보기 */
export function MobileNavigation() {
  const pathname = usePathname();
  const setOpen = useUiStore((s) => s.setMobileNavOpen);
  const items = navConfig.patient.flatMap((g) => g.items).filter((i) => i.mobile);
  return (
    <nav aria-label="주요 메뉴" className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden">
      <ul className="grid grid-cols-5">
        {items.map((item) => {
          const active = isActive(pathname, item);
          const Icon = item.icon;
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn("flex min-h-16 flex-col items-center justify-center gap-1 text-[12.5px] font-semibold", active ? "text-primary" : "text-ink-2")}
              >
                <Icon aria-hidden className="size-[22px]" strokeWidth={active ? 2.4 : 2} />
                {item.short ?? item.label}
              </Link>
            </li>
          );
        })}
        <li>
          <button type="button" onClick={() => setOpen(true)} className="flex min-h-16 w-full flex-col items-center justify-center gap-1 text-[12.5px] font-semibold text-ink-2">
            <MoreHorizontal aria-hidden className="size-[22px]" />
            더보기
          </button>
        </li>
      </ul>
    </nav>
  );
}
