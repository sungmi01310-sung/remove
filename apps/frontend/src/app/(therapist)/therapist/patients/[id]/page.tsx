import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { ButtonLink } from "@/components/ui/button";
import { DemoBadge } from "@/components/ui/demo-notice";
import { StatusBadge } from "@/components/ui/status-badge";
import { PatientDemoNotice, PatientDetailTabs } from "@/features/therapist/patient-detail-tabs";
import { demoPatients } from "@/mocks/patients";
import { repositories } from "@/repositories";
import { formatDate } from "@/utils/format";

export const metadata: Metadata = { title: "환자 상세" };

export function generateStaticParams() {
  return demoPatients.map((p) => ({ id: p.id }));
}

export default async function PatientDetailPage({ params }: PageProps<"/therapist/patients/[id]">) {
  const { id } = await params;
  const r = repositories;
  const patient = await r.patients.get(id);
  if (!patient) notFound();
  const [posture, sessions, gait, consultations, notes, plans, reports, schedules, feedback, templates] = await Promise.all([
    r.assessments.listPosture(id), r.motion.listSessions(id), r.gait.list(id), r.consultations.list(), r.consultations.listNotes(), r.plans.list({ patientId: id }), r.reports.list(id), r.schedules.list({ patientId: id }), r.schedules.feedback(id), r.plans.listTemplates(),
  ]);
  return (
    <>
      <PageHeader
        title={patient.displayName}
        breadcrumb={[{ label: "환자 관리", href: "/therapist/patients" }, { label: patient.patientCode }]}
        badges={<><DemoBadge />{patient.planStatus ? <StatusBadge kind="plan" status={patient.planStatus} /> : null}</>}
        actions={<><ButtonLink href={`/therapist/plans/new?patient=${patient.id}`} variant="secondary" size="sm">계획 등록</ButtonLink><ButtonLink href="/therapist/consultations" size="sm">상담 기록</ButtonLink></>}
      />
      <dl className="-mt-2 mb-6 grid gap-4 rounded-lg border border-line bg-surface p-5 text-sm sm:grid-cols-3 lg:grid-cols-6">
        <div><dt className="text-ink-2">환자 코드 (가상)</dt><dd className="font-mono font-semibold text-ink">{patient.patientCode}</dd></div>
        <div><dt className="text-ink-2">가명</dt><dd className="font-semibold text-ink">{patient.displayName}</dd></div>
        <div><dt className="text-ink-2">출생연도</dt><dd className="tabular text-ink">{patient.birthYear ?? "미입력"}</dd></div>
        <div><dt className="text-ink-2">등록일</dt><dd className="tabular text-ink">{formatDate(patient.registeredAt)}</dd></div>
        <div><dt className="text-ink-2">담당 치료사</dt><dd className="text-ink">{patient.therapistName}</dd></div>
        <div><dt className="text-ink-2">프로그램</dt><dd className="text-ink">{patient.programArea}</dd></div>
      </dl>
      <div className="mb-5"><PatientDemoNotice /></div>
      <PatientDetailTabs
        patient={patient}
        posture={posture}
        sessions={sessions}
        gait={gait}
        consultations={consultations.filter((c) => c.patientId === id)}
        notes={notes.filter((n) => n.patientId === id)}
        plans={plans}
        reports={reports}
        schedules={schedules}
        feedback={feedback}
        templates={templates}
      />
    </>
  );
}
