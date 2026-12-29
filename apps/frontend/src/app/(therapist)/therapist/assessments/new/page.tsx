import { ModeSwitch } from "@/components/layout/shell-mode";
import { PendingFeature } from "@/features/rehab/pending-feature";
import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { DemoBadge } from "@/components/ui/demo-notice";
import { PostureWorkspace } from "@/features/posture/posture-workspace";
import { DEMO_PATIENT } from "@/mocks/patients";
import { repositories } from "@/repositories";

export const metadata: Metadata = { title: "새 자세 측정" };

async function DemoTherapistNewAssessment() {
  const list = (await repositories.assessments.listPosture(DEMO_PATIENT.id)).sort((a, b) => b.capturedAt.localeCompare(a.capturedAt));
  const latest = (d: "FRONT" | "SIDE" | "BACK") => list.find((a) => a.captureDirection === d);
  return (
    <>
      <PageHeader title="새 자세 측정" description={`대상: ${DEMO_PATIENT.patientCode} ${DEMO_PATIENT.displayName} (시연)`} breadcrumb={[{ label: "초기 측정", href: "/therapist/assessments" }, { label: "새 측정" }]} badges={<DemoBadge label="시연: 카메라 미사용" />} />
      <PostureWorkspace results={{ FRONT: latest("FRONT"), SIDE: latest("SIDE"), BACK: latest("BACK") }} previous={list.filter((a) => a.captureDirection === "FRONT")[1]} />
    </>
  );
}

/** 시연 모드: STEP 04 가상 화면 · 실제 인증 모드: 개발 예정 안내(가상 결과 미표시) */
export default function TherapistNewAssessment() {
  return <ModeSwitch demo={<DemoTherapistNewAssessment />} auth={<><PageHeader title="AI 자세 측정" /><PendingFeature title="AI 자세 측정" step="STEP 08~09" description="AI 자세 측정은 아직 연결되지 않았습니다." links={[{"href":"/therapist/patients","label":"담당 환자"}]} /></>} />;
}
