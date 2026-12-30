import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { ModeSwitch } from "@/components/layout/shell-mode";
import { ConsultationDetail } from "@/features/consultations/routes";
import { RealModeOnly } from "@/features/rehab/demo-only";

export const metadata: Metadata = { title: "상담 녹음·전사" };

/** STEP 14: 상담 녹음(MediaRecorder)·업로드·Whisper 전사 상태·전사 검토(실제 로그인 모드 전용) */
export default function TherapistConsultationDetailPage() {
  return (
    <>
      <PageHeader title="상담 녹음·전사" description="녹음 → 업로드 → AI 전사(초안) → 원본 음성으로 검토·수정 → 확정" breadcrumb={[{ label: "담당 환자", href: "/therapist/patients" }, { label: "상담 녹음·전사" }]} />
      <ModeSwitch demo={<RealModeOnly feature="상담 녹음·전사" />} auth={<ConsultationDetail />} />
    </>
  );
}
