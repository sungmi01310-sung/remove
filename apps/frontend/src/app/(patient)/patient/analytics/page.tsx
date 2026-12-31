import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { ModeSwitch } from "@/components/layout/shell-mode";
import { MyAnalytics } from "@/features/analytics/dashboards";
import { RealModeOnly } from "@/features/rehab/demo-only";

export const metadata: Metadata = { title: "내 기록 통계" };

export default function MyAnalyticsPage() {
  return (
    <>
      <PageHeader title="내 기록 통계" description="공개된 측정 결과와 내 운동 기록을 기간별로 봅니다." />
      <ModeSwitch demo={<RealModeOnly feature="내 기록 통계" />} auth={<MyAnalytics />} />
    </>
  );
}
