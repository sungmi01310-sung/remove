import type { Metadata } from "next";
import { RegisterForm } from "@/features/auth/register-form";

export const metadata: Metadata = { title: "회원가입" };

export default function RegisterPage() {
  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 className="text-page font-bold text-navy">회원가입</h1>
        <p className="mt-2 text-[15px] text-ink-2">개인 환자 계정을 만듭니다. 기관 소속 치료사는 관리자의 초대 링크로 가입합니다.</p>
      </div>
      <RegisterForm />
    </div>
  );
}
