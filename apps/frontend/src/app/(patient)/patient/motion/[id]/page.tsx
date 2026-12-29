import { ModeSwitch } from "@/components/layout/shell-mode";
import { PendingFeature } from "@/features/rehab/pending-feature";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { DemoBadge } from "@/components/ui/demo-notice";
import { MotionWorkspace } from "@/features/motion/motion-workspace";
import { DEMO_PATIENT } from "@/mocks/patients";
import { demoExerciseTemplates, demoRehabPlans } from "@/mocks/rehab-plans";
import { repositories } from "@/repositories";

export const metadata: Metadata = { title: "AI 운동 분석" };

export function generateStaticParams() {
  return demoRehabPlans
    .filter((p) => p.patientId === DEMO_PATIENT.id && p.status === "ACTIVE")
    .flatMap((p) => p.items.filter((i) => demoExerciseTemplates.find((t) => t.id === i.exerciseTemplateId)?.analysisType === "REPETITION_COUNT").map((i) => ({ id: i.id })));
}

async function DemoMotionPage({ params }: PageProps<"/patient/motion/[id]">) {
  const { id } = await params;
  const [plans, templates] = await Promise.all([repositories.plans.list({ patientId: DEMO_PATIENT.id }), repositories.plans.listTemplates()]);
  const plan = plans.find((p) => p.items.some((i) => i.id === id));
  const item = plan?.items.find((i) => i.id === id);
  const template = templates.find((t) => t.id === item?.exerciseTemplateId);
  if (!plan || !item || !template || template.analysisType !== "REPETITION_COUNT") notFound();
  return (
    <>
      <PageHeader title="AI 운동 분석" description="치료사가 지정한 운동을 수행하며 횟수와 관절 각도를 기록합니다." breadcrumb={[{ label: "나의 재활 운동", href: "/patient/exercises" }, { label: template.name }]} badges={<DemoBadge label="시연: 가상 시계열 재생" />} />
      <MotionWorkspace plan={plan} item={item} template={template} />
    </>
  );
}

/** 시연 모드: STEP 04 가상 화면 · 실제 인증 모드: 개발 예정 안내(가상 결과 미표시) */
export default function MotionPage(props: Parameters<typeof DemoMotionPage>[0]) {
  return <ModeSwitch demo={<DemoMotionPage {...props} />} auth={<><PageHeader title="AI 운동 동작 분석" /><PendingFeature title="AI 운동 동작 분석" step="STEP 10" description="카메라 기반 자동 횟수 측정·동작 분석은 아직 연결되지 않았습니다. 운동 기록은 수동으로 입력합니다." links={[{"href":"/patient/exercises","label":"오늘의 운동(수동 기록)"}]} /></>} />;
}
