import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { ModeSwitch } from "@/components/layout/shell-mode";
import { TherapistClassifyRoute } from "@/features/pose-estimation/components/pose-routes";
import { RealModeOnly } from "@/features/rehab/demo-only";

export const metadata: Metadata = { title: "AI 운동 인식" };

/** STEP 11: 담당 환자 기록 → AI 운동 종류 추정 요청 → 치료사 확인 → 동작 분석(STEP 10) 연동 → 검토·공개 */
export default function TherapistClassifyPage() {
  return (
    <>
      <PageHeader title="AI 운동 인식" breadcrumb={[{ label: "담당 환자", href: "/therapist/patients" }, { label: "AI 운동 인식" }]} />
      <ModeSwitch demo={<RealModeOnly feature="AI 운동 인식" />} auth={<TherapistClassifyRoute />} />
    </>
  );
}
