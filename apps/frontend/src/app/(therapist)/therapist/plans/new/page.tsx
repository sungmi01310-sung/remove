import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { DemoBadge } from "@/components/ui/demo-notice";
import { Skeleton } from "@/components/ui/skeleton";
import { ModeSwitch } from "@/components/layout/shell-mode";
import { PatientListReal } from "@/features/rehab/therapist/patient-list-real";
import { PlanFormWithQuery } from "@/features/rehabilitation/plan-form-with-query";
import { repositories } from "@/repositories";

export const metadata: Metadata = { title: "재활 계획 등록" };

export default async function NewPlanPage() {
  const [patients, templates] = await Promise.all([repositories.patients.list(), repositories.plans.listTemplates()]);
  return (
    <ModeSwitch
      demo={
        <>
          <PageHeader title="재활 계획 등록" breadcrumb={[{ label: "재활 계획", href: "/therapist/plans" }, { label: "새 계획" }]} badges={<DemoBadge label="시연: 저장되지 않음" />} />
          <Suspense fallback={<Skeleton className="h-[600px] w-full" label="입력 폼 불러오는 중" />}>
            <PlanFormWithQuery patients={patients} templates={templates} />
          </Suspense>
        </>
      }
      auth={
        <>
          <PageHeader title="재활 프로그램 작성" description="프로그램을 작성할 담당 환자를 선택하세요(환자 상세 → 프로그램 생성)." />
          <PatientListReal />
        </>
      }
    />
  );
}
