import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { DemoEntry } from "@/features/auth/demo-entry";
import { LoginForm } from "@/features/auth/login-form";
import { publicEnv } from "@/lib/env";

export const metadata: Metadata = { title: "로그인" };

export default function LoginPage() {
  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 id="login-title" className="text-page font-bold text-navy">로그인</h1>
        <p className="mt-2 text-[15px] text-ink-2">환자·치료사·관리자 모두 같은 화면에서 로그인합니다. 이동할 화면은 계정의 기관 소속 역할에 따라 서버가 결정합니다.</p>
      </div>
      <Suspense fallback={<Skeleton className="h-80 w-full" label="로그인 폼 불러오는 중" />}>
        <LoginForm />
      </Suspense>
      {publicEnv.demoMode ? (
        <>
          <div className="flex items-center gap-3 text-[13px] text-ink-3" aria-hidden>
            <span className="h-px flex-1 bg-line" />또는<span className="h-px flex-1 bg-line" />
          </div>
          <DemoEntry />
        </>
      ) : null}
    </div>
  );
}
