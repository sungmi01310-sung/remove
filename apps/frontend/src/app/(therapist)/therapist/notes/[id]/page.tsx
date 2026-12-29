import { ModeSwitch } from "@/components/layout/shell-mode";
import { PendingFeature } from "@/features/rehab/pending-feature";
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

async function DemoNotePage({ params }: PageProps<"/therapist/notes/[id]">) {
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

/** 시연 모드: STEP 04 가상 화면 · 실제 인증 모드: 개발 예정 안내(가상 결과 미표시) */
export default function NotePage(props: Parameters<typeof DemoNotePage>[0]) {
  return <ModeSwitch demo={<DemoNotePage {...props} />} auth={<><PageHeader title="AI 치료 일지" /><PendingFeature title="AI 치료 일지" step="STEP 15" description="LLM 기반 치료 기록 초안 생성은 아직 연결되지 않았습니다." /></>} />;
}
