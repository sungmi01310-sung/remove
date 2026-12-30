import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { ModeSwitch } from "@/components/layout/shell-mode";
import { PatientClassifyRoute } from "@/features/pose-estimation/components/pose-routes";
import { RealModeOnly } from "@/features/rehab/demo-only";

export const metadata: Metadata = { title: "AI 운동 인식" };

/** STEP 11: 운동을 고르지 않고 기록 → 치료사가 AI 운동 종류 추정 결과를 확인·공개(실제 로그인 모드 전용 — 가짜 결과 미표시) */
export default function PatientClassifyPage() {
  return (
    <>
      <PageHeader title="AI 운동 인식" description="운동하는 모습의 관절 좌표를 기록하면 치료사가 AI가 추정한 운동 종류를 확인합니다. 영상은 이 기기에서만 처리되며 서버로 전송되지 않습니다." />
      <ModeSwitch demo={<RealModeOnly feature="AI 운동 인식" />} auth={<PatientClassifyRoute />} />
    </>
  );
}
