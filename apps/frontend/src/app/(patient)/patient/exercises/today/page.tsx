import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { ModeSwitch } from "@/components/layout/shell-mode";
import { RealModeOnly } from "@/features/rehab/demo-only";
import { TodayReal } from "@/features/rehab/patient/today-real";

export const metadata: Metadata = { title: "오늘의 운동" };

export default function TodayExercisePage() {
  return (
    <>
      <PageHeader title="오늘의 운동" description="기관 시간대(한국 시간) 기준 오늘의 일정입니다." />
      <ModeSwitch demo={<RealModeOnly feature="오늘의 운동 기록" />} auth={<TodayReal />} />
    </>
  );
}
