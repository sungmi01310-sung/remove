import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { ModeSwitch } from "@/components/layout/shell-mode";
import { PatientCopilot } from "@/features/copilot/copilot-pages";
import { RealModeOnly } from "@/features/rehab/demo-only";

export const metadata: Metadata = { title: "환자 기록 Copilot" };

export default function PatientCopilotRoute() {
  return (
    <>
      <PageHeader title="환자 기록 Copilot" breadcrumb={[{ label: "담당 환자", href: "/therapist/patients" }, { label: "AI Copilot" }]} />
      <ModeSwitch demo={<RealModeOnly feature="AI Copilot" />} auth={<PatientCopilot />} />
    </>
  );
}
