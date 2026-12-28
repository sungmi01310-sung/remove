import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { DemoBadge } from "@/components/ui/demo-notice";
import { PostureWorkspace } from "@/features/posture/posture-workspace";
import { DEMO_PATIENT } from "@/mocks/patients";
import { repositories } from "@/repositories";

export const metadata: Metadata = { title: "AI 자세 분석" };

export default async function NewAssessmentPage() {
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
