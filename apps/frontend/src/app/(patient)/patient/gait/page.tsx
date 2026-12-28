import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { DemoBadge } from "@/components/ui/demo-notice";
import { EmptyState } from "@/components/ui/empty-state";
import { GaitWorkspace } from "@/features/gait/gait-workspace";
import { DEMO_PATIENT } from "@/mocks/patients";
import { repositories } from "@/repositories";

export const metadata: Metadata = { title: "AI 보행 분석" };

export default async function PatientGaitPage() {
  const list = await repositories.gait.list(DEMO_PATIENT.id);
  return (
    <>
      <PageHeader title="AI 보행 분석" description="측면에서 촬영한 보행 영상으로 걸음 수와 보행 주기를 추정하고 이전 촬영과 비교합니다." badges={<DemoBadge />} />
      {list[0] ? <GaitWorkspace current={list[0]} previous={list[1]} /> : <EmptyState title="보행 측정 기록이 없습니다" />}
    </>
  );
}
