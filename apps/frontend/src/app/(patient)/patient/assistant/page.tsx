import { ModeSwitch } from "@/components/layout/shell-mode";
import { PendingFeature } from "@/features/rehab/pending-feature";
import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { DemoBadge } from "@/components/ui/demo-notice";
import { KnowledgeAssistant } from "@/features/knowledge/knowledge-assistant";
import { repositories } from "@/repositories";

export const metadata: Metadata = { title: "AI 정보 검색" };

async function DemoAssistantPage() {
  const [threads, documents] = await Promise.all([repositories.knowledge.threads(), repositories.knowledge.documents()]);
  return (
    <>
      <PageHeader title="AI 정보 검색" description="치료사가 승인한 운동 안내 자료와 내 계획 정보에서 답을 찾습니다." badges={<DemoBadge label="시연 응답" />} />
      <KnowledgeAssistant audience="PATIENT" threads={threads} documents={documents} />
    </>
  );
}

/** 시연 모드: STEP 04 가상 화면 · 실제 인증 모드: 개발 예정 안내(가상 결과 미표시) */
export default function AssistantPage() {
  return <ModeSwitch demo={<DemoAssistantPage />} auth={<><PageHeader title="AI 재활 정보 검색" /><PendingFeature title="AI 재활 정보 검색" step="미정" description="지식 검색은 지금 치료사에게만 제공합니다. 환자용 검색은 아직 연결되지 않았습니다." /></>} />;
}
