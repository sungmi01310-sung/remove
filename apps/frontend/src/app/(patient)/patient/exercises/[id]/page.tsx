import { ModeSwitch } from "@/components/layout/shell-mode";
import { PendingFeature } from "@/features/rehab/pending-feature";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { FigureIllustration } from "@/components/brand/figure-illustration";
import { PageHeader } from "@/components/layout/page-header";
import { ButtonLink } from "@/components/ui/button";
import { Disclaimer, DemoBadge } from "@/components/ui/demo-notice";
import { IntegrationPending } from "@/components/ui/integration-pending";
import { DEMO_PATIENT } from "@/mocks/patients";
import { demoRehabPlans } from "@/mocks/rehab-plans";
import { repositories } from "@/repositories";

export const metadata: Metadata = { title: "운동 안내" };

export function generateStaticParams() {
  return demoRehabPlans.filter((p) => p.patientId === DEMO_PATIENT.id && p.status === "ACTIVE").flatMap((p) => p.items.map((i) => ({ id: i.id })));
}

async function DemoExerciseDetailPage({ params }: PageProps<"/patient/exercises/[id]">) {
  const { id } = await params;
  const [plans, templates] = await Promise.all([repositories.plans.list({ patientId: DEMO_PATIENT.id }), repositories.plans.listTemplates()]);
  const item = plans.flatMap((p) => p.items).find((i) => i.id === id);
  if (!item) notFound();
  const t = templates.find((x) => x.id === item.exerciseTemplateId)!;
  return (
    <>
      <PageHeader title={t.name} breadcrumb={[{ label: "나의 재활 운동", href: "/patient/exercises" }, { label: t.name }]} badges={<DemoBadge />} />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="overflow-hidden rounded-lg"><FigureIllustration scene={t.illustration} label={`${t.name} 참고 동작 일러스트 (세 단계 겹침)`} className="aspect-[4/3]" /></div>
        <div className="flex flex-col gap-5">
          <p className="text-[17px] leading-relaxed text-ink">{t.description}</p>
          <dl className="grid grid-cols-2 gap-4 rounded-lg border border-line bg-surface p-5 text-[15px]">
            <div><dt className="text-ink-2">목표</dt><dd className="tabular text-lg font-bold text-navy">{item.targetSets}세트 × {item.targetRepetitions != null ? `${item.targetRepetitions}회` : `${item.targetDurationSeconds}초`}</dd></div>
            <div><dt className="text-ink-2">촬영 방향</dt><dd className="text-lg font-bold text-navy">{t.analysisConfig.captureDirection === "SIDE" ? "측면" : "정면"}</dd></div>
            <div className="col-span-2"><dt className="text-ink-2">주의할 점</dt><dd className="text-ink">{t.cue}</dd></div>
            {item.therapistInstruction ? <div className="col-span-2"><dt className="text-ink-2">치료사 안내</dt><dd className="text-ink">{item.therapistInstruction}</dd></div> : null}
          </dl>
          {t.analysisType === "REPETITION_COUNT" ? (
            <ButtonLink href={`/patient/motion/${item.id}`} size="lg" className="self-start">AI 운동 분석 시작</ButtonLink>
          ) : (
            <IntegrationPending title="유지 시간 측정 화면" step="STEP 10">한 발 서기 같은 유지 운동의 시간 측정 화면은 반복 운동 분석 이후 단계에서 제공합니다. 지금은 안내를 보고 직접 수행해 주세요.</IntegrationPending>
          )}
          <Disclaimer />
        </div>
      </div>
    </>
  );
}

/** 시연 모드: STEP 04 가상 화면 · 실제 인증 모드: 개발 예정 안내(가상 결과 미표시) */
export default function ExerciseDetailPage(props: Parameters<typeof DemoExerciseDetailPage>[0]) {
  return <ModeSwitch demo={<DemoExerciseDetailPage {...props} />} auth={<><PageHeader title="운동 상세(시연)" /><PendingFeature title="운동 상세(시연)" step="STEP 10" description="실제 모드에서는 오늘의 운동과 내 재활 프로그램에서 운동 안내를 확인합니다." links={[{"href":"/patient/exercises","label":"오늘의 운동"},{"href":"/patient/rehab-plans","label":"내 재활 프로그램"}]} /></>} />;
}
