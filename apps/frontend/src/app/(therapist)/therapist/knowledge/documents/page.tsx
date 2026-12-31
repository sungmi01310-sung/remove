import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { ModeSwitch } from "@/components/layout/shell-mode";
import { KnowledgeDocuments } from "@/features/knowledge/knowledge-documents";
import { RealModeOnly } from "@/features/rehab/demo-only";

export const metadata: Metadata = { title: "지식 문서 관리" };

export default function KnowledgeDocumentsPage() {
  return (
    <>
      <PageHeader title="지식 문서 관리" description="검색에 쓰는 문서와 버전, 공개 상태를 관리합니다." breadcrumb={[{ label: "AI 지식 검색", href: "/therapist/knowledge" }, { label: "문서 관리" }]} />
      <ModeSwitch demo={<RealModeOnly feature="지식 문서 관리" />} auth={<KnowledgeDocuments />} />
    </>
  );
}
