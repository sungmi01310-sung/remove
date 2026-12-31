import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { ModeSwitch } from "@/components/layout/shell-mode";
import { AdminAnalytics } from "@/features/analytics/dashboards";
import { RealModeOnly } from "@/features/rehab/demo-only";

export const metadata: Metadata = { title: "AI 운영 통계" };

export default function AdminAnalyticsPage() {
  return (
    <>
      <PageHeader title="AI 운영 통계" description="AI 작업의 건수와 처리 시간입니다. 환자 정보와 측정값은 표시하지 않습니다." />
      <ModeSwitch demo={<RealModeOnly feature="AI 운영 통계" />} auth={<AdminAnalytics />} />
    </>
  );
}
