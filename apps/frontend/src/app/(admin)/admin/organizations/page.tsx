import { ModeSwitch } from "@/components/layout/shell-mode";
import { PendingFeature } from "@/features/rehab/pending-feature";
import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { DemoBadge } from "@/components/ui/demo-notice";
import { repositories } from "@/repositories";
import { formatDate } from "@/utils/format";

export const metadata: Metadata = { title: "기관 관리" };

async function DemoOrganizationsPage() {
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

/** 시연 모드: STEP 04 가상 화면 · 실제 인증 모드: 개발 예정 안내(가상 결과 미표시) */
export default function OrganizationsPage() {
  return <ModeSwitch demo={<DemoOrganizationsPage />} auth={<><PageHeader title="기관 관리" /><PendingFeature title="기관 관리" step="향후 단계" description="플랫폼 수준의 기관 등록·관리는 아직 구현되지 않았습니다. 현재 기관 정보·구성원은 운영 요약과 사용자 관리에서 확인합니다." links={[{"href":"/admin","label":"운영 요약"},{"href":"/admin/users","label":"사용자 관리"}]} /></>} />;
}
