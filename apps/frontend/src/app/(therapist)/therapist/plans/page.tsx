import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { ButtonLink } from "@/components/ui/button";
import { DemoBadge } from "@/components/ui/demo-notice";
import { PlanList } from "@/features/rehabilitation/plan-list";
import { repositories } from "@/repositories";

export const metadata: Metadata = { title: "재활 계획" };

export default async function PlansPage() {
  const plans = await repositories.plans.list();
  return (
    <>
      <PageHeader title="재활 계획" description="환자별 운동 계획입니다. 운동 강도·횟수·기준 각도는 치료사가 입력하며 AI가 처방하지 않습니다." badges={<DemoBadge />} actions={<ButtonLink href="/therapist/plans/new" size="sm">새 계획 등록</ButtonLink>} />
      <PlanList plans={plans} />
    </>
  );
}
