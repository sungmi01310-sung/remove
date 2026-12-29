import type { Metadata } from "next";
import { ModeSwitch } from "@/components/layout/shell-mode";
import { TodayReal } from "@/features/rehab/patient/today-real";
import Link from "next/link";
import { FigureIllustration } from "@/components/brand/figure-illustration";
import { PageHeader } from "@/components/layout/page-header";
import { ButtonLink } from "@/components/ui/button";
import { DemoBadge } from "@/components/ui/demo-notice";
import { EmptyState } from "@/components/ui/empty-state";
import { DEMO_PATIENT } from "@/mocks/patients";
import { repositories } from "@/repositories";
import { formatDate } from "@/utils/format";

export const metadata: Metadata = { title: "나의 재활 운동" };
const WD = ["일", "월", "화", "수", "목", "금", "토"];

async function DemoExercises() {
  const [plans, templates] = await Promise.all([repositories.plans.list({ patientId: DEMO_PATIENT.id }), repositories.plans.listTemplates()]);
  const plan = plans.find((p) => p.status === "ACTIVE");
  return (
    <>
      <PageHeader title="나의 재활 운동" description="담당 치료사가 등록한 운동 계획입니다. 목표 횟수와 각도는 치료사가 정합니다." badges={<DemoBadge />} />
      {!plan ? (
        <EmptyState title="진행 중인 운동 계획이 없습니다" description="담당 치료사가 계획을 등록하면 여기에 표시됩니다." />
      ) : (
        <div className="flex flex-col gap-5">
          <section className="rounded-lg border border-line bg-surface p-5">
            <h2 className="text-xl font-bold text-navy">{plan.title}</h2>
            <p className="tabular mt-1 text-[15px] text-ink-2">{formatDate(plan.startDate!)} ~ {formatDate(plan.endDate!)} · 매주 {plan.weekdays.map((d) => WD[d]).join("·")} · {plan.therapistName}</p>
            {plan.therapistNote ? <p className="mt-3 border-l-2 border-primary pl-3 text-[15px] text-ink">{plan.therapistNote}</p> : null}
          </section>
          <ol className="flex flex-col gap-3">
            {plan.items.map((item) => {
              const t = templates.find((x) => x.id === item.exerciseTemplateId)!;
              return (
                <li key={item.id} className="flex flex-col gap-4 rounded-lg border border-line bg-surface p-4 sm:flex-row sm:items-center">
                  <div className="aspect-square w-24 shrink-0 overflow-hidden rounded-md"><FigureIllustration scene={t.illustration} label={`${t.name} 동작 일러스트`} /></div>
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] font-semibold text-primary">{item.sortOrder}번 운동</p>
                    <Link href={`/patient/exercises/${item.id}`} className="text-lg font-bold text-navy hover:underline">{t.name}</Link>
                    <p className="tabular text-[15px] text-ink-2">{item.targetSets}세트 × {item.targetRepetitions != null ? `${item.targetRepetitions}회` : `${item.targetDurationSeconds}초 유지`}</p>
                    {item.therapistInstruction ? <p className="mt-1 text-[14px] text-ink">{item.therapistInstruction}</p> : null}
                  </div>
                  <div className="flex gap-2">
                    <ButtonLink href={`/patient/exercises/${item.id}`} variant="secondary" size="lg">운동 안내</ButtonLink>
                    {t.analysisType === "REPETITION_COUNT" ? <ButtonLink href={`/patient/motion/${item.id}`} size="lg">AI 운동 분석</ButtonLink> : null}
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </>
  );
}

export default function ExercisesPage() {
  return <ModeSwitch demo={<DemoExercises />} auth={<><PageHeader title="오늘의 운동" description="담당 치료사가 정한 오늘의 운동입니다. 불편감이 있으면 언제든 멈추세요." actions={<ButtonLink href="/patient/rehab-plans" variant="secondary" size="sm">내 재활 프로그램</ButtonLink>} /><TodayReal /></>} />;
}
