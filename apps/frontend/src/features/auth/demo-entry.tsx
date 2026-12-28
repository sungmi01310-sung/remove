"use client";

import { ArrowRight, Stethoscope, UserRound } from "lucide-react";
import { useRouter } from "next/navigation";
import { useDemoSession, type DemoRole } from "@/stores/demo-session-store";

const options: Array<{ role: DemoRole; href: string; title: string; desc: string; icon: typeof UserRound }> = [
  { role: "PATIENT", href: "/patient", title: "환자 데모", desc: "가상 환자 01 · 운동 계획, AI 운동·자세 분석", icon: UserRound },
  { role: "THERAPIST", href: "/therapist", title: "치료사 데모", desc: "데모 치료사 A1 · 환자 관리, 치료 일지 검토", icon: Stethoscope },
];

/**
 * 데모 체험 진입. 실제 로그인과 분리된 별도 영역이다.
 * 역할 선택은 화면 표시용 상태일 뿐 인증·권한이 아니며 서버 데이터에 접근하지 않는다.
 */
export function DemoEntry() {
  const router = useRouter();
  const enter = useDemoSession((s) => s.enter);
  return (
    <section id="demo" aria-labelledby="demo-title" className="scroll-mt-24 rounded-lg border border-[#f1d98f] bg-[#fffbeb] p-5">
      <h2 id="demo-title" className="text-[15px] font-bold text-[#5c3b00]">데모 체험 (로그인 없이)</h2>
      <p className="mt-1 text-[13px] leading-relaxed text-[#6b4a00]">가상 데이터로만 동작하며 실제 계정·인증과 무관합니다. 입력 내용은 저장되지 않습니다.</p>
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
