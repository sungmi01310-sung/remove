import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { DemoBadge } from "@/components/ui/demo-notice";
import { IntegrationPending } from "@/components/ui/integration-pending";
import { ScheduleAgenda } from "@/features/patient/schedule-agenda";
import { repositories } from "@/repositories";

export const metadata: Metadata = { title: "일정 관리" };

export default async function TherapistSchedulePage() {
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
