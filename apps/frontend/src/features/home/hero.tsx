import { ButtonLink } from "@/components/ui/button";
import { ImageSlot } from "@/components/brand/image-slot";

export function Hero() {
  return (
    <section aria-labelledby="hero-title" className="relative isolate overflow-hidden bg-navy text-white">
      <div className="container-page grid min-h-[min(100svh,860px)] items-center gap-10 pb-16 pt-[120px] lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] lg:gap-14 lg:pb-20">
        <div className="relative z-10 flex flex-col gap-7">
          <p className="text-[13px] font-semibold tracking-[0.18em] text-[#9cc0ff]">AI-POWERED MOTION ANALYSIS & REHABILITATION</p>
          <h1 id="hero-title" className="text-hero font-[800] tracking-[-0.03em]">
            다시 움직이는 일상,
            <br />
            AI로 연결하다.
          </h1>
          <p className="max-w-xl text-sub leading-relaxed text-[#c9d6e8]">
            신체 움직임 분석부터 재활 운동 기록,
            <br className="hidden sm:block" /> 치료사와 환자를 연결하는 디지털 재활 관리 플랫폼.
          </p>
          <div className="flex flex-wrap gap-3">
            <ButtonLink href="/login#demo" size="lg" variant="inverse">
              서비스 체험하기
            </ButtonLink>
            <ButtonLink href="/technology" size="lg" variant="secondary" className="border-white/35 bg-transparent text-white hover:border-white hover:text-white">
              AI 기술 알아보기
            </ButtonLink>
          </div>
          <p className="text-[13px] text-[#9fb0c6]">Move Better, Live Better. · 포트폴리오 시연 프로젝트</p>
        </div>

        <div className="relative">
          <ImageSlot asset="heroRehab" tone="dark" priority sizes="(min-width: 1024px) 52vw, 100vw" aspect="aspect-[4/3.4]" className="ring-1 ring-white/10" />
          {/* 분석 화면 HUD — 시연 표시 */}
          <div className="absolute -bottom-5 left-4 right-4 flex flex-wrap items-stretch gap-2 sm:left-auto sm:right-6 sm:w-[300px] sm:flex-col">
            <div className="flex-1 rounded-lg bg-white px-4 py-3 text-navy shadow-lg">
              <p className="text-[12px] font-semibold text-ink-2">왼쪽 어깨 외전 각도</p>
              <p className="tabular text-[28px] font-bold leading-tight">72°<span className="ml-2 text-sm font-semibold text-ink-2">목표 85°</span></p>
            </div>
            <div className="flex-1 rounded-lg bg-[#0B1626]/95 px-4 py-3 shadow-lg ring-1 ring-white/10">
              <p className="text-[12px] font-semibold text-navy-300">반복 횟수 · 유효 프레임</p>
              <p className="tabular text-lg font-bold">6 / 8회 · 94%</p>
              <p className="mt-1 text-[11.5px] text-[#fde68a]">시연용 가상 수치</p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
