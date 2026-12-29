import { ModeSwitch } from "@/components/layout/shell-mode";
import { PendingFeature } from "@/features/rehab/pending-feature";
import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { DemoBadge } from "@/components/ui/demo-notice";
import { NotificationList } from "@/features/patient/notification-list";
import { repositories } from "@/repositories";

export const metadata: Metadata = { title: "알림" };

async function DemoNotificationsPage() {
  const items = await repositories.schedules.notifications();
  return (
    <>
      <PageHeader title="알림" badges={<DemoBadge />} />
      <NotificationList items={items} />
    </>
  );
}

/** 시연 모드: STEP 04 가상 화면 · 실제 인증 모드: 개발 예정 안내(가상 결과 미표시) */
export default function NotificationsPage() {
  return <ModeSwitch demo={<DemoNotificationsPage />} auth={<><PageHeader title="알림" /><PendingFeature title="알림" step="STEP 18~19" description="알림 시스템(앱 내 알림·발송)은 아직 구현되지 않았습니다. 공개된 치료사 피드백은 재활 활동 기록에서 확인할 수 있습니다." links={[{"href":"/patient/progress","label":"재활 활동 기록"}]} /></>} />;
}
