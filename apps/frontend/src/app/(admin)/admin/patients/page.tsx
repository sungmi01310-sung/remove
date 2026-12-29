import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { ModeSwitch } from "@/components/layout/shell-mode";
import { PatientsAdminReal } from "@/features/rehab/admin/patients-admin-real";
import { RealModeOnly } from "@/features/rehab/demo-only";

export const metadata: Metadata = { title: "환자 운영" };

export default function AdminPatientsPage() {
  return (
    <>
      <PageHeader title="환자 운영" description="환자 등록·관리 상태·담당 치료사 배정. 임상 기록(평가·자기보고·피드백·AI 분석)은 표시하지 않습니다." />
      <ModeSwitch demo={<RealModeOnly feature="환자 운영" />} auth={<PatientsAdminReal />} />
    </>
  );
}
