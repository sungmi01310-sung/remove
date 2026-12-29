import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { ModeSwitch } from "@/components/layout/shell-mode";
import { IntegrationPending } from "@/components/ui/integration-pending";
import { AccountSettings } from "@/features/account/account-settings";

export const metadata: Metadata = { title: "내 계정 설정" };

export default function AdminSettingsPage() {
  return (
    <ModeSwitch
      demo={
        <>
          <PageHeader title="내 계정 설정" />
          <IntegrationPending title="시연 모드에서는 계정 설정을 사용할 수 없습니다" step="실제 로그인">관리자 계정으로 로그인하면 프로필·비밀번호·세션을 관리할 수 있습니다.</IntegrationPending>
        </>
      }
      auth={
        <>
          <PageHeader title="내 계정 설정" description="프로필·비밀번호·로그인 세션을 관리합니다." />
          <AccountSettings />
        </>
      }
    />
  );
}
