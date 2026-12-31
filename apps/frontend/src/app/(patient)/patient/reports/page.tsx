import { ModeSwitch } from "@/components/layout/shell-mode";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { DemoBadge } from "@/components/ui/demo-notice";
import { StatusBadge } from "@/components/ui/status-badge";
import { DEMO_PATIENT } from "@/mocks/patients";
import { MyReports } from "@/features/reports/report-screens";
import { repositories } from "@/repositories";
import { formatDate } from "@/utils/format";

export const metadata: Metadata = { title: "분석 리포트" };

async function DemoPatientReportsPage() {
  const list = await repositories.reports.list(DEMO_PATIENT.id);
  return (
    <>
      <PageHeader title="분석 리포트" description="치료사가 검토한 측정·운동 기록 리포트입니다." badges={<DemoBadge />} />
      <ul className="flex flex-col gap-3">
        {list.map((r) => (
          <li key={r.id}>
            <Link href={`/patient/reports/${r.id}`} className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-surface p-5 hover:border-primary">
              <span className="text-[17px] font-bold text-navy">{r.title}</span>
              <span className="tabular text-[14px] text-ink-2">{formatDate(r.periodStart)} ~ {formatDate(r.periodEnd)}</span>
              <span className="ml-auto"><StatusBadge kind="report" status={r.status} /></span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

/** 시연 모드: STEP 04 가상 화면 · 실제 인증 모드: STEP 19 리포트 */
export default function PatientReportsPage() {
  return <ModeSwitch demo={<DemoPatientReportsPage />} auth={<><PageHeader title="분석 리포트" description="치료사가 확인하고 공개한 리포트입니다." /><MyReports /></>} />;
}
