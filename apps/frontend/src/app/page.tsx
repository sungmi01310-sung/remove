import { DevStatusPanel } from "@/features/dev-status/dev-status-panel";

/**
 * 개발 환경 검증용 화면 (STEP 02).
 * 실제 서비스 소개 페이지·대시보드는 STEP 04 이후 구현한다.
 */
export default function Home() {
  return (
    <main className="flex flex-1 flex-col items-center gap-8 px-4 py-16">
      <header className="text-center">
        <h1 className="text-4xl font-bold tracking-tight text-[#12243B]">RE:MOVE</h1>
        <p className="mt-2 text-lg text-[#4A5D75]">Development Environment</p>
      </header>
      <DevStatusPanel />
      <p className="max-w-2xl text-center text-sm text-[#6B7C93]">
        이 화면은 개발 환경 연결 검증용이며 실제 서비스 UI가 아닙니다.
      </p>
    </main>
  );
}
