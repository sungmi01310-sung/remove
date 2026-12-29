import { ArrowRight, ArrowUpRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

/**
 * 공개 페이지 공용 에디토리얼 요소: 종이 톤 배경 · 검정 섹션 · RE:MOVE 블루 대형 타이포 · 번호 목록 · 알약형 버튼.
 */
export const PAPER = "bg-[#f2f2ef] text-[#0b0b0b]";
export const INK = "bg-[#0b0b0b] text-white";

export function PillLink({ href, children, tone = "primary", className }: { href: string; children: ReactNode; tone?: "primary" | "dark" | "light" | "outline"; className?: string }) {
  const tones = {
    primary: "bg-primary text-white hover:bg-primary-hover",
    dark: "bg-[#0b0b0b] text-white hover:bg-[#2a2a2a]",
    light: "bg-white text-[#0b0b0b] hover:bg-[#e6e6e3]",
    outline: "border border-current bg-transparent hover:bg-black/5",
  } as const;
  return (
    <Link href={href} className={cn("inline-flex h-11 items-center gap-1.5 rounded-full px-5 text-[14px] font-bold transition-colors", tones[tone], className)}>
      {children}
      <ArrowUpRight aria-hidden className="size-4" />
    </Link>
  );
}

export function ArrowLink({ href, children, className }: { href: string; children: ReactNode; className?: string }) {
  return (
    <Link href={href} className={cn("group inline-flex items-center gap-3 text-[13px] font-bold uppercase tracking-[0.06em] text-primary", className)}>
      {children}
      <ArrowRight aria-hidden className="size-5 transition-transform group-hover:translate-x-1" />
    </Link>
  );
}

/** 하위 페이지 상단: 좌상단 소개 문구, 하단 RE:MOVE 블루 대형 단어 */
export function EditorialPageHero({ word, eyebrow, title, children }: { word: string; eyebrow: string; title: ReactNode; children?: ReactNode }) {
  return (
    <section className={cn(PAPER, "overflow-hidden pt-[120px]")}>
      <div className="container-page">
        <div className="grid gap-8 md:grid-cols-[1.3fr_1fr]">
          <div>
            <p className="text-[12px] font-bold uppercase tracking-[0.14em] text-primary">{eyebrow}</p>
            <h1 className="mt-4 text-[clamp(1.9rem,3.6vw,3rem)] font-[800] leading-[1.15] tracking-[-0.035em] text-primary">{title}</h1>
          </div>
          {children ? <div className="self-end text-[14.5px] leading-relaxed text-[#4a4a4a] md:pb-2">{children}</div> : null}
        </div>
        <p aria-hidden className="mt-16 select-none whitespace-nowrap text-[clamp(3.6rem,15.5vw,14rem)] font-[900] leading-[0.8] tracking-[-0.06em] text-primary">
          {word}
        </p>
      </div>
    </section>
  );
}

/** 검정 배경 가운데 정렬 선언 + 세로 구분선 */
export function CenterStatement({ title, children, footer }: { title: ReactNode; children?: ReactNode; footer?: ReactNode }) {
  return (
    <section className={cn(INK, "py-24 md:py-32")}>
      <div className="container-page flex flex-col items-center text-center">
        <span aria-hidden className="h-24 w-px bg-white/40" />
        <h2 className="mt-12 max-w-3xl text-[clamp(1.5rem,3vw,2.3rem)] font-[800] leading-[1.25] tracking-[-0.03em]">{title}</h2>
        {children ? <div className="mt-5 max-w-xl text-[14.5px] leading-relaxed text-white/65">{children}</div> : null}
        {footer ? <div className="mt-12 w-full">{footer}</div> : null}
      </div>
    </section>
  );
}

export interface NumberedItem {
  title: ReactNode;
  body: ReactNode;
  aside?: ReactNode;
}

/** (01) 번호 + 제목 + 본문, 항목 사이 가는 구분선 */
export function NumberedSection({ label, items, dark, side }: { label: ReactNode; items: NumberedItem[]; dark?: boolean; side?: ReactNode }) {
  return (
    <section className={cn(dark ? INK : PAPER, "py-20 md:py-28")}>
      <div className="container-page grid gap-10 lg:grid-cols-[200px_minmax(0,1fr)_240px]">
        <h2 className="text-[13px] font-bold uppercase leading-snug tracking-[0.04em]">{label}</h2>
        <ol className="flex flex-col">
          {items.map((it, i) => (
            <li key={i} className={cn("grid gap-3 py-8 first:pt-0 sm:grid-cols-[56px_minmax(0,1fr)]", i < items.length - 1 && (dark ? "border-b border-white/20" : "border-b border-black/15"))}>
              <span className={cn("tabular text-[13px] font-semibold", dark ? "text-white/55" : "text-primary")}>({String(i + 1).padStart(2, "0")})</span>
              <div>
                <h3 className="text-[15.5px] font-bold uppercase tracking-[-0.01em]">{it.title}</h3>
                <div className={cn("mt-3 text-[14px] leading-relaxed", dark ? "text-white/65" : "text-[#4a4a4a]")}>{it.body}</div>
                {it.aside ? <div className="mt-4">{it.aside}</div> : null}
              </div>
            </li>
          ))}
        </ol>
        <div className="hidden lg:block">{side}</div>
      </div>
    </section>
  );
}

/** 좌: 블루 패널(문구) / 우: 내용 */
export function BlueSplit({ panel, children }: { panel: ReactNode; children: ReactNode }) {
  return (
    <section className="grid md:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
      <div className="flex min-h-[320px] items-end bg-primary p-8 text-white md:p-12">
        <div className="text-[clamp(1.4rem,2.4vw,2rem)] font-[800] uppercase leading-[1.15] tracking-[-0.02em]">{panel}</div>
      </div>
      <div className={cn(PAPER, "p-8 md:p-12")}>{children}</div>
    </section>
  );
}
