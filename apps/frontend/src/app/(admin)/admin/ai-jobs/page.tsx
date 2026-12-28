import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { DemoBadge } from "@/components/ui/demo-notice";
import { AIJobsTable } from "@/features/admin/ai-jobs-table";
import { repositories } from "@/repositories";

export const metadata: Metadata = { title: "AI 작업 모니터링" };

export default async function AIJobsPage() {
  const jobs = await repositories.admin.aiJobs();
  return (
    <>
      <PageHeader title="AI 작업 모니터링" description="비동기 AI 작업(AIJob)의 상태입니다. 실패한 작업은 실패 상태 그대로 표시합니다. 실제 큐(BullMQ) 연결은 STEP 13." badges={<DemoBadge />} />
      <AIJobsTable jobs={jobs} />
    </>
  );
}
