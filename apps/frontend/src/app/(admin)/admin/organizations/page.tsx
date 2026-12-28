import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { DemoBadge } from "@/components/ui/demo-notice";
import { repositories } from "@/repositories";
import { formatDate } from "@/utils/format";

export const metadata: Metadata = { title: "기관 관리" };

export default async function OrganizationsPage() {
  const orgs = await repositories.admin.organizations();
  return (
    <>
      <PageHeader title="기관 관리" description="기관(테넌트) 목록입니다. 기관 간 데이터는 DB 복합 외래키로 분리됩니다." badges={<DemoBadge />} />
      <div role="region" aria-label="기관 표" tabIndex={0} className="overflow-x-auto rounded-lg border border-line bg-surface">
        <table className="w-full min-w-[640px] text-left text-sm">
          <caption className="sr-only">기관 목록</caption>
          <thead className="bg-canvas text-[13px] text-ink-2"><tr><th scope="col" className="px-4 py-2.5">기관명</th><th scope="col" className="px-4 py-2.5">구분</th><th scope="col" className="px-4 py-2.5 text-right">구성원</th><th scope="col" className="px-4 py-2.5 text-right">환자</th><th scope="col" className="px-4 py-2.5">등록일</th></tr></thead>
          <tbody className="divide-y divide-line">
            {orgs.map((o) => (
              <tr key={o.id}>
                <td className="px-4 py-3 font-semibold">{o.name}</td>
                <td className="px-4 py-3">{o.isDemo ? <Badge tone="demo">시연 기관</Badge> : <Badge>운영</Badge>}</td>
                <td className="tabular px-4 py-3 text-right">{o.memberCount}</td>
                <td className="tabular px-4 py-3 text-right">{o.patientCount}</td>
                <td className="tabular px-4 py-3 text-ink-2">{formatDate(o.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
