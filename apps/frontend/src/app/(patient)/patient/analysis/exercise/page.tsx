import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { ModeSwitch } from "@/components/layout/shell-mode";
import { PatientExerciseRoute } from "@/features/pose-estimation/components/pose-routes";
import { RealModeOnly } from "@/features/rehab/demo-only";

export const metadata: Metadata = { title: "운동 동작 분석" };

/** STEP 10: 재활 운동 촬영(관절 좌표 기록) + 치료사가 공개한 동작 분석 결과(실제 로그인 모드 전용 — 시연 모드에서 가짜 결과를 보여 주지 않음) */
export default function PatientExercisePage() {
  return (
    <>
      <PageHeader title="운동 동작 분석" description="운동하는 모습의 관절 좌표를 기록하면 치료사가 관절 각도·반복 인식 결과를 확인합니다. 영상은 이 기기에서만 처리되며 서버로 전송되지 않습니다." />
      <ModeSwitch demo={<RealModeOnly feature="운동 동작 분석" />} auth={<PatientExerciseRoute />} />
    </>
  );
}
