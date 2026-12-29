import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { ModeSwitch } from "@/components/layout/shell-mode";
import { RealModeOnly } from "@/features/rehab/demo-only";
import { SessionRoute } from "@/features/rehab/routes";

export const metadata: Metadata = { title: "운동 수행" };

export default function ExerciseSessionPage() {
  return (
    <>
      <PageHeader title="운동 수행 기록" breadcrumb={[{ label: "오늘의 운동", href: "/patient/exercises" }, { label: "수행" }]} />
      <ModeSwitch demo={<RealModeOnly feature="운동 수행 기록" />} auth={<SessionRoute />} />
    </>
  );
}
