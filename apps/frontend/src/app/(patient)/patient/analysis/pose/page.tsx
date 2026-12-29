import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { ModeSwitch } from "@/components/layout/shell-mode";
import { PatientPoseRoute } from "@/features/pose-estimation/components/pose-routes";
import { RealModeOnly } from "@/features/rehab/demo-only";

export const metadata: Metadata = { title: "실시간 자세 인식" };

/** STEP 08: 브라우저 MediaPipe 실시간 자세 인식 + 좌표 기록(실제 로그인 모드 전용 — 시연 모드에서 가짜 좌표를 보여 주지 않음) */
export default function PatientPosePage() {
  return (
    <>
      <PageHeader title="실시간 자세 인식" description="카메라 영상에서 33개 관절 위치를 인식합니다. 영상은 이 기기에서만 처리되며 서버로 전송되지 않습니다." />
      <ModeSwitch demo={<RealModeOnly feature="실시간 자세 인식" />} auth={<PatientPoseRoute />} />
    </>
  );
}
