import Link from "next/link";
import { Logo } from "@/components/brand/logo";

const cols = [
  { title: "서비스", links: [{ href: "/about", label: "서비스 소개" }, { href: "/technology", label: "AI 기술" }, { href: "/solutions", label: "솔루션" }] },
  { title: "안내", links: [{ href: "/contact", label: "이용 안내" }, { href: "/contact#privacy", label: "개인정보 처리 안내" }, { href: "/login#demo", label: "데모 체험" }] },
  { title: "개발", links: [{ href: "/admin", label: "관리자 데모" }, { href: "/dev/status", label: "개발 환경 상태" }] },
];

/** 실제 사업자 정보·연락처를 표시하지 않는다(포트폴리오 시연 프로젝트). */
export function Footer() {
  return (
    <footer className="bg-[#0b0b0b] text-white/70">
      <div className="container-page grid gap-10 py-14 md:grid-cols-[1.4fr_repeat(3,1fr)]">
        <div className="flex flex-col gap-4">
          <Logo tone="light" size="md" />
          <p className="max-w-xs text-sm leading-relaxed">
            다시 움직이는 일상, AI로 연결하다.
            <br />
            Move Better, Live Better.
          </p>
        </div>
        {cols.map((c) => (
          <div key={c.title}>
            <p className="text-sm font-bold text-white">{c.title}</p>
            <ul className="mt-3 flex flex-col gap-2">
              {c.links.map((l) => (
                <li key={l.href}>
                  <Link href={l.href} className="text-sm hover:text-white hover:underline">
                    {l.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="border-t border-white/10">
        <div className="container-page flex flex-col gap-2 py-6 text-[13px] leading-relaxed md:flex-row md:items-center md:justify-between">
          <p>
            RE:MOVE는 <strong className="font-semibold text-white">포트폴리오 시연 프로젝트</strong>입니다. 실제 의료기관·의료기기 서비스가 아니며, 화면의 환자·측정 데이터는 모두 가상입니다.
          </p>
          <p className="shrink-0">© 2026 RE:MOVE Portfolio</p>
        </div>
      </div>
    </footer>
  );
}
