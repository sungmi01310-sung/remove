import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { ModeSwitch } from "@/components/layout/shell-mode";
import { TherapistGaitRoute } from "@/features/pose-estimation/components/pose-routes";
import { RealModeOnly } from "@/features/rehab/demo-only";

export const metadata: Metadata = { title: "AI 보행 분석" };

/** STEP 12: 담당 환자 측면 보행 기록 → 서버 보행 분석(이벤트·주기·좌우 비교) → 검토·공개 */
export default function TherapistPatientGaitPage() {
  return (
    <>
      <PageHeader title="AI 보행 분석" breadcrumb={[{ label: "담당 환자", href: "/therapist/patients" }, { label: "AI 보행 분석" }]} />
      <ModeSwitch demo={<RealModeOnly feature="AI 보행 분석" />} auth={<TherapistGaitRoute />} />
    </>
  );
}
