import type { Metadata } from "next";
import { RegisterForm } from "@/features/auth/register-form";

export const metadata: Metadata = { title: "회원가입" };

export default function RegisterPage() {
  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 className="text-page font-bold text-navy">회원가입</h1>
        <p className="mt-2 text-[15px] text-ink-2">RE:MOVE는 기관 초대로 가입합니다. 가입 구분을 선택하고 받은 초대 코드를 입력하세요.</p>
      </div>
      <RegisterForm />
    </div>
  );
}
