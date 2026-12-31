import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { ModeSwitch } from "@/components/layout/shell-mode";
import { CopilotRunPage } from "@/features/copilot/run-detail";
import { RealModeOnly } from "@/features/rehab/demo-only";

export const metadata: Metadata = { title: "AI Copilot 작업" };

export default function CopilotRunRoute() {
  return (
    <>
      <PageHeader title="Copilot 작업" breadcrumb={[{ label: "AI Copilot", href: "/therapist/copilot" }, { label: "작업" }]} />
      <ModeSwitch demo={<RealModeOnly feature="AI Copilot" />} auth={<CopilotRunPage />} />
    </>
  );
}
