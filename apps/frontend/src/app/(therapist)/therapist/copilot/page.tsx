import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { ModeSwitch } from "@/components/layout/shell-mode";
import { CopilotHome } from "@/features/copilot/copilot-pages";
import { RealModeOnly } from "@/features/rehab/demo-only";

export const metadata: Metadata = { title: "AI Copilot" };

export default function CopilotPage() {
  return (
    <>
      <PageHeader title="AI Copilot" description="담당 환자의 측정·상담·운동 기록과 지식 문서를 찾아 근거와 함께 정리합니다." />
      <ModeSwitch demo={<RealModeOnly feature="AI Copilot" />} auth={<CopilotHome />} />
    </>
  );
}
