import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { DemoBadge } from "@/components/ui/demo-notice";
import { ReportView } from "@/features/reports/report-view";
import { demoReports } from "@/mocks/reports";
import { repositories } from "@/repositories";

export const metadata: Metadata = { title: "리포트 상세" };

export function generateStaticParams() {
  return demoReports.map((r) => ({ id: r.id }));
}

export default async function TherapistReportPage({ params }: PageProps<"/therapist/reports/[id]">) {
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
