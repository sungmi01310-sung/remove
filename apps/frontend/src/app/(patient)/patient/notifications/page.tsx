import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { DemoBadge } from "@/components/ui/demo-notice";
import { NotificationList } from "@/features/patient/notification-list";
import { repositories } from "@/repositories";

export const metadata: Metadata = { title: "알림" };

export default async function NotificationsPage() {
  const items = await repositories.schedules.notifications();
  return (
    <>
      <PageHeader title="알림" badges={<DemoBadge />} />
      <NotificationList items={items} />
    </>
  );
}
