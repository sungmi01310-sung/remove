import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { ButtonLink } from "@/components/ui/button";
import { DemoBadge } from "@/components/ui/demo-notice";
import { Skeleton } from "@/components/ui/skeleton";
import { ModeSwitch } from "@/components/layout/shell-mode";
import { PatientListReal } from "@/features/rehab/therapist/patient-list-real";
import { PatientTable } from "@/features/therapist/patient-table";
import { repositories } from "@/repositories";

export const metadata: Metadata = { title: "환자 관리" };

export default async function PatientsPage() {
  const [patients, therapists] = await Promise.all([repositories.patients.list(), repositories.patients.listTherapists()]);
  return (
    <ModeSwitch
      demo={
        <>
          <PageHeader title="환자 관리" description="기관에 등록된 환자 목록입니다. 실명·연락처는 수집하지 않으며 가명과 환자 코드로 관리합니다." badges={<DemoBadge />} actions={<ButtonLink href="/therapist/plans/new" size="sm">재활 계획 등록</ButtonLink>} />
          {/* 검색어(?q=)를 읽는 클라이언트 컴포넌트는 Suspense 경계 안에서 렌더링한다 */}
          <Suspense fallback={<Skeleton className="h-96 w-full" label="환자 목록 불러오는 중" />}>
            <PatientTable patients={patients} therapists={therapists} />
          </Suspense>
        </>
      }
      auth={
        <>
          <PageHeader title="담당 환자" description="활성 담당 관계가 있는 환자만 표시됩니다. 실명·연락처는 수집하지 않으며 가명과 환자 코드로 관리합니다." />
          <PatientListReal />
        </>
      }
    />
  );
}
