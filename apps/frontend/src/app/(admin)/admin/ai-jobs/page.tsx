import { ModeSwitch } from "@/components/layout/shell-mode";
import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { DemoBadge } from "@/components/ui/demo-notice";
import { AIJobsTable } from "@/features/admin/ai-jobs-table";
import { AiPipelinePanel } from "@/features/ai-pipeline/ai-pipeline-panel";
import { repositories } from "@/repositories";

export const metadata: Metadata = { title: "AI 작업 모니터링" };

async function DemoAIJobsPage() {
  const jobs = await repositories.admin.aiJobs();
  return (
    <>
      <PageHeader title="AI 작업 모니터링" description="비동기 AI 작업(AIJob)의 상태입니다. 실패한 작업은 실패 상태 그대로 표시합니다." badges={<DemoBadge />} />
      <AIJobsTable jobs={jobs} />
    </>
  );
}

/** 시연 모드: STEP 04 가상 화면 · 실제 인증 모드: STEP 07 비동기 파이프라인(실제 API·폴링) */
export default function AIJobsPage() {
  return (
    <ModeSwitch
      demo={<DemoAIJobsPage />}
      auth={
        <>
          <PageHeader title="AI 작업 모니터링" description="비동기 AI 작업 요청·상태·취소·결과 (개발·테스트 연결 점검)" />
          <AiPipelinePanel />
        </>
      }
    />
  );
}
