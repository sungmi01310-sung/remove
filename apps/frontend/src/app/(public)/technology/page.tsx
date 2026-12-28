import type { Metadata } from "next";
import { ImageSlot } from "@/components/brand/image-slot";
import { Badge } from "@/components/ui/badge";
import { technologies } from "@/features/home/content";
import { FinalCta } from "@/features/home/final-cta";
import { PageIntro } from "@/features/home/page-intro";

export const metadata: Metadata = { title: "AI 기술" };

const statusLabel = { DESIGNED: "설계 완료", DEMO_READY: "시연 화면 준비", IMPLEMENTED: "구현", INTEGRATION_PENDING: "연동 대기", VERIFIED: "검증 완료" } as const;

export default function TechnologyPage() {
  return (
    <>
      <PageIntro eyebrow="AI TECHNOLOGY" title="다섯 가지 AI 기술과 현재 구현 상태">
        아래 기술은 아직 실제 모델이 연결되지 않았습니다. 화면은 가상 데이터로 동작하며, 각 항목에 연동 예정 단계를 표시합니다. 정확도나 임상 효과 수치는 실험 전이므로 게시하지 않습니다.
      </PageIntro>
      <div className="bg-surface">
        {technologies.map((t, i) => (
          <section key={t.id} id={t.id} aria-labelledby={`${t.id}-title`} className="scroll-mt-24 border-b border-line py-20">
            <div className="container-page grid items-start gap-10 lg:grid-cols-[1fr_1.1fr] lg:gap-16">
              <div className={i % 2 === 1 ? "lg:order-2" : undefined}>
                <ImageSlot asset={t.asset} sizes="(min-width: 1024px) 45vw, 100vw" aspect="aspect-[4/3]" />
              </div>
              <div className="flex flex-col gap-5">
                <p className="text-sm font-semibold text-primary">
                  <span className="tabular">{t.no}</span> · {t.en}
                </p>
                <h2 id={`${t.id}-title`} className="text-section font-bold text-navy">{t.title}</h2>
                <p className="text-[16.5px] leading-relaxed text-ink-2">{t.summary}</p>
                <ul className="flex flex-col gap-2 text-[15.5px] text-ink">
                  {t.details.map((d) => (
                    <li key={d} className="flex gap-2"><span aria-hidden className="text-primary">—</span>{d}</li>
                  ))}
                </ul>
                <dl className="grid gap-3 rounded-lg border border-line bg-canvas p-5 text-sm sm:grid-cols-3">
                  <div><dt className="text-ink-2">현재 상태</dt><dd className="mt-1"><Badge tone="demo">{statusLabel[t.status]}</Badge></dd></div>
                  <div><dt className="text-ink-2">실제 연동</dt><dd className="mt-1 font-semibold text-ink">{t.plannedStep}</dd></div>
                  <div><dt className="text-ink-2">기술 구성(예정)</dt><dd className="mt-1 text-ink">{t.stack}</dd></div>
                </dl>
              </div>
            </div>
          </section>
        ))}
      </div>
      <FinalCta />
    </>
  );
}
