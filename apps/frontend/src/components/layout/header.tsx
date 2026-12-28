"use client";

import { Menu } from "lucide-react";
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
 * 공개 페이지 헤더. 홈 상단(Hero 위)에서는 투명·흰 글자, 스크롤하거나 다른 페이지에서는 흰 배경으로 전환한다.
 */
export function Header() {
  const pathname = usePathname();
  const overHero = pathname === "/";
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const solid = !overHero || scrolled;

  return (
    <header className={cn("fixed inset-x-0 top-0 z-50 transition-[background-color,box-shadow] duration-200", solid ? "bg-white/95 shadow-[0_1px_0_#E2E8F0] backdrop-blur" : "bg-transparent")}>
      <div className="container-page flex h-[72px] items-center gap-6">
        <Logo href="/" tone={solid ? "dark" : "light"} size="md" />
        <nav aria-label="주요 메뉴" className="mx-auto hidden md:block">
          <ul className="flex items-center gap-1">
            {menu.map((m) => {
              const active = pathname === m.href;
              return (
                <li key={m.href}>
                  <Link
                    href={m.href}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "inline-flex h-10 items-center rounded-md px-4 text-[15px] font-semibold transition-colors",
                      solid ? (active ? "text-primary" : "text-ink hover:text-primary") : active ? "text-white underline underline-offset-8" : "text-white/85 hover:text-white",
                    )}
                  >
                    {m.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        <div className="ml-auto hidden items-center gap-2 md:flex">
          <Link href="/login" className={cn("inline-flex h-10 items-center rounded-md px-3 text-[15px] font-semibold", solid ? "text-ink hover:text-primary" : "text-white/90 hover:text-white")}>
            로그인
          </Link>
          <ButtonLink href="/login#demo" variant={solid ? "primary" : "inverse"} size="sm" className="h-10 px-4">
            체험하기
          </ButtonLink>
        </div>
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="메뉴 열기"
          aria-expanded={open}
          className={cn("ml-auto inline-flex size-11 items-center justify-center rounded-md md:hidden", solid ? "text-ink" : "text-white")}
        >
          <Menu aria-hidden className="size-6" />
        </button>
      </div>
      <Drawer open={open} onClose={() => setOpen(false)} title="RE:MOVE 메뉴">
        <nav aria-label="모바일 메뉴">
          <ul className="flex flex-col">
            {menu.map((m) => (
              <li key={m.href}>
                <Link href={m.href} onClick={() => setOpen(false)} className="flex min-h-12 items-center border-b border-line text-[17px] font-semibold text-ink">
                  {m.label}
                </Link>
              </li>
            ))}
          </ul>
          <div className="mt-6 flex flex-col gap-2">
            <ButtonLink href="/login#demo" size="lg" onClick={() => setOpen(false)}>
              체험하기
            </ButtonLink>
            <ButtonLink href="/login" variant="secondary" size="lg" onClick={() => setOpen(false)}>
              로그인
            </ButtonLink>
          </div>
        </nav>
      </Drawer>
    </header>
  );
}
