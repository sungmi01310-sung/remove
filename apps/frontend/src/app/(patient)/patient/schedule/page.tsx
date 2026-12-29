import { ModeSwitch } from "@/components/layout/shell-mode";
import { MySchedulesReal } from "@/features/rehab/history-real";
import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { DemoBadge } from "@/components/ui/demo-notice";
import { ScheduleAgenda } from "@/features/patient/schedule-agenda";
import { DEMO_PATIENT } from "@/mocks/patients";
import { repositories } from "@/repositories";

export const metadata: Metadata = { title: "재활 일정" };

async function DemoPatientSchedulePage() {
  const items = await repositories.schedules.list({ patientId: DEMO_PATIENT.id });
  return (
    <>
      <PageHeader title="재활 일정" description="운동·측정·상담 일정을 날짜별로 확인합니다." badges={<DemoBadge />} />
      <ScheduleAgenda items={items} />
    </>
  );
}

/** 시연 모드: STEP 04 가상 화면 · 실제 인증 모드: 실제 API 화면 */
export default function PatientSchedulePage() {
  return <ModeSwitch demo={<DemoPatientSchedulePage />} auth={<><PageHeader title="재활 일정" /><MySchedulesReal /></>} />;
}
