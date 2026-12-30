import { ModeSwitch } from "@/components/layout/shell-mode";
import { PendingFeature } from "@/features/rehab/pending-feature";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { DevStatusPanel } from "@/features/dev-status/dev-status-panel";
import { LiveOpsPanel } from "@/features/live-analysis/live-ops-panel";

export const metadata: Metadata = { title: "시스템 상태" };

/** 실제 Backend health API를 호출한다(시연 데이터 아님). */
function DemoSystemPage() {
  return (
    <>
      <PageHeader title="시스템 상태" description="NestJS Backend와 FastAPI AI 서버의 실제 health check 결과입니다. 이 화면은 가상 데이터가 아닙니다." />
      <DevStatusPanel />
      <p className="mt-4 text-sm text-ink-2">개발자용 단독 화면: <Link href="/dev/status" className="font-semibold text-primary underline">/dev/status</Link></p>
    </>
  );
}

/** 시연 모드: STEP 04 가상 화면 · 실제 인증 모드: 개발 예정 안내(가상 결과 미표시) */
export default function SystemPage() {
  return <ModeSwitch demo={<DemoSystemPage />} auth={<><PageHeader title="시스템 상태" /><div className="flex flex-col gap-6"><LiveOpsPanel /><PendingFeature title="시스템 상태" step="향후 단계" description="그 외 운영 모니터링 화면은 아직 구현되지 않았습니다. 백엔드 상태는 GET /api/v1/health/live·/health/ready로 확인할 수 있습니다." /></div></>} />;
}
