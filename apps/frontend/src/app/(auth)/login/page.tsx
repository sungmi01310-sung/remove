import type { Metadata } from "next";
import { DemoEntry } from "@/features/auth/demo-entry";
import { LoginForm } from "@/features/auth/login-form";

export const metadata: Metadata = { title: "로그인" };

export default function LoginPage() {
  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 id="login-title" className="text-page font-bold text-navy">로그인</h1>
        <p className="mt-2 text-[15px] text-ink-2">환자와 치료사 모두 같은 화면에서 로그인합니다. 역할은 계정에 따라 자동으로 결정됩니다.</p>
      </div>
      <LoginForm />
      <div className="flex items-center gap-3 text-[13px] text-ink-3" aria-hidden>
        <span className="h-px flex-1 bg-line" />또는<span className="h-px flex-1 bg-line" />
      </div>
      <DemoEntry />
    </div>
  );
}
