import { ModeSwitch } from "@/components/layout/shell-mode";
import { PendingFeature } from "@/features/rehab/pending-feature";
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

async function DemoConsultationPage({ params }: PageProps<"/therapist/consultations/[id]">) {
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

/** 시연 모드: STEP 04 가상 화면 · 실제 인증 모드: 개발 예정 안내(가상 결과 미표시) */
export default function ConsultationPage(props: Parameters<typeof DemoConsultationPage>[0]) {
  return <ModeSwitch demo={<DemoConsultationPage {...props} />} auth={<><PageHeader title="상담 상세" /><PendingFeature title="상담 상세" step="STEP 14~15" description="상담 녹음·전사는 아직 연결되지 않았습니다." /></>} />;
}
