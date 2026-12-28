import type { ReactNode } from "react";

/** 공개 하위 페이지 상단 (헤더 높이만큼 여백 포함) */
export function PageIntro({ eyebrow, title, children }: { eyebrow: string; title: ReactNode; children?: ReactNode }) {
  return (
    <section className="border-b border-line bg-canvas pb-16 pt-[136px]">
      <div className="container-page">
        <p className="text-[13px] font-bold tracking-[0.16em] text-primary">{eyebrow}</p>
        <h1 className="mt-4 max-w-3xl text-[clamp(2rem,1.5rem+2vw,3.25rem)] font-[800] leading-[1.2] tracking-[-0.02em] text-navy">{title}</h1>
        {children ? <div className="mt-5 max-w-2xl text-[17px] leading-relaxed text-ink-2">{children}</div> : null}
      </div>
    </section>
  );
}
