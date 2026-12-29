import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { ModeSwitch } from "@/components/layout/shell-mode";
import { ButtonLink } from "@/components/ui/button";
import { AssignmentsReal } from "@/features/rehab/admin/assignments-real";
import { RealModeOnly } from "@/features/rehab/demo-only";

export const metadata: Metadata = { title: "담당 배정 현황" };

export default function AdminAssignmentsPage() {
  return (
    <>
      <PageHeader title="담당 배정 현황" description="치료사별 담당 환자 수와 미배정 환자 현황입니다. 배정·변경·종료는 환자 운영 화면에서 처리합니다." actions={<ButtonLink href="/admin/patients" size="sm">환자 운영</ButtonLink>} />
      <ModeSwitch demo={<RealModeOnly feature="담당 배정 현황" />} auth={<AssignmentsReal />} />
    </>
  );
}
