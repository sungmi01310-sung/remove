"use client";

import { ShieldCheck } from "lucide-react";
import { useAuthStore } from "@/stores/auth-store";

/** 실제 로그인 상태 안내. 임상 화면은 STEP 06 API 연결 전까지 시연 데이터임을 명시한다. */
export function AuthModeBanner() {
  const m = useAuthStore((s) => s.activeMembership);
  return (
    <div className="bg-primary-50 text-navy">
      <p className="container-wide flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-[13px]">
        <ShieldCheck aria-hidden className="size-4 shrink-0 text-primary" />
        <strong className="font-bold">실제 계정으로 로그인됨</strong>
        <span>{m?.organizationName}</span>
        <span className="text-ink-2">계정·환자 관리·재활 프로그램·운동 기록은 실제 데이터입니다. AI 분석·상담 화면은 개발 예정 기능으로 시연 데이터를 표시합니다.</span>
      </p>
    </div>
  );
}
