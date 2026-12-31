import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { ModeSwitch } from "@/components/layout/shell-mode";
import { RealModeOnly } from "@/features/rehab/demo-only";
import { ReportList } from "@/features/reports/report-screens";

export const metadata: Metadata = { title: "환자 리포트" };

export default function PatientReportsPage() {
  return (
    <>
      <PageHeader title="환자 리포트" breadcrumb={[{ label: "담당 환자", href: "/therapist/patients" }, { label: "리포트" }]} />
      <ModeSwitch demo={<RealModeOnly feature="환자 리포트" />} auth={<ReportList ofPatient />} />
    </>
  );
}
