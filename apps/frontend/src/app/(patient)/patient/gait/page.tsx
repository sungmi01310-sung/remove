import { ModeSwitch } from "@/components/layout/shell-mode";
import { PatientGaitRoute } from "@/features/pose-estimation/components/pose-routes";
import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { DemoBadge } from "@/components/ui/demo-notice";
import { EmptyState } from "@/components/ui/empty-state";
import { GaitWorkspace } from "@/features/gait/gait-workspace";
import { DEMO_PATIENT } from "@/mocks/patients";
import { repositories } from "@/repositories";

export const metadata: Metadata = { title: "AI 보행 분석" };

async function DemoPatientGaitPage() {
  const list = await repositories.gait.list(DEMO_PATIENT.id);
  return (
    <>
      <PageHeader title="AI 보행 분석" description="측면에서 촬영한 보행 영상으로 걸음 수와 보행 주기를 추정하고 이전 촬영과 비교합니다." badges={<DemoBadge />} />
      {list[0] ? <GaitWorkspace current={list[0]} previous={list[1]} /> : <EmptyState title="보행 측정 기록이 없습니다" />}
    </>
  );
}

/** 시연 모드: STEP 04 가상 화면(변경 없음) · 실제 인증 모드: STEP 12 실제 보행 기록·공개 결과(가상 결과 미표시) */
export default function PatientGaitPage() {
  return <ModeSwitch demo={<DemoPatientGaitPage />} auth={<><PageHeader title="AI 보행 분석" description="측면에서 걷는 모습의 관절 좌표를 기록하면 치료사가 서버 보행 분석 결과를 검토해 공개합니다. 영상은 이 기기에서만 처리되며 서버로 전송되지 않습니다." /><PatientGaitRoute /></>} />;
}
