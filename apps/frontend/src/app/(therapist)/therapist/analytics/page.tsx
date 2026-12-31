import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { ModeSwitch } from "@/components/layout/shell-mode";
import { TherapistAnalytics } from "@/features/analytics/dashboards";
import { RealModeOnly } from "@/features/rehab/demo-only";

export const metadata: Metadata = { title: "기록 통계" };

export default function TherapistAnalyticsPage() {
  return (
    <>
      <PageHeader title="기록 통계" description="담당 환자의 측정·운동·상담 기록을 기간별로 집계합니다." />
      <ModeSwitch demo={<RealModeOnly feature="기록 통계" />} auth={<TherapistAnalytics />} />
    </>
  );
}
