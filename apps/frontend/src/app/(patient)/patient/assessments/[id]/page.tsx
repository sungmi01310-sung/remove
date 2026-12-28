import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { DemoBadge } from "@/components/ui/demo-notice";
import { PostureResultView } from "@/features/posture/posture-result-view";
import { demoPostureAssessments } from "@/mocks/assessments";
import { DEMO_PATIENT } from "@/mocks/patients";
import { repositories } from "@/repositories";

export const metadata: Metadata = { title: "자세 측정 결과" };

export function generateStaticParams() {
  return demoPostureAssessments.filter((a) => a.patientId === DEMO_PATIENT.id).map((a) => ({ id: a.id }));
}

export default async function AssessmentDetailPage({ params }: PageProps<"/patient/assessments/[id]">) {
  const { id } = await params;
  const a = await repositories.assessments.getPosture(id);
  if (!a || a.patientId !== DEMO_PATIENT.id) notFound();
  const same = (await repositories.assessments.listPosture(a.patientId)).filter((x) => x.captureDirection === a.captureDirection && x.capturedAt < a.capturedAt).sort((x, y) => y.capturedAt.localeCompare(x.capturedAt));
  return (
    <>
      <PageHeader title="자세 측정 결과" breadcrumb={[{ label: "측정 기록", href: "/patient/assessments" }, { label: "결과" }]} badges={<DemoBadge />} />
      <PostureResultView assessment={a} previous={same[0]} />
    </>
  );
}
