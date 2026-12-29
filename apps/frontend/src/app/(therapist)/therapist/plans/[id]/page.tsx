import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { ModeSwitch } from "@/components/layout/shell-mode";
import { ButtonLink } from "@/components/ui/button";
import { DemoBadge } from "@/components/ui/demo-notice";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { PlanDetailRoute } from "@/features/rehab/routes";
import { PlanForm } from "@/features/rehabilitation/plan-form";
import { demoRehabPlans } from "@/mocks/rehab-plans";
import { repositories } from "@/repositories";

export const metadata: Metadata = { title: "재활 프로그램" };

export function generateStaticParams() {
  return demoRehabPlans.map((p) => ({ id: p.id }));
}

export default async function PlanDetailPage({ params }: PageProps<"/therapist/plans/[id]">) {
  const { id } = await params;
  return (
    <ModeSwitch
      demo={<DemoPlan id={id} />}
      auth={
        <>
          <PageHeader title="재활 프로그램 상세" breadcrumb={[{ label: "담당 환자", href: "/therapist/patients" }, { label: "프로그램" }]} />
          <PlanDetailRoute />
        </>
      }
    />
  );
}

async function DemoPlan({ id }: { id: string }) {
  const plan = await repositories.plans.get(id);
  if (!plan) return <EmptyState title="시연 데이터에 없는 계획입니다" action={<ButtonLink href="/therapist/plans" size="sm">계획 목록</ButtonLink>} />;
  const [patients, templates] = await Promise.all([repositories.patients.list(), repositories.plans.listTemplates()]);
  return (
    <>
      <PageHeader
        title={plan.title}
        description={`${plan.patientCode} ${plan.patientName} · v${plan.version}${plan.status === "ACTIVE" ? " · 진행 중인 계획을 수정하면 새 버전이 만들어집니다" : ""}`}
        breadcrumb={[{ label: "재활 계획", href: "/therapist/plans" }, { label: plan.title }]}
        badges={<><DemoBadge label="시연: 저장되지 않음" /><StatusBadge kind="plan" status={plan.status} /></>}
      />
      {/* useFieldArray가 렌더 중 무작위 ID를 만들므로 요청 시점에 렌더링한다(Suspense 경계) */}
      <Suspense fallback={<Skeleton className="h-[600px] w-full" label="입력 폼 불러오는 중" />}>
        <PlanForm patients={patients} templates={templates} initial={plan} />
      </Suspense>
    </>
  );
}
