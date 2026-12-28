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
import { RadioCard } from "@/components/ui/radio";
import { PasswordInput } from "./password-input";
import { registerSchema, type RegisterInput } from "./schemas";

/** 회원가입 폼 — 형식 검증만 수행, 전송하지 않음(STEP 05 연결). 관리자 권한은 선택할 수 없다. */
export function RegisterForm() {
  const [submitted, setSubmitted] = useState(false);
  const { register, handleSubmit, formState } = useForm<RegisterInput>({
    resolver: zodResolver(registerSchema),
    mode: "onTouched",
    defaultValues: { name: "", email: "", password: "", passwordConfirm: "", inviteCode: "", agreeTerms: false as unknown as true, agreePrivacy: false as unknown as true, agreeSensitive: false as unknown as true },
  });
  const { errors } = formState;
  const err = (k: keyof RegisterInput) => errors[k]?.message as string | undefined;

  return (
    <form noValidate onSubmit={handleSubmit(() => setSubmitted(true))} className="flex flex-col gap-5">
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-semibold text-ink">
          가입 구분 <span className="text-danger" aria-hidden>*</span>
          <span className="sr-only"> (필수)</span>
        </legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <RadioCard id="role-patient" value="PATIENT" label="환자" description="치료사에게 받은 초대 코드로 가입" {...register("role")} />
          <RadioCard id="role-therapist" value="THERAPIST" label="치료사" description="기관 관리자에게 받은 초대 코드로 가입" {...register("role")} />
        </div>
        {err("role") ? <p role="alert" className="text-[13px] font-medium text-danger">⚠ {err("role")}</p> : null}
        <p className="text-[12.5px] text-ink-2">관리자 계정은 일반 가입으로 만들 수 없습니다.</p>
      </fieldset>

      <Field id="name" label="이름" required error={err("name")} hint="실명 대신 기관에서 사용하는 이름이나 가명을 입력할 수 있습니다.">
        <Input id="name" autoComplete="name" invalid={!!errors.name} aria-describedby={describedBy("name", { error: errors.name, hint: true })} {...register("name")} />
      </Field>
      <Field id="reg-email" label="이메일" required error={err("email")}>
        <Input id="reg-email" type="email" autoComplete="email" invalid={!!errors.email} aria-describedby={describedBy("reg-email", { error: errors.email })} {...register("email")} />
      </Field>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field id="reg-password" label="비밀번호" required error={err("password")} hint="영문·숫자 포함 8자 이상">
          <PasswordInput id="reg-password" autoComplete="new-password" invalid={!!errors.password} aria-describedby={describedBy("reg-password", { error: errors.password, hint: true })} {...register("password")} />
        </Field>
        <Field id="reg-password2" label="비밀번호 확인" required error={err("passwordConfirm")}>
          <PasswordInput id="reg-password2" autoComplete="new-password" invalid={!!errors.passwordConfirm} aria-describedby={describedBy("reg-password2", { error: errors.passwordConfirm })} {...register("passwordConfirm")} />
        </Field>
      </div>
      <Field id="invite" label="초대 코드" required error={err("inviteCode")} hint="예: AB12-CD34 (초대 코드 없이 가입할 수 없습니다)">
        <Input id="invite" autoComplete="off" className="font-mono uppercase" invalid={!!errors.inviteCode} aria-describedby={describedBy("invite", { error: errors.inviteCode, hint: true })} {...register("inviteCode", { setValueAs: (v: string) => v.toUpperCase() })} />
      </Field>

      <fieldset className="rounded-lg border border-line p-4">
        <legend className="px-1 text-sm font-semibold text-ink">필수 동의</legend>
        <Checkbox id="agree-terms" label="[필수] 서비스 이용 약관 동의" invalid={!!errors.agreeTerms} {...register("agreeTerms")} />
        {err("agreeTerms") ? <p role="alert" className="mb-1 ml-8 text-[13px] text-danger">⚠ {err("agreeTerms")}</p> : null}
        <Checkbox id="agree-privacy" label="[필수] 개인정보 수집·이용 동의" description="이메일, 이름(가명 가능). 실명·주민번호·주소·연락처는 수집하지 않습니다." invalid={!!errors.agreePrivacy} {...register("agreePrivacy")} />
        {err("agreePrivacy") ? <p role="alert" className="mb-1 ml-8 text-[13px] text-danger">⚠ {err("agreePrivacy")}</p> : null}
        <Checkbox id="agree-sensitive" label="[필수] 움직임 측정 데이터 처리 동의" description="관절 좌표·운동 기록 처리. 카메라·녹음은 기능 사용 시 별도로 동의합니다." invalid={!!errors.agreeSensitive} {...register("agreeSensitive")} />
        {err("agreeSensitive") ? <p role="alert" className="ml-8 text-[13px] text-danger">⚠ {err("agreeSensitive")}</p> : null}
      </fieldset>

      {submitted ? (
        <Alert tone="info" live title="입력 형식 검사를 통과했습니다">
          회원 등록은 아직 연결되지 않아 계정이 만들어지지 않았습니다(STEP 05). 입력값은 전송되지 않았습니다.
        </Alert>
      ) : null}
      <Button type="submit" size="lg">가입하기</Button>
      <p className="text-center text-[14px] text-ink-2">
        이미 계정이 있으신가요? <Link href="/login" className="font-semibold text-primary hover:underline">로그인</Link>
      </p>
    </form>
  );
}
