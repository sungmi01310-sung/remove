import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { DemoBadge } from "@/components/ui/demo-notice";
import { SettingsPanel } from "@/features/patient/settings-panel";

export const metadata: Metadata = { title: "설정" };

export default function TherapistSettingsPage() {
  return (
    <>
      <PageHeader title="설정" badges={<DemoBadge />} />
      <SettingsPanel role="therapist" />
    </>
  );
}
