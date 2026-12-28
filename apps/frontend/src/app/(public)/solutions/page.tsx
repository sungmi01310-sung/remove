import type { Metadata } from "next";
import { FinalCta } from "@/features/home/final-cta";
import { HowItWorks } from "@/features/home/how-it-works";
import { PageIntro } from "@/features/home/page-intro";
import { SolutionsSection } from "@/features/home/solutions-section";

export const metadata: Metadata = { title: "솔루션" };

export default function SolutionsPage() {
  return (
    <>
      <PageIntro eyebrow="SOLUTIONS" title="환자, 치료사, 기관 관리자를 위한 화면">
        세 사용자는 같은 데이터를 보지만 화면의 목적이 다릅니다. 환자는 쉽게, 치료사는 빠르게, 관리자는 운영 정보만 봅니다.
      </PageIntro>
      <SolutionsSection />
      <section aria-labelledby="admin-sol" className="border-t border-line bg-canvas py-20">
        <div className="container-page grid gap-6 md:grid-cols-[1fr_1.4fr] md:items-center">
          <h2 id="admin-sol" className="text-section font-[800] text-navy">기관 관리자</h2>
          <p className="text-[16px] leading-relaxed text-ink-2">
            사용자·배정·AI 작업 상태·모델 버전·감사 로그를 관리합니다. 관리자 화면에는 측정값이나 상담 원문 같은 임상 내용이 표시되지 않습니다.
          </p>
        </div>
      </section>
      <HowItWorks />
      <FinalCta />
    </>
  );
}
