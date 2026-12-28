import type { Metadata, Viewport } from "next";
import { AppProvider } from "@/components/providers/app-provider";
import { Toaster } from "@/components/ui/toast";
import { pretendard } from "./fonts";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "RE:MOVE — 다시 움직이는 일상, AI로 연결하다",
    template: "%s · RE:MOVE",
  },
  description:
    "RE:MOVE는 신체 움직임 분석, 재활 운동 기록, 치료사와 환자를 연결하는 디지털 재활 관리 플랫폼을 목표로 하는 포트폴리오 시연 프로젝트입니다.",
  applicationName: "RE:MOVE",
  // 포트폴리오 시연 프로젝트 — 검색 노출하지 않는다.
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: "#12243B",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ko" className={`${pretendard.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-md focus:bg-navy focus:px-4 focus:py-3 focus:text-white"
        >
          본문으로 건너뛰기
        </a>
        <AppProvider>{children}</AppProvider>
        <Toaster />
      </body>
    </html>
  );
}
