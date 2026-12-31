import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { ModeSwitch } from "@/components/layout/shell-mode";
import { RealModeOnly } from "@/features/rehab/demo-only";
import { CreateReport } from "@/features/reports/report-screens";

export const metadata: Metadata = { title: "리포트 만들기" };

export default function CreateReportPage() {
  return (
    <>
      <PageHeader title="리포트 만들기" breadcrumb={[{ label: "분석 리포트", href: "/therapist/reports" }, { label: "만들기" }]} />
      <ModeSwitch demo={<RealModeOnly feature="리포트 만들기" />} auth={<Suspense><CreateReport /></Suspense>} />
    </>
  );
}
