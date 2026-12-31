import { ModeSwitch } from "@/components/layout/shell-mode";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { DemoBadge } from "@/components/ui/demo-notice";
import { ReportView } from "@/features/reports/report-view";
import { demoReports } from "@/mocks/reports";
import { ReportDetailScreen } from "@/features/reports/report-screens";
import { repositories } from "@/repositories";

export const metadata: Metadata = { title: "리포트 상세" };

export function generateStaticParams() {
  return demoReports.map((r) => ({ id: r.id }));
}

async function DemoTherapistReportPage({ params }: PageProps<"/therapist/reports/[id]">) {
  const { id } = await params;
  const report = await repositories.reports.get(id);
  if (!report) notFound();
  const [sessions, gait] = await Promise.all([repositories.motion.listSessions(report.patientId), repositories.gait.list(report.patientId)]);
  return (
    <>
      <PageHeader title="리포트 상세" breadcrumb={[{ label: "분석 리포트", href: "/therapist/reports" }, { label: report.title }]} badges={<DemoBadge />} />
      <ReportView report={report} sessions={sessions.filter((s) => report.sessionIds.includes(s.id))} gait={gait.filter((g) => report.gaitAssessmentIds.includes(g.assessmentId))} />
    </>
  );
}

/** 시연 모드: STEP 04 가상 화면 · 실제 인증 모드: STEP 19 리포트 */
export default function TherapistReportPage(props: Parameters<typeof DemoTherapistReportPage>[0]) {
  return <ModeSwitch demo={<DemoTherapistReportPage {...props} />} auth={<><PageHeader title="리포트 상세" breadcrumb={[{ label: "분석 리포트", href: "/therapist/reports" }, { label: "상세" }]} /><ReportDetailScreen /></>} />;
}
