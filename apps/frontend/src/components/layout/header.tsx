"use client";

import { ArrowUpRight, Menu } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Logo } from "@/components/brand/logo";
import { ButtonLink } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import { cn } from "@/lib/cn";

const menu = [
  { href: "/about", label: "서비스 소개" },
  { href: "/technology", label: "AI 기술" },
  { href: "/solutions", label: "솔루션" },
  { href: "/contact", label: "이용 안내" },
];

/**
 * 공개 페이지 헤더. 가운데 캡슐형 메뉴 + 알약형 버튼. 상단에서는 투명, 스크롤하면 반투명 종이 톤 배경으로 전환한다.
 */
export function Header() {
  const pathname = usePathname();
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <header className={cn("fixed inset-x-0 top-0 z-50 transition-[background-color,backdrop-filter] duration-200", scrolled ? "bg-[#f2f2ef]/75 backdrop-blur-md" : "bg-transparent")}>
      <div className="container-page flex h-[72px] items-center gap-4">
        <Logo href="/" tone="dark" size="md" />
        {/* 가운데 캡슐형 메뉴 */}
        <nav aria-label="주요 메뉴" className="absolute left-1/2 hidden -translate-x-1/2 md:block">
          <ul className="flex items-center gap-0.5 rounded-full border border-black/10 bg-white/85 p-1 shadow-[0_8px_24px_-16px_rgba(0,0,0,0.35)] backdrop-blur">
            {menu.map((m) => {
              const active = pathname === m.href;
              return (
                <li key={m.href}>
                  <Link
                    href={m.href}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "inline-flex h-9 items-center rounded-full px-4 text-[14px] font-semibold transition-colors",
                      active ? "bg-[#0b0b0b] text-white" : "text-[#3a3a3a] hover:bg-black/5 hover:text-[#0b0b0b]",
                    )}
                  >
                    {m.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        <div className="ml-auto hidden items-center gap-1.5 md:flex">
          <Link href="/login" className="inline-flex h-10 items-center rounded-full px-4 text-[14px] font-semibold text-[#3a3a3a] hover:bg-black/5 hover:text-[#0b0b0b]">
            로그인
          </Link>
          <Link href="/login#demo" className="inline-flex h-10 items-center gap-1 rounded-full bg-primary px-4 text-[14px] font-bold text-white transition-colors hover:bg-primary-hover">
            체험하기
            <ArrowUpRight aria-hidden className="size-4" />
          </Link>
        </div>
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="메뉴 열기"
          aria-expanded={open}
          className="ml-auto inline-flex size-11 items-center justify-center rounded-full border border-black/10 bg-white/85 text-[#0b0b0b] md:hidden"
        >
          <Menu aria-hidden className="size-5" />
        </button>
      </div>
      <Drawer open={open} onClose={() => setOpen(false)} title="RE:MOVE 메뉴">
        <nav aria-label="모바일 메뉴">
          <ul className="flex flex-col">
            {menu.map((m) => (
              <li key={m.href}>
                <Link href={m.href} onClick={() => setOpen(false)} className="flex min-h-12 items-center justify-between border-b border-black/10 text-[17px] font-semibold text-[#0b0b0b]">
                  {m.label}
                </Link>
              </li>
            ))}
          </ul>
          <div className="mt-6 flex flex-col gap-2">
            <ButtonLink href="/login#demo" size="lg" className="rounded-full" onClick={() => setOpen(false)}>
              체험하기
            </ButtonLink>
            <ButtonLink href="/login" variant="secondary" size="lg" className="rounded-full" onClick={() => setOpen(false)}>
              로그인
            </ButtonLink>
          </div>
        </nav>
      </Drawer>
    </header>
  );
}
