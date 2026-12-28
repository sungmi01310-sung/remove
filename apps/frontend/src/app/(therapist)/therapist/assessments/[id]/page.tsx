import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { DemoBadge } from "@/components/ui/demo-notice";
import { PostureResultView } from "@/features/posture/posture-result-view";
import { demoPostureAssessments } from "@/mocks/assessments";
import { repositories } from "@/repositories";

export const metadata: Metadata = { title: "측정 상세" };

export function generateStaticParams() {
  return demoPostureAssessments.map((a) => ({ id: a.id }));
}

export default async function TherapistAssessmentDetail({ params }: PageProps<"/therapist/assessments/[id]">) {
  const { id } = await params;
  const a = await repositories.assessments.getPosture(id);
  if (!a) notFound();
  const [patient, all] = await Promise.all([repositories.patients.get(a.patientId), repositories.assessments.listPosture(a.patientId)]);
  const prev = all.filter((x) => x.captureDirection === a.captureDirection && x.capturedAt < a.capturedAt).sort((x, y) => y.capturedAt.localeCompare(x.capturedAt))[0];
  return (
    <>
      <PageHeader title={`${patient?.displayName ?? ""} 자세 측정`} breadcrumb={[{ label: "초기 측정", href: "/therapist/assessments" }, { label: patient?.patientCode ?? "측정" }]} badges={<DemoBadge />} />
      <PostureResultView assessment={a} previous={prev} />
    </>
  );
}
