import type { Metadata } from "next";
import { AnalysisPreview } from "@/features/home/analysis-preview";
import { FinalCta } from "@/features/home/final-cta";
import { Hero } from "@/features/home/hero";
import { HowItWorks } from "@/features/home/how-it-works";
import { PrivacySection } from "@/features/home/privacy-section";
import { ServiceIntro } from "@/features/home/service-intro";
import { SolutionsSection } from "@/features/home/solutions-section";
import { TechnologySection } from "@/features/home/technology-section";

export const metadata: Metadata = { title: { absolute: "RE:MOVE — 다시 움직이는 일상, AI로 연결하다" } };

export default function HomePage() {
  return (
    <>
      <Hero />
      <ServiceIntro />
      <TechnologySection />
      <SolutionsSection />
      <HowItWorks />
      <AnalysisPreview />
      <PrivacySection />
      <FinalCta />
    </>
  );
}
