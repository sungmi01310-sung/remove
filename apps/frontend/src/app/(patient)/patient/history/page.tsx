import { ModeSwitch } from "@/components/layout/shell-mode";
import { MySessionsReal } from "@/features/rehab/history-real";
import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { DemoBadge } from "@/components/ui/demo-notice";
import { SessionHistory } from "@/features/patient/session-history";
import { DEMO_PATIENT } from "@/mocks/patients";
import { repositories } from "@/repositories";

export const metadata: Metadata = { title: "수행 기록" };

async function DemoHistoryPage() {
  const sessions = await repositories.motion.listSessions(DEMO_PATIENT.id);
  return (
    <>
      <PageHeader title="수행 기록" description="AI 운동 분석으로 기록된 세션입니다. 품질이 낮은 세션은 횟수를 확정하지 않습니다." badges={<DemoBadge />} />
      <SessionHistory sessions={sessions} />
    </>
  );
}

/** 시연 모드: STEP 04 가상 화면 · 실제 인증 모드: 실제 API 화면 */
export default function HistoryPage() {
  return <ModeSwitch demo={<DemoHistoryPage />} auth={<><PageHeader title="수행 기록" /><MySessionsReal /></>} />;
}
