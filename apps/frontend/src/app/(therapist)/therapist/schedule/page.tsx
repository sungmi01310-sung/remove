import { ModeSwitch } from "@/components/layout/shell-mode";
import { PendingFeature } from "@/features/rehab/pending-feature";
import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { DemoBadge } from "@/components/ui/demo-notice";
import { IntegrationPending } from "@/components/ui/integration-pending";
import { ScheduleAgenda } from "@/features/patient/schedule-agenda";
import { repositories } from "@/repositories";

export const metadata: Metadata = { title: "일정 관리" };

async function DemoTherapistSchedulePage() {
  const items = (await repositories.schedules.list()).filter((s) => s.kind !== "EXERCISE");
  return (
    <>
      <PageHeader title="일정 관리" description="상담·측정 일정을 날짜별로 확인합니다." badges={<DemoBadge />} />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <ScheduleAgenda items={items} showPatient />
        <IntegrationPending title="일정 등록·변경" step="STEP 06">일정 생성과 환자 알림 발송은 일정 API가 구현된 뒤 제공합니다.</IntegrationPending>
      </div>
    </>
  );
}

/** 시연 모드: STEP 04 가상 화면 · 실제 인증 모드: 개발 예정 안내(가상 결과 미표시) */
export default function TherapistSchedulePage() {
  return <ModeSwitch demo={<DemoTherapistSchedulePage />} auth={<><PageHeader title="치료사 일정 관리" /><PendingFeature title="치료사 일정 관리" step="STEP 18" description="상담·내원 일정 관리는 아직 구현되지 않았습니다. 환자 운동 일정은 프로그램 상세에서 확인합니다." links={[{"href":"/therapist/patients","label":"담당 환자"}]} /></>} />;
}
