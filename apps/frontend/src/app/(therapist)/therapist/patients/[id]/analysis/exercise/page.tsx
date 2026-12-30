import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { ModeSwitch } from "@/components/layout/shell-mode";
import { TherapistExerciseRoute } from "@/features/pose-estimation/components/pose-routes";
import { RealModeOnly } from "@/features/rehab/demo-only";
import { TherapistLiveLink } from "@/features/live-analysis/live-link";

export const metadata: Metadata = { title: "운동 동작 분석" };

/** STEP 10: 담당 환자 운동 촬영·동작 분석 요청·검토·공개(환자 동의 필요, 실제 로그인 모드 전용) */
export default function TherapistPatientExercisePage() {
  return (
    <>
      <PageHeader title="운동 동작 분석" breadcrumb={[{ label: "담당 환자", href: "/therapist/patients" }, { label: "운동 동작 분석" }]} />
      <TherapistLiveLink />
      <ModeSwitch demo={<RealModeOnly feature="운동 동작 분석" />} auth={<TherapistExerciseRoute />} />
    </>
  );
}
