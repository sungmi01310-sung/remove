import type { Metadata } from "next";
import { FinalCta } from "@/features/home/final-cta";
import { PageIntro } from "@/features/home/page-intro";
import { PrivacySection } from "@/features/home/privacy-section";
import { ServiceIntro } from "@/features/home/service-intro";

export const metadata: Metadata = { title: "서비스 소개" };

const scope = [
  { k: "현재 제공", v: "서비스 소개, 환자·치료사·관리자 화면 구조, 가상 데이터 기반 분석 화면 인터랙션, 데이터베이스·API 계약" },
  { k: "연동 예정", v: "회원 인증(STEP 05), 환자·계획 저장(STEP 06), 카메라 자세 인식(STEP 08), 보행 분석(STEP 12), 음성 인식·치료 일지(STEP 14~15), 지식 검색(STEP 16~17)" },
  { k: "하지 않는 것", v: "질환 진단, 치료 효과 판정, 운동 처방 자동 생성, 실제 환자 데이터 수집" },
];

export default function AboutPage() {
  return (
    <>
      <PageIntro eyebrow="ABOUT RE:MOVE" title={<>RE:는 회복과 재활,<br />MOVE는 움직임입니다.</>}>
        RE:MOVE는 멀티모달 AI 기반 신체 움직임 분석 및 디지털 재활 통합 관리 플랫폼을 목표로 하는 포트폴리오 프로젝트입니다. 기관(B2B)이 도입하고 치료사와 환자(B2C)가 함께 사용하는 구조로 설계했습니다.
      </PageIntro>
      <ServiceIntro />
      <section aria-labelledby="scope-title" className="border-t border-line bg-canvas py-20">
        <div className="container-page">
          <h2 id="scope-title" className="text-section font-[800] text-navy">프로젝트 범위</h2>
          <dl className="mt-8 divide-y divide-line border-y border-line">
            {scope.map((s) => (
              <div key={s.k} className="grid gap-2 py-6 md:grid-cols-[180px_minmax(0,1fr)]">
                <dt className="text-[15px] font-bold text-navy">{s.k}</dt>
                <dd className="text-[15.5px] leading-relaxed text-ink-2">{s.v}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>
      <PrivacySection />
      <FinalCta />
    </>
  );
}
