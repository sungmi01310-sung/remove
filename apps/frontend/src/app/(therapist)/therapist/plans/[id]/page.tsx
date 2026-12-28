import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { DemoBadge } from "@/components/ui/demo-notice";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { PlanForm } from "@/features/rehabilitation/plan-form";
import { demoRehabPlans } from "@/mocks/rehab-plans";
import { repositories } from "@/repositories";

export const metadata: Metadata = { title: "재활 계획 수정" };

export function generateStaticParams() {
  return demoRehabPlans.map((p) => ({ id: p.id }));
}

export default async function PlanDetailPage({ params }: PageProps<"/therapist/plans/[id]">) {
  const { id } = await params;
  const plan = await repositories.plans.get(id);
  if (!plan) notFound();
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
