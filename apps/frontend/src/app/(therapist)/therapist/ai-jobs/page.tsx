import type { Metadata } from "next";
import { ModeSwitch } from "@/components/layout/shell-mode";
import { PageHeader } from "@/components/layout/page-header";
import { AiPipelinePanel } from "@/features/ai-pipeline/ai-pipeline-panel";
import { RealModeOnly } from "@/features/rehab/demo-only";

export const metadata: Metadata = { title: "AI 작업 상태" };

/** STEP 07: 실제 인증 모드 전용(시연 모드는 가상 결과를 만들지 않고 안내만 표시) */
export default function TherapistAiJobsPage() {
  return (
    <>
      <PageHeader title="AI 작업 상태" description="비동기 AI 작업 요청·상태·취소·결과 (개발·테스트 연결 점검)" />
      <ModeSwitch demo={<RealModeOnly feature="AI 작업 상태" />} auth={<AiPipelinePanel />} />
    </>
  );
}
