import { ModeSwitch } from "@/components/layout/shell-mode";
import { PendingFeature } from "@/features/rehab/pending-feature";
import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { DemoBadge } from "@/components/ui/demo-notice";
import { PendingBadge } from "@/components/ui/integration-pending";
import { Panel } from "@/components/ui/panel";
import { KnowledgeAssistant } from "@/features/knowledge/knowledge-assistant";
import { repositories } from "@/repositories";
import { formatDate } from "@/utils/format";

export const metadata: Metadata = { title: "지식 자료" };
const AUD = { THERAPIST: "치료사", PATIENT: "환자", ALL: "전체" } as const;

async function DemoKnowledgePage() {
  const [threads, documents] = await Promise.all([repositories.knowledge.threads(), repositories.knowledge.documents()]);
  return (
    <>
      <PageHeader title="지식 자료" description="승인된 재활 자료에서 근거를 찾아 답하는 검색 도구입니다. 진단·처방 질문은 제한됩니다." badges={<DemoBadge label="시연 응답" />} />
      <KnowledgeAssistant audience="THERAPIST" threads={threads} documents={documents} />
      <Panel className="mt-6" title="자료 관리" description="문서 업로드·색인(KNOWLEDGE_INDEXING)은 STEP 16에서 연결됩니다." action={<PendingBadge step="STEP 16" />}>
        <div className="overflow-x-auto" role="region" aria-label="지식 문서 표" tabIndex={0}>
          <table className="w-full min-w-[640px] text-left text-sm">
            <caption className="sr-only">지식 문서 목록</caption>
            <thead className="text-[12.5px] text-ink-2"><tr className="border-b border-line"><th scope="col" className="py-2">문서</th><th scope="col" className="py-2">버전</th><th scope="col" className="py-2">대상</th><th scope="col" className="py-2">상태</th><th scope="col" className="py-2">수정</th></tr></thead>
            <tbody className="divide-y divide-line">
              {documents.map((d) => (
                <tr key={d.id}>
                  <td className="py-2.5 font-medium text-ink">{d.title}</td>
                  <td className="py-2.5 font-mono text-[12.5px]">{d.version}</td>
                  <td className="py-2.5">{AUD[d.audience]}</td>
                  <td className="py-2.5"><Badge tone={d.status === "APPROVED" ? "success" : "neutral"}>{d.status === "APPROVED" ? "승인" : "초안 (검색 제외)"}</Badge></td>
                  <td className="tabular py-2.5 text-ink-2">{formatDate(d.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </>
  );
}

/** 시연 모드: STEP 04 가상 화면 · 실제 인증 모드: 개발 예정 안내(가상 결과 미표시) */
export default function KnowledgePage() {
  return <ModeSwitch demo={<DemoKnowledgePage />} auth={<><PageHeader title="지식 자료(RAG)" /><PendingFeature title="지식 자료(RAG)" step="STEP 16" description="지식 문서 업로드·색인·검색은 아직 연결되지 않았습니다." /></>} />;
}
