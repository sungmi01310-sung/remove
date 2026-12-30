import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { ModeSwitch } from "@/components/layout/shell-mode";
import { PatientConsultations } from "@/features/consultations/routes";
import { RealModeOnly } from "@/features/rehab/demo-only";

export const metadata: Metadata = { title: "상담 기록" };

/** STEP 14: 담당 환자 상담 목록·음성 동의 상태(실제 로그인 모드 전용) */
export default function TherapistPatientConsultationsPage() {
  return (
    <>
      <PageHeader title="상담 기록" breadcrumb={[{ label: "담당 환자", href: "/therapist/patients" }, { label: "상담 기록" }]} />
      <ModeSwitch demo={<RealModeOnly feature="상담 녹음·전사" />} auth={<PatientConsultations />} />
    </>
  );
}
