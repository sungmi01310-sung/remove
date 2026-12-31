import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { ModeSwitch } from "@/components/layout/shell-mode";
import { CopilotOps } from "@/features/admin/copilot-ops";
import { RealModeOnly } from "@/features/rehab/demo-only";

export const metadata: Metadata = { title: "Copilot 운영" };

export default function AdminCopilotPage() {
  return (
    <>
      <PageHeader title="Copilot 운영" description="실행 상태와 처리 시간, 오류를 확인합니다. 요청 내용과 결과, 환자 정보는 표시하지 않습니다." />
      <ModeSwitch demo={<RealModeOnly feature="Copilot 운영" />} auth={<CopilotOps />} />
    </>
  );
}
