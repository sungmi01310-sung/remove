import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { ModeSwitch } from "@/components/layout/shell-mode";
import { PatientAnalytics } from "@/features/analytics/patient-analytics";
import { RealModeOnly } from "@/features/rehab/demo-only";

export const metadata: Metadata = { title: "환자 기록 통계" };

export default function PatientAnalyticsPage() {
  return (
    <>
      <PageHeader title="환자 기록 통계" breadcrumb={[{ label: "담당 환자", href: "/therapist/patients" }, { label: "기록 통계" }]} />
      <ModeSwitch demo={<RealModeOnly feature="환자 기록 통계" />} auth={<PatientAnalytics />} />
    </>
  );
}
