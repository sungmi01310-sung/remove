import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { DemoBadge } from "@/components/ui/demo-notice";
import { ConsultationWorkspace } from "@/features/speech/consultation-workspace";
import { demoTherapyNotes } from "@/mocks/therapy-notes";
import { repositories } from "@/repositories";

export const metadata: Metadata = { title: "치료 일지 검토" };

export function generateStaticParams() {
  return demoTherapyNotes.map((n) => ({ id: n.id }));
}

export default async function NotePage({ params }: PageProps<"/therapist/notes/[id]">) {
  const { id } = await params;
  const note = await repositories.consultations.getNote(id);
  if (!note || !note.consultationId) notFound();
  const c = await repositories.consultations.get(note.consultationId);
  if (!c) notFound();
  return (
    <>
      <PageHeader title="AI 치료 일지 검토" description={`${note.patientName} · ${c.sessionCode}`} breadcrumb={[{ label: "AI 치료 일지", href: "/therapist/notes" }, { label: `${note.patientName} v${note.version}` }]} badges={<DemoBadge />} />
      <ConsultationWorkspace consultation={c} note={note} />
    </>
  );
}
