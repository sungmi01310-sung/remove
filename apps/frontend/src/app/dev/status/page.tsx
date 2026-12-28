import type { Metadata } from "next";
import Link from "next/link";
import { DevStatusPanel } from "@/features/dev-status/dev-status-panel";

export const metadata: Metadata = {
  title: "개발 환경 상태",
  description: "RE:MOVE 개발 환경 상태 확인 페이지 (서비스 화면 아님)",
};

/**
 * 개발 환경 검증용 화면 (STEP 02 → STEP 04에서 / 에서 /dev/status 로 이동).
 * Backend·AI 서버 연결 상태를 실제 API로 확인한다.
 */
export default function DevStatusPage() {
  return (
    <main id="main" className="flex flex-1 flex-col items-center gap-8 px-4 py-16">
      <header className="text-center">
        <h1 className="text-4xl font-bold tracking-tight text-navy">RE:MOVE</h1>
        <p className="mt-2 text-lg text-ink-2">Development Environment</p>
      </header>
      <DevStatusPanel />
      <p className="max-w-2xl text-center text-sm text-ink-2">
        이 화면은 개발 환경 연결 검증용이며 실제 서비스 UI가 아닙니다.{" "}
        <Link href="/" className="font-semibold text-primary underline underline-offset-4">
          서비스 홈으로
        </Link>
      </p>
    </main>
  );
}
