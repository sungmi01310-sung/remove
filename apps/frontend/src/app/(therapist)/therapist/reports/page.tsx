import { ModeSwitch } from "@/components/layout/shell-mode";
import { PendingFeature } from "@/features/rehab/pending-feature";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { DemoBadge } from "@/components/ui/demo-notice";
import { StatusBadge } from "@/components/ui/status-badge";
import { repositories } from "@/repositories";
import { formatDate, formatDateTime } from "@/utils/format";

export const metadata: Metadata = { title: "분석 리포트" };

async function DemoTherapistReportsPage() {
  const list = await repositories.reports.list();
  return (
    <>
      <PageHeader title="분석 리포트" description="측정·운동·보행·상담 기록을 기간별로 묶은 리포트입니다. 치료사 승인 후 환자에게 공개됩니다." badges={<DemoBadge />} />
      <div role="region" aria-label="리포트 표" tabIndex={0} className="overflow-x-auto rounded-lg border border-line bg-surface">
        <table className="w-full min-w-[720px] text-left text-sm">
          <caption className="sr-only">리포트 목록</caption>
          <thead className="bg-canvas text-[13px] text-ink-2"><tr><th scope="col" className="px-4 py-2.5">리포트</th><th scope="col" className="px-4 py-2.5">환자</th><th scope="col" className="px-4 py-2.5">기간</th><th scope="col" className="px-4 py-2.5">작성</th><th scope="col" className="px-4 py-2.5">상태</th></tr></thead>
          <tbody className="divide-y divide-line">
            {list.map((r) => (
              <tr key={r.id}>
                <td className="px-4 py-3"><Link href={`/therapist/reports/${r.id}`} className="font-semibold text-primary hover:underline">{r.title}</Link></td>
                <td className="px-4 py-3"><span className="font-mono text-[12.5px]">{r.patientCode}</span> {r.patientName}</td>
                <td className="tabular px-4 py-3 text-ink-2">{formatDate(r.periodStart)} ~ {formatDate(r.periodEnd)}</td>
                <td className="tabular px-4 py-3 text-ink-2">{formatDateTime(r.createdAt)}</td>
                <td className="px-4 py-3"><StatusBadge kind="report" status={r.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** 시연 모드: STEP 04 가상 화면 · 실제 인증 모드: 개발 예정 안내(가상 결과 미표시) */
export default function TherapistReportsPage() {
  return <ModeSwitch demo={<DemoTherapistReportsPage />} auth={<><PageHeader title="AI 분석 리포트" /><PendingFeature title="AI 분석 리포트" step="STEP 19" description="분석 리포트·PDF는 아직 구현되지 않았습니다." /></>} />;
}
