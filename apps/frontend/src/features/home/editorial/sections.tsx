import { ArrowDown, ArrowUpRight, Plus } from "lucide-react";
import Link from "next/link";
import { ImageSlot } from "@/components/brand/image-slot";
import { cn } from "@/lib/cn";
import { privacyPrinciples, processSteps } from "../content";
import { CompareScreen, MeasureScreen, PipelineScreen, PlanScreen, RepetitionScreen, ReviewScreen } from "./mock-screens";

/**
 * 에디토리얼 홈 (초대형 타이포그래피 · 흑백 섹션 전환 · 파란 포인트).
 * 수치·화면은 모두 시연용이며 실제 임상 성과·사용자 수를 표시하지 않는다.
 */

const PAPER = "bg-[#f2f2ef] text-[#0b0b0b]";
const INK = "bg-[#0b0b0b] text-white";
const giant = "font-[900] leading-[0.82] tracking-[-0.065em]";

const ctaPrimary = "inline-flex h-11 items-center gap-1.5 rounded-full bg-primary px-5 text-[14px] font-bold text-white transition-colors hover:bg-primary-hover";
const ctaDark = "inline-flex h-11 items-center gap-1.5 rounded-full bg-[#0b0b0b] px-5 text-[14px] font-bold text-white transition-colors hover:bg-[#2a2a2a]";
const ctaLight = "inline-flex h-11 items-center gap-1.5 rounded-full bg-white px-5 text-[14px] font-bold text-[#0b0b0b] transition-colors hover:bg-[#e6e6e3]";

function Eyebrow({ children, dark }: { children: React.ReactNode; dark?: boolean }) {
  return <p className={cn("text-[12px] font-semibold tracking-[0.02em]", dark ? "text-white/55" : "text-[#6b6b6b]")}>{children}</p>;
}

// ── 1. Hero ──────────────────────────────────────────────

export function EditorialHero() {
  return (
    <section aria-labelledby="hero-title" className={cn(PAPER, "relative overflow-hidden pt-[88px]")}>
      <div className="container-page">
        <p aria-hidden className={cn(giant, "select-none whitespace-nowrap text-[clamp(4.6rem,21vw,18.5rem)]")}>
          RE:MOVE
        </p>
        <div className="mt-10 grid gap-10 pb-16 md:grid-cols-[1fr_2fr] md:pb-24">
          <div className="text-[12.5px] font-semibold leading-relaxed text-[#6b6b6b]">
            멀티모달 AI 디지털 재활 플랫폼
            <br />
            포트폴리오 시연 프로젝트
          </div>
          <div className="max-w-xl">
            <h1 id="hero-title" className="text-[clamp(1.9rem,3.4vw,2.75rem)] font-[800] leading-[1.18] tracking-[-0.035em]">
              병원을 나서도,
              <br />
              재활은 이어집니다.
            </h1>
            <p className="mt-5 text-[15px] leading-relaxed text-[#4a4a4a]">
              <strong className="font-bold text-[#0b0b0b]">측정은 정확하게, 운동은 집에서, 판단은 치료사가.</strong> 움직임 분석부터 홈 운동 기록, 치료사 검토까지 한
              흐름으로 연결합니다.
            </p>
            <div className="mt-7 flex flex-wrap gap-2.5">
              <Link href="/login#demo" className={ctaPrimary}>
                서비스 체험하기 <ArrowUpRight aria-hidden className="size-4" />
              </Link>
              <Link href="/technology" className={ctaDark}>
                AI 기술 보기
              </Link>
            </div>
          </div>
        </div>
      </div>
      <div aria-hidden className="absolute bottom-6 right-5 hidden flex-col items-center gap-2 text-[10px] font-semibold tracking-[0.2em] text-[#6b6b6b] md:flex">
        SCROLL
        <ArrowDown className="size-4" />
      </div>
    </section>
  );
}

// ── 2. Statement ─────────────────────────────────────────

export function EditorialStatement() {
  return (
    <section aria-labelledby="statement-title" className={cn(INK, "py-24 md:py-36")}>
      <div className="container-page">
        <h2 id="statement-title" className="text-[clamp(2.2rem,6vw,5rem)] font-[800] leading-[1.1] tracking-[-0.045em]">
          <span className="block pl-[8%] text-white/30">측정은 한 번,</span>
          <span className="block pl-[22%] text-white/30">기록은 매일,</span>
          <span className="block">판단은 치료사가.</span>
        </h2>
        <p className="ml-auto mt-14 max-w-sm text-[14px] leading-relaxed text-white/60">
          치료실에서 기준을 측정하고, 환자는 집에서 계획된 운동을 수행합니다. AI는 관절 각도와 반복 횟수를 기록할 뿐, 진단하거나 처방하지 않습니다. 모든 결정은 담당
          치료사가 내립니다.
        </p>
      </div>
    </section>
  );
}

// ── 3. One screen ────────────────────────────────────────

const STAGES = ["측정", "계획", "수행", "기록", "검토"] as const;

export function EditorialOneScreen() {
  return (
    <section aria-labelledby="one-title" className={cn(PAPER, "py-20 md:py-28")}>
      <div className="container-page grid items-end gap-12 md:grid-cols-2">
        <div>
          <ul aria-label="재활 단계" className="flex flex-wrap gap-x-5 gap-y-1 text-[13px] font-semibold text-[#8a8a8a]">
            {STAGES.map((s) => (
              <li key={s} className={cn(s === "기록" && "text-[#0b0b0b] underline decoration-2 underline-offset-[6px]")}>
                {s}
              </li>
            ))}
          </ul>
          <h2 id="one-title" className={cn(giant, "mt-16 text-[clamp(4rem,11vw,9rem)]")}>
            한 화면
          </h2>
          <p className="mt-10 text-[15px] font-bold">측정부터 검토까지, 같은 기록 위에서.</p>
          <p className="mt-3 max-w-md text-[14px] leading-relaxed text-[#4a4a4a]">
            치료사가 남긴 기준 측정, 운동 계획, 환자의 홈 운동 기록, AI 분석 상태가 하나의 환자 기록으로 이어집니다. 화면을 오가며 숫자를 옮겨 적을 필요가 없습니다.
          </p>
          <ul className="mt-6 flex flex-wrap gap-1.5">
            {["자세", "관절 각도", "반복 횟수", "보행", "상담 기록", "감사 로그"].map((t) => (
              <li key={t} className="rounded-full border border-black/15 px-3 py-1 text-[12px] font-semibold text-[#4a4a4a]">
                {t}
              </li>
            ))}
          </ul>
        </div>
        <ImageSlot asset="motionTracking" sizes="(min-width: 768px) 50vw, 100vw" aspect="aspect-[4/3.6]" className="rounded-none" />
      </div>
    </section>
  );
}

// ── 4. App screens ───────────────────────────────────────

const PATIENT_SCREENS = [
  { Screen: MeasureScreen, title: "측정할 움직임을 고르면, 기록 시작", body: "치료사가 측정 항목을 고르고 같은 촬영 조건으로 기준 기록을 남깁니다." },
  { Screen: CompareScreen, title: "한 줄에 놓고 보는, 비교", body: "이전 측정과 같은 조건의 수치를 나란히 보고 변화만 확인합니다." },
  { Screen: RepetitionScreen, title: "집에서 한 운동도, 기록", body: "홈 운동의 반복 횟수와 수행 일정이 주간 단위로 쌓입니다." },
  { Screen: ReviewScreen, title: "AI는 초안, 확정은 치료사", body: "AI가 만든 기록은 검토 전 초안으로 표시되고 승인 후에 확정됩니다." },
];

export function EditorialAppScreens() {
  return (
    <section aria-labelledby="screens-title" className={cn(PAPER, "border-t border-black/10 py-20 md:py-28")}>
      <div className="container-page">
        <h2 id="screens-title" className="text-[clamp(1.7rem,3vw,2.4rem)] font-[800] leading-[1.2] tracking-[-0.035em]">
          앱에서는
          <br />
          이렇게 보입니다.
        </h2>
        <ul className="mt-12 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {PATIENT_SCREENS.map(({ Screen, title, body }) => (
            <li key={title}>
              <figure>
                <div className="rounded-[18px] bg-[#e4e4e0] p-3">
                  <Screen />
                </div>
                <figcaption className="mt-4">
                  <p className="text-[14.5px] font-bold">{title}</p>
                  <p className="mt-1.5 text-[13px] leading-relaxed text-[#5a5a5a]">{body}</p>
                </figcaption>
              </figure>
            </li>
          ))}
        </ul>
        <p className="mt-8 text-[12px] text-[#8a8a8a]">화면의 수치는 모두 시연용 가상 데이터입니다.</p>
      </div>
    </section>
  );
}

// ── 5. Flow diagram ──────────────────────────────────────

const NODES = ["자세 분석", "운동 반복", "보행 패턴", "상담 기록", "근거 검색"];

export function EditorialFlow() {
  const ys = [40, 105, 170, 235, 300];
  return (
    <section aria-labelledby="flow-title" className={cn(PAPER, "border-t border-black/10 py-20 md:py-28")}>
      <div className="container-page">
        <div className="grid gap-6 md:grid-cols-2">
          <h2 id="flow-title" className="text-[clamp(1.7rem,3vw,2.4rem)] font-[800] leading-[1.2] tracking-[-0.035em]">
            기록 한 번에,
            <br />
            분석은 여러 갈래로.
          </h2>
          <p className="max-w-md text-[14px] leading-relaxed text-[#4a4a4a] md:justify-self-end">
            환자의 움직임 기록은 분석 유형별 AI 작업으로 나뉘어 비동기로 처리되고, 결과는 다시 담당 치료사의 검토 화면 하나로 모입니다.
          </p>
        </div>

        <figure className="-mx-5 mt-14 overflow-x-auto px-5 md:mx-0 md:px-0">
          <svg viewBox="0 0 1000 340" role="img" aria-labelledby="flow-desc" className="h-auto w-full min-w-[720px]">
            <desc id="flow-desc">환자 기록에서 다섯 가지 분석으로 갈라졌다가 치료사 검토로 다시 모이는 흐름도</desc>
            {ys.map((y, i) => (
              <g key={y} fill="none" strokeWidth={i === 1 ? 2 : 1.25} stroke={i === 1 ? "var(--color-primary)" : "#9a9a96"}>
                <path d={`M 170 170 C 330 170, 330 ${y}, 480 ${y}`} />
                <path d={`M 520 ${y} C 670 ${y}, 670 170, 830 170`} />
              </g>
            ))}
            {ys.map((y, i) => (
              <g key={`n${y}`}>
                <circle cx={500} cy={y} r={9} fill="#f2f2ef" stroke={i === 1 ? "var(--color-primary)" : "#6b6b6b"} strokeWidth={1.5} />
                <text x={500} y={y - 16} textAnchor="middle" fontSize="13" fontWeight={600} fill="#3a3a3a">
                  {NODES[i]}
                </text>
              </g>
            ))}
            <rect x={20} y={130} width={150} height={80} fill="#f2f2ef" stroke="#0b0b0b" strokeWidth={1.5} />
            <text x={95} y={166} textAnchor="middle" fontSize="15" fontWeight={700} fill="#0b0b0b">
              환자 기록
            </text>
            <text x={95} y={188} textAnchor="middle" fontSize="12" fill="#6b6b6b">
              움직임 1회
            </text>
            <rect x={830} y={130} width={150} height={80} fill="#0b0b0b" />
            <text x={905} y={166} textAnchor="middle" fontSize="15" fontWeight={700} fill="#fff">
              치료사 검토
            </text>
            <text x={905} y={188} textAnchor="middle" fontSize="12" fill="#bdbdbd">
              승인 후 확정
            </text>
          </svg>
        </figure>

        <div className="mt-12 grid gap-8 border-t border-black/10 pt-8 md:grid-cols-3">
          {[
            ["작업은 기다리지 않고", "분석 요청은 즉시 접수(202)되고, 처리 상태는 화면에서 자동으로 갱신됩니다."],
            ["실패해도 다시", "AI 서버가 일시적으로 응답하지 않으면 정해진 횟수만큼 간격을 두고 다시 시도합니다."],
            ["결과는 한 곳으로", "분석 결과는 담당 치료사에게만 보이며, 치료사가 검토한 기록만 환자에게 공개됩니다."],
          ].map(([t, b]) => (
            <div key={t}>
              <p className="text-[14.5px] font-bold">{t}</p>
              <p className="mt-2 text-[13px] leading-relaxed text-[#5a5a5a]">{b}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

// ── 6. Motions (black) ───────────────────────────────────

const MOTIONS = [
  { label: "자세", indent: "pl-0", bright: false },
  { label: "관절 가동 범위", indent: "pl-[16%]", bright: true },
  { label: "반복 운동", indent: "pl-[34%]", bright: false },
  { label: "보행 패턴", indent: "pl-[16%]", bright: false },
  { label: "상담 기록", indent: "pl-0", bright: false },
];

export function EditorialMotions() {
  return (
    <section aria-labelledby="motions-title" className={cn(INK, "py-24 md:py-32")}>
      <div className="container-page">
        <Eyebrow dark>
          <span id="motions-title">기록할 수 있는 움직임</span>
        </Eyebrow>
        <ul className="mt-12 flex flex-col gap-1">
          {MOTIONS.map((m) => (
            <li key={m.label} className={cn(m.indent, "text-[clamp(2.4rem,7vw,5.6rem)] font-[800] leading-[1.08] tracking-[-0.05em]", m.bright ? "text-white" : "text-white/25")}>
              {m.label}
            </li>
          ))}
        </ul>
        <div className="ml-auto mt-14 max-w-sm text-[13.5px] leading-relaxed text-white/60">
          <p>
            <strong className="text-white">자세 · 관절 · 반복 · 보행 · 음성.</strong> 분석 유형마다 별도의 AI 엔진이 단계적으로 연결됩니다.
          </p>
          <p className="mt-3">
            현재는 비동기 AI 파이프라인과 연결 검증까지 구현되어 있으며, 각 분석 엔진은 이후 단계에서 추가됩니다. 구현되지 않은 분석은 사용할 수 있다고 표시하지 않습니다.
          </p>
        </div>
      </div>
    </section>
  );
}

// ── 7. Channel + accordion ───────────────────────────────

export function EditorialChannel() {
  return (
    <section aria-labelledby="channel-title" className={cn(PAPER, "py-20 md:py-28")}>
      <div className="container-page">
        <div className="grid gap-6 md:grid-cols-2">
          <h2 id="channel-title" className="text-[clamp(1.7rem,3vw,2.4rem)] font-[800] leading-[1.2] tracking-[-0.035em]">
            치료실과 집을 잇는
            <br />
            새로운 재활 동선.
          </h2>
          <p className="max-w-md text-[14px] leading-relaxed text-[#4a4a4a] md:justify-self-end">
            치료사는 다음 방문 전에 환자의 운동 이행과 움직임 변화를 확인하고, <strong className="text-[#0b0b0b]">필요한 순간에 계획을 조정합니다.</strong>
          </p>
        </div>
        <ImageSlot asset="therapistWork" sizes="100vw" aspect="aspect-[16/7]" className="mt-10 rounded-none" />

        <div className="mt-10 border-t border-black">
          {processSteps.map((s, i) => (
            <details key={s.no} className="group border-b border-black/15" open={i === 0}>
              <summary className="flex cursor-pointer list-none items-center gap-4 py-5 text-[15px] font-bold [&::-webkit-details-marker]:hidden">
                <span className="tabular w-8 text-[12px] font-semibold text-[#8a8a8a]">{String(s.no).padStart(2, "0")}</span>
                <span className="flex-1">{s.title}</span>
                <span className="hidden text-[12px] font-semibold text-[#8a8a8a] sm:inline">{s.actor}</span>
                <Plus aria-hidden className="size-4 transition-transform group-open:rotate-45" />
              </summary>
              <p className="max-w-2xl pb-6 pl-12 text-[13.5px] leading-relaxed text-[#4a4a4a]">{s.body}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

// ── 8. Therapist screens (horizontal) ────────────────────

const THERAPIST_SCREENS = [
  { Screen: PlanScreen, title: "프로그램은 치료사가 직접", body: "운동·세트·목표를 입력하고 공개 시점을 정합니다." },
  { Screen: CompareScreen, title: "변화는 같은 조건에서", body: "같은 촬영 조건의 측정끼리만 비교합니다." },
  { Screen: PipelineScreen, title: "AI 작업은 상태로", body: "대기·처리·완료·실패·취소를 실시간으로 확인합니다." },
  { Screen: ReviewScreen, title: "검토 후 공개", body: "검토하지 않은 AI 결과는 환자에게 보이지 않습니다." },
  { Screen: RepetitionScreen, title: "이행률은 서버 집계", body: "일정 대비 수행 기록으로 계산하며 회복률이 아닙니다." },
];

export function EditorialTherapistScreens() {
  return (
    <section aria-labelledby="therapist-title" className={cn(PAPER, "border-t border-black/10 py-20 md:py-28")}>
      <div className="container-page">
        <h2 id="therapist-title" className="text-[clamp(1.7rem,3vw,2.4rem)] font-[800] leading-[1.2] tracking-[-0.035em]">
          치료사 화면에서는
          <br />
          이렇게 보입니다.
        </h2>
      </div>
      <div className="container-page mt-12">
        <ul className="-mx-5 flex snap-x snap-mandatory gap-5 overflow-x-auto px-5 pb-4 [scrollbar-width:thin]" aria-label="치료사 화면 미리보기">
          {THERAPIST_SCREENS.map(({ Screen, title, body }) => (
            <li key={title} className="w-[260px] shrink-0 snap-start">
              <div className="rounded-[18px] bg-[#e4e4e0] p-3">
                <Screen />
              </div>
              <p className="mt-4 text-[14.5px] font-bold">{title}</p>
              <p className="mt-1.5 text-[13px] leading-relaxed text-[#5a5a5a]">{body}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

// ── 9. Principles ────────────────────────────────────────

export function EditorialPrinciples() {
  return (
    <section aria-labelledby="principles-title" className={cn(PAPER, "border-t border-black/10 py-20 md:py-28")}>
      <div className="container-page">
        <h2 id="principles-title" className="text-[clamp(1.7rem,3vw,2.4rem)] font-[800] tracking-[-0.035em]">
          원칙
        </h2>
        <ul className="mt-10 grid gap-px bg-black/15 sm:grid-cols-2 lg:grid-cols-4">
          {privacyPrinciples.map((p, i) => (
            <li key={p.title} className="bg-[#f2f2ef] p-6 pl-0 sm:pl-6 sm:first:pl-0">
              <p className="tabular text-[clamp(2.4rem,4vw,3.4rem)] font-[800] leading-none tracking-[-0.05em]">{String(i + 1).padStart(2, "0")}</p>
              <p className="mt-6 text-[14.5px] font-bold">{p.title}</p>
              <p className="mt-2 text-[13px] leading-relaxed text-[#5a5a5a]">{p.body}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

// ── 10. FAQ ──────────────────────────────────────────────

const FAQ = [
  { q: "RE:MOVE가 진단이나 처방을 하나요?", a: "아니요. AI는 관절 각도·반복 횟수 같은 움직임 기록을 계산하고 초안을 만들 뿐이며, 진단·처방·치료 결정은 담당 치료사가 합니다." },
  { q: "실제 의료기관에서 사용할 수 있나요?", a: "이 프로젝트는 합성 데이터 기반 포트폴리오 시연용입니다. 실제 의료기관 운영 요건이나 의료기기 인증을 충족한다는 의미가 아닙니다." },
  { q: "촬영한 영상은 저장되나요?", a: "카메라는 기능별 동의 후에만 켜지며, 원본 영상 보관은 별도 동의가 있을 때로 제한하는 구조입니다. 파일은 비공개 저장소에 보관되고 서버를 통해서만 내려받을 수 있습니다." },
  { q: "지금 어디까지 구현되어 있나요?", a: "인증·권한, 환자 관리·재활 프로그램, 그리고 비동기 AI 파이프라인(작업 접수·재시도·취소·상태 조회)까지 구현되어 있습니다. 자세·운동·보행 등 실제 분석 엔진은 이후 단계에서 연결됩니다." },
];

export function EditorialFaq() {
  return (
    <section aria-labelledby="faq-title" className={cn(PAPER, "border-t border-black/10 py-20 md:py-28")}>
      <div className="container-page grid gap-10 md:grid-cols-[1fr_2fr]">
        <h2 id="faq-title" className="text-[clamp(1.7rem,3vw,2.4rem)] font-[800] tracking-[-0.035em]">
          자주 묻는 질문
        </h2>
        <div className="border-t border-black">
          {FAQ.map((f) => (
            <details key={f.q} className="group border-b border-black/15">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-5 text-[15px] font-bold [&::-webkit-details-marker]:hidden">
                {f.q}
                <Plus aria-hidden className="size-4 shrink-0 transition-transform group-open:rotate-45" />
              </summary>
              <p className="pb-6 text-[13.5px] leading-relaxed text-[#4a4a4a]">{f.a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

// ── 11. Final CTA (black) ────────────────────────────────

export function EditorialFinalCta() {
  return (
    <section aria-labelledby="final-title" className={cn(INK, "overflow-hidden pt-20 md:pt-28")}>
      <div className="container-page">
        <div className="grid gap-10 md:grid-cols-2">
          <h2 id="final-title" className="text-[clamp(1.7rem,3vw,2.4rem)] font-[800] leading-[1.2] tracking-[-0.035em]">
            움직임 기록 한 번으로
            <br />
            지금 시작하세요.
          </h2>
          <div className="grid gap-6 sm:grid-cols-2">
            <div>
              <p className="text-[13px] font-semibold text-white/60">치료사로 체험</p>
              <Link href="/login#demo" className={cn(ctaPrimary, "mt-3")}>
                치료사 데모 <ArrowUpRight aria-hidden className="size-4" />
              </Link>
            </div>
            <div>
              <p className="text-[13px] font-semibold text-white/60">환자로 체험</p>
              <Link href="/login#demo" className={cn(ctaLight, "mt-3")}>
                환자 데모 <ArrowUpRight aria-hidden className="size-4" />
              </Link>
            </div>
          </div>
        </div>
        <p aria-hidden className={cn(giant, "mt-20 select-none whitespace-nowrap text-[clamp(4.6rem,21vw,18.5rem)] text-white")}>
          RE:MOVE
        </p>
      </div>
    </section>
  );
}
