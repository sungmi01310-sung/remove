import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { ImageSlot } from "@/components/brand/image-slot";
import { cn } from "@/lib/cn";
import { technologies } from "./content";

/** 5개 기술을 같은 카드 반복 대신: 첫 항목은 넓은 단독 배치, 이후는 좌우 교차 배치 */
export function TechnologySection() {
  const [first, ...rest] = technologies;
  return (
    <section aria-labelledby="tech-title" className="bg-canvas py-24 lg:py-32">
      <div className="container-page">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <div>
            <p className="text-[13px] font-bold tracking-[0.16em] text-primary">AI TECHNOLOGY</p>
            <h2 id="tech-title" className="mt-4 text-section font-[800] tracking-[-0.02em] text-navy">움직임을 수치로, 대화를 기록으로</h2>
          </div>
          <p className="max-w-md text-[15.5px] leading-relaxed text-ink-2">각 기술의 실제 연동 단계는 기술 페이지에 공개합니다. 현재 화면은 시연 데이터로 동작합니다.</p>
        </div>

        {first ? (
          <article className="mt-14 grid gap-8 overflow-hidden rounded-lg bg-navy text-white lg:grid-cols-[1.2fr_1fr]">
            <ImageSlot asset={first.asset} tone="dark" sizes="(min-width: 1024px) 55vw, 100vw" aspect="aspect-[16/10] lg:aspect-auto lg:h-full" className="rounded-none" />
            <div className="flex flex-col justify-center gap-5 p-8 lg:p-12">
              <p className="text-sm font-semibold text-[#9cc0ff]">
                <span className="tabular">{first.no}</span> · {first.en}
              </p>
              <h3 className="text-[clamp(1.5rem,1.2rem+1vw,2rem)] font-bold">{first.title}</h3>
              <p className="text-[16px] leading-relaxed text-[#c9d6e8]">{first.summary}</p>
              <ul className="flex flex-col gap-2 text-[15px] text-[#dbe5f2]">
                {first.details.map((d) => (
                  <li key={d} className="flex gap-2"><span aria-hidden className="text-[#7fb0ff]">—</span>{d}</li>
                ))}
              </ul>
              <Link href={first.href} className="inline-flex min-h-11 items-center gap-2 self-start text-[15px] font-semibold text-white underline-offset-4 hover:underline">
                자세히 보기 <ArrowRight aria-hidden className="size-4" />
              </Link>
            </div>
          </article>
        ) : null}

        <div className="mt-20 flex flex-col gap-20 lg:gap-24">
          {rest.map((t, i) => (
            <article key={t.id} className="grid items-center gap-8 lg:grid-cols-2 lg:gap-16">
              <div className={cn(i % 2 === 1 && "lg:order-2")}>
                <ImageSlot asset={t.asset} sizes="(min-width: 1024px) 45vw, 100vw" aspect={i % 2 === 0 ? "aspect-[4/3]" : "aspect-[16/11]"} />
              </div>
              <div className="flex flex-col gap-4">
                <p className="flex items-baseline gap-3">
                  <span className="tabular text-[44px] font-[800] leading-none text-primary-200">{t.no}</span>
                  <span className="text-sm font-semibold text-primary">{t.en}</span>
                </p>
                <h3 className="text-[clamp(1.375rem,1.15rem+0.8vw,1.75rem)] font-bold text-navy">{t.title}</h3>
                <p className="text-[16px] leading-relaxed text-ink-2">{t.summary}</p>
                <ul className="flex flex-col gap-1.5 border-l-2 border-primary-100 pl-4 text-[15px] text-ink">
                  {t.details.map((d) => (
                    <li key={d}>{d}</li>
                  ))}
                </ul>
                <Link href={t.href} className="inline-flex min-h-11 items-center gap-2 self-start text-[15px] font-semibold text-primary hover:underline">
                  {t.title} 자세히 <ArrowRight aria-hidden className="size-4" />
                </Link>
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
