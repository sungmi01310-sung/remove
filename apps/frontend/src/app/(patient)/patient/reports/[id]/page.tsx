import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { DemoBadge } from "@/components/ui/demo-notice";
import { ReportView } from "@/features/reports/report-view";
import { DEMO_PATIENT } from "@/mocks/patients";
import { demoReports } from "@/mocks/reports";
import { repositories } from "@/repositories";

export const metadata: Metadata = { title: "리포트" };

export function generateStaticParams() {
  return demoReports.filter((r) => r.patientId === DEMO_PATIENT.id).map((r) => ({ id: r.id }));
}

export default async function PatientReportPage({ params }: PageProps<"/patient/reports/[id]">) {
  const { id } = await params;
  const report = await repositories.reports.get(id);
  if (!report || report.patientId !== DEMO_PATIENT.id) notFound();
  const [sessions, gait] = await Promise.all([repositories.motion.listSessions(report.patientId), repositories.gait.list(report.patientId)]);
  return (
    <>
      <PageHeader title="분석 리포트" breadcrumb={[{ label: "분석 리포트", href: "/patient/reports" }, { label: report.title }]} badges={<DemoBadge />} />
      <ReportView report={report} sessions={sessions.filter((s) => report.sessionIds.includes(s.id))} gait={gait.filter((g) => report.gaitAssessmentIds.includes(g.assessmentId))} />
    </>
  );
}
