import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { ModeSwitch } from "@/components/layout/shell-mode";
import { TherapistPoseRoute } from "@/features/pose-estimation/components/pose-routes";
import { RealModeOnly } from "@/features/rehab/demo-only";

export const metadata: Metadata = { title: "실시간 자세 인식" };

/** STEP 08: 담당 환자 실시간 자세 인식·좌표 기록(환자 동의 필요, 실제 로그인 모드 전용) */
export default function TherapistPatientPosePage() {
  return (
    <>
      <PageHeader title="실시간 자세 인식" breadcrumb={[{ label: "담당 환자", href: "/therapist/patients" }, { label: "실시간 자세 인식" }]} />
      <ModeSwitch demo={<RealModeOnly feature="실시간 자세 인식" />} auth={<TherapistPoseRoute />} />
    </>
  );
}
