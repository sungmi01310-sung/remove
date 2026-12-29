import { ModeSwitch } from "@/components/layout/shell-mode";
import { PendingFeature } from "@/features/rehab/pending-feature";
import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { DemoBadge } from "@/components/ui/demo-notice";
import { PostureWorkspace } from "@/features/posture/posture-workspace";
import { DEMO_PATIENT } from "@/mocks/patients";
import { repositories } from "@/repositories";

export const metadata: Metadata = { title: "AI 자세 분석" };

async function DemoNewAssessmentPage() {
  const list = await repositories.assessments.listPosture(DEMO_PATIENT.id);
  const sorted = [...list].sort((a, b) => b.capturedAt.localeCompare(a.capturedAt));
  const latest = (dir: "FRONT" | "SIDE" | "BACK") => sorted.find((a) => a.captureDirection === dir);
  const fronts = sorted.filter((a) => a.captureDirection === "FRONT");
  return (
    <>
      <PageHeader title="AI 자세 분석" description="촬영 방향을 선택하고 카메라 앞에 서면 관절 위치로 자세 지표를 계산합니다." breadcrumb={[{ label: "측정 기록", href: "/patient/assessments" }, { label: "새 측정" }]} badges={<DemoBadge label="시연: 카메라 미사용" />} />
      <PostureWorkspace results={{ FRONT: latest("FRONT"), SIDE: latest("SIDE"), BACK: latest("BACK") }} previous={fronts[1]} />
    </>
  );
}

/** 시연 모드: STEP 04 가상 화면 · 실제 인증 모드: 개발 예정 안내(가상 결과 미표시) */
export default function NewAssessmentPage() {
  return <ModeSwitch demo={<DemoNewAssessmentPage />} auth={<><PageHeader title="AI 자세 분석" /><PendingFeature title="AI 자세 분석" step="STEP 08~09" description="MediaPipe 자세 추정과 자세 지표 계산은 아직 연결되지 않았습니다. 카메라를 사용하지 않습니다." /></>} />;
}
