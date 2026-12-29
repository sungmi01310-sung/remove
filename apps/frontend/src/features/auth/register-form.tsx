"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { PASSWORD_POLICY } from "@remove/shared-types";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { describedBy, Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ApiError } from "@/lib/api-client";
import { authApi } from "./api/auth.api";
import { PasswordInput } from "./password-input";
import { registerSchema, type RegisterInput } from "./schemas";

/**
 * 실제 회원가입(POST /auth/register) — 환자 계정만. 역할·기관은 서버가 정하며 요청에 포함하지 않는다.
 * 치료사는 기관 관리자의 초대 링크(/invite)로 가입한다. 관리자 계정은 공개 가입으로 만들 수 없다.
 */
export function RegisterForm() {
  const router = useRouter();
  const mutation = useMutation({
    mutationFn: (v: RegisterInput) => authApi.register({ name: v.name, email: v.email, password: v.password, agreeToTerms: true, agreeToPrivacy: true }),
    onSuccess: () => router.replace("/login?registered=1"),
  });
  const { register, handleSubmit, formState } = useForm<RegisterInput>({
    resolver: zodResolver(registerSchema),
    mode: "onTouched",
    defaultValues: { name: "", email: "", password: "", passwordConfirm: "", agreeTerms: false as unknown as true, agreePrivacy: false as unknown as true },
  });
  const { errors } = formState;
  const err = (k: keyof RegisterInput) => errors[k]?.message as string | undefined;
  const apiError = mutation.error instanceof ApiError ? mutation.error : null;

  return (
    <form noValidate onSubmit={handleSubmit((v) => mutation.mutate(v))} className="flex flex-col gap-5">
      <Alert tone="info" title="환자 계정 가입">
        치료사는 소속 기관 관리자가 보낸 <strong>초대 링크</strong>로 가입합니다. 관리자 계정은 공개 가입으로 만들 수 없습니다.
      </Alert>
      <Field id="name" label="이름" required error={err("name")} hint="실명 대신 가명을 사용해도 됩니다.">
        <Input id="name" autoComplete="name" invalid={!!errors.name} aria-describedby={describedBy("name", { error: errors.name, hint: true })} {...register("name")} />
      </Field>
      <Field id="reg-email" label="이메일" required error={err("email")}>
        <Input id="reg-email" type="email" autoComplete="email" invalid={!!errors.email} aria-describedby={describedBy("reg-email", { error: errors.email })} {...register("email")} />
      </Field>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field id="reg-password" label="비밀번호" required error={err("password")} hint={`${PASSWORD_POLICY.minLength}자 이상 · 문장형 추천`}>
          <PasswordInput id="reg-password" autoComplete="new-password" invalid={!!errors.password} aria-describedby={describedBy("reg-password", { error: errors.password, hint: true })} {...register("password")} />
        </Field>
        <Field id="reg-password2" label="비밀번호 확인" required error={err("passwordConfirm")}>
          <PasswordInput id="reg-password2" autoComplete="new-password" invalid={!!errors.passwordConfirm} aria-describedby={describedBy("reg-password2", { error: errors.passwordConfirm })} {...register("passwordConfirm")} />
        </Field>
      </div>

      <fieldset className="rounded-lg border border-line p-4">
        <legend className="px-1 text-sm font-semibold text-ink">필수 동의 <span className="font-normal text-ink-2">(포트폴리오 시연용 임시 문서)</span></legend>
        <p className="mb-2 text-[12.5px] leading-relaxed text-ink-2">아래 문서는 시연 목적의 임시 안내이며 실제 의료기관의 이용약관·개인정보 처리 동의서가 아닙니다.</p>
        <Checkbox id="agree-terms" label="[필수] 서비스 이용 약관(시연용) 동의" invalid={!!errors.agreeTerms} {...register("agreeTerms")} />
        {err("agreeTerms") ? <p role="alert" className="mb-1 ml-8 text-[13px] text-danger">⚠ {err("agreeTerms")}</p> : null}
        <Checkbox id="agree-privacy" label="[필수] 개인정보 처리 안내(시연용) 동의" description="수집 항목: 이메일, 이름(가명 가능). 실명·주민번호·주소·연락처는 수집하지 않습니다." invalid={!!errors.agreePrivacy} {...register("agreePrivacy")} />
        {err("agreePrivacy") ? <p role="alert" className="ml-8 text-[13px] text-danger">⚠ {err("agreePrivacy")}</p> : null}
      </fieldset>

      {apiError ? (
        <Alert tone="danger" live title={apiError.code === "AUTH_EMAIL_TAKEN" ? "이미 가입된 이메일입니다." : apiError.code === "AUTH_REGISTRATION_DISABLED" ? "현재 공개 회원가입을 이용할 수 없습니다." : apiError.code === "AUTH_RATE_LIMITED" ? "요청이 너무 많습니다. 잠시 후 다시 시도해주세요." : "가입하지 못했습니다."}>
          {apiError.code === "VALIDATION_ERROR" ? "입력 값을 확인해주세요." : null}
        </Alert>
      ) : null}
      <Button type="submit" size="lg" loading={mutation.isPending}>
        가입하기
      </Button>
      <p className="text-center text-[14px] text-ink-2">
        이미 계정이 있으신가요? <Link href="/login" className="font-semibold text-primary hover:underline">로그인</Link>
      </p>
    </form>
  );
}
