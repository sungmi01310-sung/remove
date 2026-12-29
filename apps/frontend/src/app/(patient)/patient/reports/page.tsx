import { ModeSwitch } from "@/components/layout/shell-mode";
import { PendingFeature } from "@/features/rehab/pending-feature";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { DemoBadge } from "@/components/ui/demo-notice";
import { StatusBadge } from "@/components/ui/status-badge";
import { DEMO_PATIENT } from "@/mocks/patients";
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

/** 시연 모드: STEP 04 가상 화면 · 실제 인증 모드: 개발 예정 안내(가상 결과 미표시) */
export default function PatientReportsPage() {
  return <ModeSwitch demo={<DemoPatientReportsPage />} auth={<><PageHeader title="AI 분석 리포트" /><PendingFeature title="AI 분석 리포트" step="STEP 19" description="분석 리포트·PDF는 아직 구현되지 않았습니다." links={[{"href":"/patient/progress","label":"재활 활동 기록"}]} /></>} />;
}
