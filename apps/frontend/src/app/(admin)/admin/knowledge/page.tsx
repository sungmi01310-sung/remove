import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { ModeSwitch } from "@/components/layout/shell-mode";
import { KnowledgeOps } from "@/features/admin/knowledge-ops";
import { RealModeOnly } from "@/features/rehab/demo-only";

export const metadata: Metadata = { title: "지식 검색 운영" };

export default function AdminKnowledgePage() {
  return (
    <>
      <PageHeader title="지식 검색 운영" description="문서 처리와 검색 상태, 모델, 권한을 관리합니다. 문서 본문과 질문, 답변은 표시하지 않습니다." />
      <ModeSwitch demo={<RealModeOnly feature="지식 검색 운영" />} auth={<KnowledgeOps />} />
    </>
  );
}
