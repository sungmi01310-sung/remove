import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { DemoBadge } from "@/components/ui/demo-notice";
import { ModeSwitch } from "@/components/layout/shell-mode";
import { AccountSettings } from "@/features/account/account-settings";
import { SettingsPanel } from "@/features/patient/settings-panel";

export const metadata: Metadata = { title: "설정" };

export default function TherapistSettingsPage() {
  return (
    <>
      <ModeSwitch
        demo={
          <>
            <PageHeader title="설정" badges={<DemoBadge />} />
            <SettingsPanel role="therapist" />
          </>
        }
        auth={
          <>
            <PageHeader title="내 계정 설정" description="프로필·비밀번호·로그인 세션을 관리합니다." />
            <AccountSettings />
          </>
        }
      />
    </>
  );
}
