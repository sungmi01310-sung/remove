"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { describedBy, Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { loginSchema, type LoginInput } from "./schemas";
import { PasswordInput } from "./password-input";

/**
 * 로그인 폼. 입력값 형식만 검사하고 서버로 전송하지 않는다.
 * 인증 성공을 표시하지 않으며, STEP 05에서 POST /auth/login(JWT)으로 연결한다.
 */
export function LoginForm() {
  const [submitted, setSubmitted] = useState(false);
  const { register, handleSubmit, formState } = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: "", password: "", remember: false },
    mode: "onTouched",
  });
  const { errors, isSubmitting } = formState;

  return (
    <form noValidate onSubmit={handleSubmit(() => setSubmitted(true))} className="flex flex-col gap-5" aria-labelledby="login-title">
      <Field id="email" label="이메일" required error={errors.email?.message}>
        <Input id="email" type="email" autoComplete="email" inputMode="email" placeholder="name@example.com" invalid={!!errors.email} aria-describedby={describedBy("email", { error: errors.email })} {...register("email")} />
      </Field>
      <Field id="password" label="비밀번호" required error={errors.password?.message}>
        <PasswordInput id="password" autoComplete="current-password" invalid={!!errors.password} aria-describedby={describedBy("password", { error: errors.password })} {...register("password")} />
      </Field>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Checkbox id="remember" label="로그인 유지" {...register("remember")} />
        <span className="text-[13px] text-ink-3">비밀번호 찾기 · STEP 05</span>
      </div>
      {submitted ? (
        <Alert tone="info" live title="실제 로그인은 아직 연결되지 않았습니다">
          입력 형식 검사만 통과했으며 서버로 전송되지 않았습니다. 회원 인증(JWT)은 STEP 05에서 연결됩니다. 지금은 아래 <strong>데모 체험</strong>을 이용하세요.
        </Alert>
      ) : null}
      <Button type="submit" size="lg" loading={isSubmitting}>
        로그인
      </Button>
      <p className="text-center text-[14px] text-ink-2">
        계정이 없으신가요?{" "}
        <Link href="/register" className="font-semibold text-primary hover:underline">
          회원가입
        </Link>
      </p>
    </form>
  );
}
