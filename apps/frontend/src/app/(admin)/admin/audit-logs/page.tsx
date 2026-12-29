import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { ModeSwitch } from "@/components/layout/shell-mode";
import { DemoBadge } from "@/components/ui/demo-notice";
import { AdminAuditLogs } from "@/features/admin/admin-members";
import { repositories } from "@/repositories";
import { formatDateTime } from "@/utils/format";

export const metadata: Metadata = { title: "감사 로그" };

export default async function AuditLogsPage() {
  const logs = await repositories.admin.auditLogs();
  return (
    <ModeSwitch
      auth={
        <>
          <PageHeader title="감사 로그" description="소속 기관의 최근 100건(실제 데이터). 비밀번호·토큰·임상 정보는 기록하지 않습니다." />
          <AdminAuditLogs />
        </>
      }
      demo={
    <>
      <PageHeader title="감사 로그" description="추가 전용(append-only) 로그입니다. DB 트리거가 수정·삭제를 막습니다(docs/05)." badges={<DemoBadge />} />
      <div role="region" aria-label="감사 로그 표" tabIndex={0} className="overflow-x-auto rounded-lg border border-line bg-surface">
        <table className="w-full min-w-[860px] text-left text-sm">
          <caption className="sr-only">감사 로그</caption>
          <thead className="bg-canvas text-[13px] text-ink-2"><tr><th scope="col" className="px-4 py-2.5">시각</th><th scope="col" className="px-4 py-2.5">행위자</th><th scope="col" className="px-4 py-2.5">역할</th><th scope="col" className="px-4 py-2.5">행위</th><th scope="col" className="px-4 py-2.5">대상</th><th scope="col" className="px-4 py-2.5">결과</th></tr></thead>
          <tbody className="divide-y divide-line font-mono text-[12.5px]">
            {logs.map((l) => (
              <tr key={l.id} className={l.result === "DENIED" ? "bg-danger-50/50" : undefined}>
                <td className="tabular px-4 py-2.5">{formatDateTime(l.at)}</td>
                <td className="px-4 py-2.5 font-sans text-sm">{l.actor}</td>
                <td className="px-4 py-2.5">{l.actorRole}</td>
                <td className="px-4 py-2.5">{l.action}</td>
                <td className="px-4 py-2.5">{l.resourceType}:{l.resourceId}</td>
                <td className={`px-4 py-2.5 ${l.result === "DENIED" ? "font-bold text-danger" : "text-success"}`}>{l.result === "DENIED" ? "× DENIED" : "✓ SUCCESS"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
      }
    />
  );
}
