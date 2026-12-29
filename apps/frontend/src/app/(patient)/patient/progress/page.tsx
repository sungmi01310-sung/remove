import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { ModeSwitch } from "@/components/layout/shell-mode";
import { RealModeOnly } from "@/features/rehab/demo-only";
import { ProgressRoute } from "@/features/rehab/routes";

export const metadata: Metadata = { title: "재활 활동 기록" };

export default function ProgressPage() {
  return (
    <>
      <PageHeader title="재활 활동 기록" description="운동 이행 현황과 치료사 피드백, 내가 입력한 상태 기록입니다." />
      <ModeSwitch demo={<RealModeOnly feature="재활 활동 기록" />} auth={<ProgressRoute />} />
    </>
  );
}
