import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { DemoBadge } from "@/components/ui/demo-notice";
import { KnowledgeAssistant } from "@/features/knowledge/knowledge-assistant";
import { repositories } from "@/repositories";

export const metadata: Metadata = { title: "AI 정보 검색" };

export default async function AssistantPage() {
  const [threads, documents] = await Promise.all([repositories.knowledge.threads(), repositories.knowledge.documents()]);
  return (
    <>
      <PageHeader title="AI 정보 검색" description="치료사가 승인한 운동 안내 자료와 내 계획 정보에서 답을 찾습니다." badges={<DemoBadge label="시연 응답" />} />
      <KnowledgeAssistant audience="PATIENT" threads={threads} documents={documents} />
    </>
  );
}
