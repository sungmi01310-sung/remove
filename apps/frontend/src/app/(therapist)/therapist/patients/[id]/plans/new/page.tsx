import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { ModeSwitch } from "@/components/layout/shell-mode";
import { RealModeOnly } from "@/features/rehab/demo-only";
import { PlanBuilderRoute } from "@/features/rehab/routes";

export const metadata: Metadata = { title: "재활 프로그램 작성" };

export default function NewPatientPlanPage() {
  return (
    <>
      <PageHeader title="재활 프로그램 작성" breadcrumb={[{ label: "담당 환자", href: "/therapist/patients" }, { label: "프로그램 작성" }]} />
      <ModeSwitch demo={<RealModeOnly feature="실제 프로그램 작성" />} auth={<PlanBuilderRoute />} />
    </>
  );
}
