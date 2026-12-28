import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { DemoBadge } from "@/components/ui/demo-notice";
import { ConsultationWorkspace } from "@/features/speech/consultation-workspace";
import { demoConsultations } from "@/mocks/consultations";
import { repositories } from "@/repositories";

export const metadata: Metadata = { title: "상담 기록" };

export function generateStaticParams() {
  return demoConsultations.map((c) => ({ id: c.id }));
}

export default async function ConsultationPage({ params }: PageProps<"/therapist/consultations/[id]">) {
  const { id } = await params;
  const c = await repositories.consultations.get(id);
  if (!c) notFound();
  const note = await repositories.consultations.getNoteByConsultation(id);
  return (
    <>
      <PageHeader title="AI 상담 기록" description={`${c.patientName} · ${c.sessionCode}`} breadcrumb={[{ label: "상담 관리", href: "/therapist/consultations" }, { label: c.sessionCode }]} badges={<DemoBadge />} />
      <ConsultationWorkspace consultation={c} note={note} />
    </>
  );
}
