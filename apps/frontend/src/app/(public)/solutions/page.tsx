import type { Metadata } from "next";
import { processSteps } from "@/features/home/content";
import { CompareScreen, PipelineScreen, PlanScreen, RepetitionScreen, ReviewScreen } from "@/features/home/editorial/mock-screens";
import { ArrowLink, BlueSplit, EditorialPageHero, INK, NumberedSection, PAPER, PillLink } from "@/features/public/editorial-ui";
import { cn } from "@/lib/cn";

export const metadata: Metadata = { title: "솔루션" };

const ROLES = [
  {
    no: "01",
    role: "Patient",
    title: "오늘 할 운동이 한눈에",
    body: "큰 글씨와 한 화면 한 행동. 무엇을 몇 번 하면 되는지, 이번 주에 얼마나 했는지만 보여 줍니다. 치료사가 검토·공개한 피드백만 보입니다.",
    items: ["오늘의 운동 일정", "수동 수행 기록", "주간 수행 현황", "동의 관리"],
    screens: [RepetitionScreen, ReviewScreen],
    href: "/patient",
    dark: false,
  },
  {
    no: "02",
    role: "Therapist",
    title: "방문 사이의 기록을 비교하고 결정",
    body: "담당 환자만 보이고, 프로그램·평가·피드백을 업무 순서대로 정리합니다. AI 작업 상태와 결과도 같은 화면 흐름에서 확인합니다.",
    items: ["담당 환자 관리", "재활 프로그램 등록·버전", "평가·목표 기록", "AI 작업 상태"],
    screens: [PlanScreen, CompareScreen],
    href: "/therapist",
    dark: true,
  },
];

export default function SolutionsPage() {
  return (
    <>
      <EditorialPageHero word="SOLUTIONS" eyebrow="Solutions" title={<>환자, 치료사, 기관 관리자를<br />위한 화면</>}>
        세 사용자는 같은 데이터를 보지만 화면의 목적이 다릅니다. 환자는 쉽게, 치료사는 빠르게, 관리자는 운영 정보만 봅니다.
      </EditorialPageHero>

      {ROLES.map((r) => (
        <section key={r.no} className={cn(r.dark ? INK : PAPER, "py-20 md:py-28")}>
          <div className="container-page grid items-center gap-12 lg:grid-cols-2">
            <div>
              <p className={cn("tabular text-[13px] font-semibold", r.dark ? "text-white/55" : "text-primary")}>
                ({r.no}) <span className="ml-1 uppercase tracking-[0.06em]">{r.role}</span>
              </p>
              <h2 className="mt-4 text-[clamp(1.6rem,3vw,2.4rem)] font-[800] leading-[1.2] tracking-[-0.035em]">{r.title}</h2>
              <p className={cn("mt-4 max-w-md text-[14.5px] leading-relaxed", r.dark ? "text-white/65" : "text-[#4a4a4a]")}>{r.body}</p>
              <ul className={cn("mt-8 grid max-w-md grid-cols-2 border-t", r.dark ? "border-white/20" : "border-black/15")}>
                {r.items.map((i) => (
                  <li key={i} className={cn("border-b py-3 text-[14px] font-semibold", r.dark ? "border-white/20" : "border-black/15")}>
                    {i}
                  </li>
                ))}
              </ul>
              <PillLink href={r.href} tone={r.dark ? "light" : "dark"} className="mt-8">
                {r.role === "Patient" ? "환자 화면 데모" : "치료사 화면 데모"}
              </PillLink>
            </div>
            <div className="grid grid-cols-2 gap-4">
              {r.screens.map((S, i) => (
                <div key={i} className={cn("rounded-[18px] p-3", r.dark ? "bg-white/10" : "bg-[#e4e4e0]", i === 1 && "mt-10")}>
                  <S />
                </div>
              ))}
            </div>
          </div>
        </section>
      ))}

      <BlueSplit panel={<>(03)<br />Organization<br />admin</>}>
        <h2 className="text-[clamp(1.4rem,2.4vw,1.9rem)] font-[800] leading-[1.25] tracking-[-0.03em] text-primary">운영 정보만, 임상 내용 없이.</h2>
        <p className="mt-5 max-w-lg text-[14px] leading-relaxed text-[#4a4a4a]">
          사용자·담당 배정·AI 작업 상태·감사 로그를 관리합니다. 관리자 화면에는 측정값이나 상담 원문 같은 임상 내용이 표시되지 않습니다.
        </p>
        <div className="mt-8 max-w-[260px] rounded-[18px] bg-[#e4e4e0] p-3">
          <PipelineScreen />
        </div>
        <ArrowLink href="/admin" className="mt-8">
          Go to admin demo
        </ArrowLink>
      </BlueSplit>

      <NumberedSection label={<>How it<br />works</>} items={processSteps.map((s) => ({ title: `${s.title} · ${s.actor}`, body: s.body }))} dark />
    </>
  );
}
