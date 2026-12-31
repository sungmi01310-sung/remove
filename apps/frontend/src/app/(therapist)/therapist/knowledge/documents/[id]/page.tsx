import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { ModeSwitch } from "@/components/layout/shell-mode";
import { KnowledgeDocumentDetail } from "@/features/knowledge/knowledge-document-detail";
import { RealModeOnly } from "@/features/rehab/demo-only";

export const metadata: Metadata = { title: "지식 문서" };

export default function KnowledgeDocumentPage() {
  return (
    <>
      <PageHeader
        title="지식 문서"
        breadcrumb={[{ label: "AI 지식 검색", href: "/therapist/knowledge" }, { label: "문서 관리", href: "/therapist/knowledge/documents" }, { label: "문서 상세" }]}
      />
      <ModeSwitch demo={<RealModeOnly feature="지식 문서 관리" />} auth={<KnowledgeDocumentDetail />} />
    </>
  );
}
