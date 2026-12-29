import type { Metadata } from "next";
import { ImageSlot } from "@/components/brand/image-slot";
import { technologies } from "@/features/home/content";
import { ArrowLink, BlueSplit, CenterStatement, EditorialPageHero, PAPER } from "@/features/public/editorial-ui";
import { cn } from "@/lib/cn";

export const metadata: Metadata = { title: "AI 기술" };

const statusLabel = { DESIGNED: "설계 완료", DEMO_READY: "시연 화면 준비", IMPLEMENTED: "구현", INTEGRATION_PENDING: "연동 대기", VERIFIED: "검증 완료" } as const;

export default function TechnologyPage() {
  return (
    <>
      <EditorialPageHero word="AI TECH" eyebrow="AI Technology" title={<>다섯 가지 AI 기술과<br />현재 구현 상태</>}>
        분석 엔진은 아직 실제 모델이 연결되지 않았습니다. 비동기 AI 파이프라인(작업 접수·재시도·취소·결과 저장)은 구현되어 있으며, 각 엔진은 표시된 단계에서 연결됩니다. 정확도·임상 효과 수치는 실험 전이므로 게시하지 않습니다.
      </EditorialPageHero>

      <CenterStatement title={<>하나의 기록,<br />다섯 갈래의 분석.</>}>
        분석 요청은 즉시 접수되고 Worker가 AI 서버에서 비동기로 처리합니다. 구현되지 않은 엔진은 사용 가능하다고 표시하지 않습니다.
      </CenterStatement>

      <section className={cn(PAPER, "py-20 md:py-28")}>
        <div className="container-page">
          <ol className="flex flex-col">
            {technologies.map((t, i) => (
              <li key={t.id} id={t.id} className={cn("grid scroll-mt-24 gap-8 py-12 first:pt-0 lg:grid-cols-[200px_minmax(0,1fr)_240px]", i < technologies.length - 1 && "border-b border-black/15")}>
                <div>
                  <p className="tabular text-[13px] font-semibold text-primary">({t.no})</p>
                  <p className="mt-2 text-[13px] font-bold uppercase tracking-[0.04em]">{t.en}</p>
                </div>
                <div>
                  <h2 className="text-[clamp(1.25rem,2vw,1.6rem)] font-[800] tracking-[-0.03em]">{t.title}</h2>
                  <p className="mt-3 text-[14.5px] leading-relaxed text-[#4a4a4a]">{t.summary}</p>
                  <ul className="mt-4 flex flex-col gap-1.5 text-[14px]">
                    {t.details.map((d) => (
                      <li key={d} className="flex gap-2">
                        <span aria-hidden className="text-primary">—</span>
                        {d}
                      </li>
                    ))}
                  </ul>
                  <dl className="mt-6 grid gap-4 border-t border-black/10 pt-4 text-[13px] sm:grid-cols-3">
                    <div>
                      <dt className="text-[#8a8a8a]">현재 상태</dt>
                      <dd className="mt-1 font-semibold">{statusLabel[t.status]}</dd>
                    </div>
                    <div>
                      <dt className="text-[#8a8a8a]">실제 연동</dt>
                      <dd className="mt-1 font-semibold">{t.plannedStep}</dd>
                    </div>
                    <div>
                      <dt className="text-[#8a8a8a]">기술 구성(예정)</dt>
                      <dd className="mt-1">{t.stack}</dd>
                    </div>
                  </dl>
                </div>
                <ImageSlot asset={t.asset} sizes="240px" aspect="aspect-square" className="rounded-none" />
              </li>
            ))}
          </ol>
        </div>
      </section>

      <BlueSplit panel={<>Async pipeline.<br />Retry, cancel,<br />trace.</>}>
        <p className="tabular text-[13px] font-semibold text-primary">(구현됨)</p>
        <h2 className="mt-3 text-[clamp(1.4rem,2.4vw,1.9rem)] font-[800] leading-[1.25] tracking-[-0.03em] text-primary">AI 엔진을 받아들일 준비가 된 파이프라인</h2>
        <p className="mt-5 max-w-lg text-[14px] leading-relaxed text-[#4a4a4a]">
          API는 작업을 즉시 접수(202)하고 같은 트랜잭션의 Outbox로 Queue 발행을 보장합니다. Worker는 내부 서비스 인증으로 AI 서버를 호출하고, 일시 오류는 지수 백오프로 재시도하며, 실행 중 취소와 늦게 도착한 결과 폐기(fencing)를 처리합니다.
        </p>
        <ArrowLink href="/login#demo" className="mt-8">
          Go to demo
        </ArrowLink>
      </BlueSplit>
    </>
  );
}
