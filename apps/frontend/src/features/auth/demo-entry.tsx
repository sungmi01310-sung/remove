"use client";

import { ArrowRight, Building, Stethoscope, UserRound } from "lucide-react";
import { useRouter } from "next/navigation";
import { useDemoSession, type DemoRole } from "@/stores/demo-session-store";

const options: Array<{ role: DemoRole; href: string; title: string; desc: string; icon: typeof UserRound }> = [
  { role: "PATIENT", href: "/patient", title: "환자 데모", desc: "가상 환자 01 · 운동 계획, AI 운동·자세 분석", icon: UserRound },
  { role: "THERAPIST", href: "/therapist", title: "치료사 데모", desc: "데모 치료사 A1 · 환자 관리, 치료 일지 검토", icon: Stethoscope },
  { role: "ADMIN", href: "/admin", title: "관리자 데모", desc: "운영 도구 화면(가상 데이터)", icon: Building },
];

/**
 * 데모 체험 진입 — 실제 로그인과 완전히 분리된 시연 모드.
 * 화면 상태(sessionStorage)만 바꾸며 인증 API·실제 세션·실제 데이터에 접근하지 않는다.
 */
export function DemoEntry() {
  const router = useRouter();
  const enter = useDemoSession((s) => s.enter);
  return (
    <section id="demo" aria-labelledby="demo-title" className="scroll-mt-24 rounded-lg border border-[#f1d98f] bg-[#fffbeb] p-5">
      <h2 id="demo-title" className="text-[15px] font-bold text-[#5c3b00]">데모 체험 (로그인 없이)</h2>
      <p className="mt-1 text-[13px] leading-relaxed text-[#6b4a00]">가상 데이터만 표시하는 시연 모드입니다. 실제 계정·세션·데이터베이스를 사용하지 않으며 입력 내용은 저장되지 않습니다.</p>
      <ul className="mt-4 flex flex-col gap-2">
        {options.map((o) => {
          const Icon = o.icon;
          return (
            <li key={o.role}>
              <button
                type="button"
                onClick={() => {
                  enter(o.role);
                  router.push(o.href);
                }}
                className="group flex w-full items-center gap-3 rounded-md border border-[#ecd89a] bg-white px-4 py-3 text-left transition-colors hover:border-navy"
              >
                <Icon aria-hidden className="size-5 shrink-0 text-navy" />
                <span className="flex-1">
                  <span className="block text-[15px] font-bold text-navy">{o.title}</span>
                  <span className="block text-[12.5px] text-ink-2">{o.desc}</span>
                </span>
                <ArrowRight aria-hidden className="size-4 text-ink-2 transition-transform group-hover:translate-x-0.5" />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
