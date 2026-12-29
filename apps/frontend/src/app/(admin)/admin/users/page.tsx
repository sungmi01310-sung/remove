import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { DemoBadge } from "@/components/ui/demo-notice";
import { ModeSwitch } from "@/components/layout/shell-mode";
import { IntegrationPending } from "@/components/ui/integration-pending";
import { AdminMembers } from "@/features/admin/admin-members";
import { repositories } from "@/repositories";
import { formatDateTime } from "@/utils/format";

export const metadata: Metadata = { title: "사용자 관리" };
const ROLE = { PATIENT: "환자", THERAPIST: "치료사", ADMIN: "관리자" } as const;
const ST = { ACTIVE: { l: "활성", t: "success" }, INACTIVE: { l: "비활성", t: "neutral" }, SUSPENDED: { l: "정지", t: "danger" } } as const;

export default async function UsersPage() {
  const users = await repositories.admin.users();
  return (
    <ModeSwitch
      auth={
        <>
          <PageHeader title="사용자 관리" description="소속 기관의 구성원과 치료사 초대를 관리합니다(실제 데이터)." />
          <AdminMembers />
        </>
      }
      demo={
    <>
      <PageHeader title="사용자 관리" description="계정 메타데이터만 표시합니다. 이메일은 예약 도메인(example.test)의 시연 주소입니다." badges={<DemoBadge />} />
      <div role="region" aria-label="사용자 표" tabIndex={0} className="overflow-x-auto rounded-lg border border-line bg-surface">
        <table className="w-full min-w-[820px] text-left text-sm">
          <caption className="sr-only">사용자 목록</caption>
          <thead className="bg-canvas text-[13px] text-ink-2"><tr><th scope="col" className="px-4 py-2.5">이름</th><th scope="col" className="px-4 py-2.5">이메일</th><th scope="col" className="px-4 py-2.5">역할</th><th scope="col" className="px-4 py-2.5">기관</th><th scope="col" className="px-4 py-2.5">상태</th><th scope="col" className="px-4 py-2.5">최근 로그인</th></tr></thead>
          <tbody className="divide-y divide-line">
            {users.map((u) => (
              <tr key={u.id}>
                <td className="px-4 py-3 font-medium">{u.displayName}</td>
                <td className="px-4 py-3 font-mono text-[12.5px] text-ink-2">{u.email}</td>
                <td className="px-4 py-3">{ROLE[u.role]}</td>
                <td className="px-4 py-3 text-ink-2">{u.organizationName}</td>
                <td className="px-4 py-3"><Badge tone={ST[u.status].t}>{ST[u.status].l}</Badge></td>
                <td className="tabular px-4 py-3 text-ink-2">{u.lastLoginAt ? formatDateTime(u.lastLoginAt) : "기록 없음"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <IntegrationPending className="mt-5" title="초대·비활성화" step="실제 로그인">관리자 계정으로 로그인하면 실제 구성원 관리와 치료사 초대를 사용할 수 있습니다.</IntegrationPending>
    </>
      }
    />
  );
}
