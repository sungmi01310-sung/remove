import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { DevStatusPanel } from "@/features/dev-status/dev-status-panel";

export const metadata: Metadata = { title: "시스템 상태" };

/** 실제 Backend health API를 호출한다(시연 데이터 아님). */
export default function SystemPage() {
  return (
    <>
      <PageHeader title="시스템 상태" description="NestJS Backend와 FastAPI AI 서버의 실제 health check 결과입니다. 이 화면은 가상 데이터가 아닙니다." />
      <DevStatusPanel />
      <p className="mt-4 text-sm text-ink-2">개발자용 단독 화면: <Link href="/dev/status" className="font-semibold text-primary underline">/dev/status</Link></p>
    </>
  );
}
