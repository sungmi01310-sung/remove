import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { ModeSwitch } from "@/components/layout/shell-mode";
import { RealModeOnly } from "@/features/rehab/demo-only";
import { AdminReports } from "@/features/reports/report-screens";

export const metadata: Metadata = { title: "리포트 운영" };

export default function AdminReportsPage() {
  return (
    <>
      <PageHeader title="리포트 운영" description="PDF 작업의 건수와 처리 시간입니다. 환자 정보와 리포트 내용은 표시하지 않습니다." />
      <ModeSwitch demo={<RealModeOnly feature="리포트 운영" />} auth={<AdminReports />} />
    </>
  );
}
