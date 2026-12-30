import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { ModeSwitch } from "@/components/layout/shell-mode";
import { TherapistLiveRoute } from "@/features/live-analysis/live-routes";
import { RealModeOnly } from "@/features/rehab/demo-only";

export const metadata: Metadata = { title: "실시간 운동 확인" };

/** STEP 13: 담당 환자의 실시간 잠정 운동 분석 확인(환자 동의 F 필요, 실제 로그인 모드 전용). 응급 감시 기능이 아니다 */
export default function TherapistPatientLivePage() {
  return (
    <>
      <PageHeader
        title="실시간 운동 확인"
        description="환자가 동의한 경우에만 기록 중인 운동의 관절 각도·반복을 실시간 잠정 값으로 확인합니다. 응급 상황 감시나 의료 감독 기능이 아닙니다."
        breadcrumb={[{ label: "담당 환자", href: "/therapist/patients" }, { label: "실시간 운동 확인" }]}
      />
      <ModeSwitch demo={<RealModeOnly feature="실시간 운동 확인" />} auth={<TherapistLiveRoute />} />
    </>
  );
}
