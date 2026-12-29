"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useForm } from "react-hook-form";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { describedBy, Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ApiError } from "@/lib/api-client";
import { useLogin } from "./hooks";
import { PasswordInput } from "./password-input";
import { loginSchema, type LoginInput } from "./schemas";

function errorMessage(error: unknown): { title: string; body?: string } {
  if (error instanceof ApiError) {
    if (error.code === "AUTH_INVALID_CREDENTIALS") return { title: "이메일 또는 비밀번호를 확인해주세요." };
    if (error.code === "AUTH_RATE_LIMITED") return { title: "요청이 너무 많습니다. 잠시 후 다시 시도해주세요." };
    if (error.code === "AUTH_ACCOUNT_INACTIVE") return { title: "이용할 수 없는 계정입니다.", body: "계정 또는 기관 소속이 비활성화되었습니다. 기관 관리자에게 문의해주세요." };
    if (error.code === "AUTH_CSRF_INVALID") return { title: "요청을 확인할 수 없습니다.", body: "페이지를 새로고침한 뒤 다시 시도해주세요." };
    if (error.code === "NETWORK_ERROR" || error.code === "REQUEST_TIMEOUT" || error.code === "SERVICE_UNAVAILABLE") return { title: "서버에 연결할 수 없습니다.", body: "잠시 후 다시 시도해주세요." };
    return { title: error.message };
  }
  return { title: "로그인하지 못했습니다." };
}

/**
 * 실제 로그인(POST /auth/login). 성공하면 서버가 HttpOnly Cookie를 설정하고,
 * 이동 경로는 응답의 활성 Membership 역할(PATIENT·THERAPIST·ADMIN)로 결정한다.
 */
export function LoginForm() {
  const params = useSearchParams();
  const login = useLogin(params.get("next"));
  const { register, handleSubmit, formState } = useForm<LoginInput>({ resolver: zodResolver(loginSchema), defaultValues: { email: "", password: "" }, mode: "onTouched" });
  const { errors } = formState;
  const failure = login.isError ? errorMessage(login.error) : null;

  return (
    <form noValidate onSubmit={handleSubmit((v) => login.mutate(v))} className="flex flex-col gap-5" aria-labelledby="login-title">
      {params.get("loggedOut") ? (
        <Alert tone="success" live>
          로그아웃되었습니다. 서버 세션이 종료되었습니다.
        </Alert>
      ) : null}
      {params.get("registered") ? (
        <Alert tone="success" live>
          가입이 완료되었습니다. 가입한 이메일로 로그인하세요.
        </Alert>
      ) : null}
      {params.get("passwordChanged") ? (
        <Alert tone="success" live>
          비밀번호가 변경되어 모든 기기에서 로그아웃되었습니다. 새 비밀번호로 로그인하세요.
        </Alert>
      ) : null}
      <Field id="email" label="이메일" required error={errors.email?.message}>
        <Input id="email" type="email" autoComplete="email" inputMode="email" placeholder="name@example.com" invalid={!!errors.email} aria-describedby={describedBy("email", { error: errors.email })} {...register("email")} />
      </Field>
      <Field id="password" label="비밀번호" required error={errors.password?.message}>
        <PasswordInput id="password" autoComplete="current-password" invalid={!!errors.password} aria-describedby={describedBy("password", { error: errors.password })} {...register("password")} />
      </Field>
      <p className="text-[13px] text-ink-2">로그인 상태는 이 브라우저에서 최대 7일 유지되며, 비밀번호 찾기는 아직 제공하지 않습니다(이메일 미연동).</p>
      {failure ? (
        <Alert tone="danger" live title={failure.title}>
          {failure.body}
        </Alert>
      ) : null}
      <Button type="submit" size="lg" loading={login.isPending} disabled={login.isPending}>
        {login.isPending ? "로그인 중…" : "로그인"}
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
