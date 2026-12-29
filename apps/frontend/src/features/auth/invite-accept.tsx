"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useSyncExternalStore } from "react";
import { useForm } from "react-hook-form";
import { Alert } from "@/components/ui/alert";
import { Button, ButtonLink } from "@/components/ui/button";
import { describedBy, Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError } from "@/lib/api-client";
import { useAuthStore } from "@/stores/auth-store";
import { formatDateTime } from "@/utils/format";
import { authApi } from "./api/auth.api";
import { bootstrapAuth } from "./hooks";
import { PasswordInput } from "./password-input";
import { acceptInvitationSchema, type AcceptInvitationInput } from "./schemas";

/** URL fragment(#token=...)에서 초대 토큰 읽기 — fragment는 서버로 전송되지 않아 접근 로그에 남지 않는다 */
function readToken(): string | null {
  if (typeof window === "undefined") return null;
  const m = /(?:^|[#&])token=([A-Za-z0-9_-]{20,128})/.exec(window.location.hash);
  return m ? m[1]! : null;
}

/**
 * 치료사 초대 수락.
 * - 신규 계정: 이름·비밀번호로 계정 생성 + 초대 역할(THERAPIST·PATIENT) 소속
 * - 기존 계정: 초대받은 이메일 계정으로 로그인한 상태에서만 소속 추가(초대로 비밀번호를 바꾸거나 계정을 가져갈 수 없음)
 */
export function InviteAccept() {
  // 서버 렌더링 시 undefined(확인 중), 브라우저에서는 fragment 값(hashchange 구독)
  const token = useSyncExternalStore<string | null | undefined>(
    (cb) => {
      window.addEventListener("hashchange", cb);
      return () => window.removeEventListener("hashchange", cb);
    },
    readToken,
    () => undefined,
  );
  const auth = useAuthStore();

  const preview = useQuery({ queryKey: ["invite", token], queryFn: () => authApi.previewInvitation(token!), enabled: Boolean(token), retry: false });
  useEffect(() => {
    if (preview.data?.accountExists && auth.status === "idle") void bootstrapAuth();
  }, [preview.data, auth.status]);

  const accept = useMutation({ mutationFn: authApi.acceptInvitation });
  const form = useForm<AcceptInvitationInput>({ resolver: zodResolver(acceptInvitationSchema), mode: "onTouched", defaultValues: { name: "", password: "", passwordConfirm: "" } });
  const { errors } = form.formState;

  if (token === undefined || (token && preview.isPending)) return <Skeleton className="h-64 w-full" label="초대 정보 확인 중" />;
  if (!token || preview.isError) {
    return (
      <Alert tone="danger" title="유효하지 않거나 만료된 초대입니다">
        초대 링크가 올바른지 확인하고, 필요하면 기관 관리자에게 새 초대를 요청하세요.
      </Alert>
    );
  }
  const inv = preview.data!;
  const roleLabel = inv.role === "PATIENT" ? "환자" : "치료사";
  const home = inv.role === "PATIENT" ? "/patient" : "/therapist";

  if (accept.isSuccess) {
    return (
      <div className="flex flex-col gap-4">
        <Alert tone="success" live title={`${accept.data.organizationName}의 ${roleLabel}로 등록되었습니다`}>
          {accept.data.accountCreated ? "새 계정이 만들어졌습니다. 로그인해주세요." : "기존 계정에 소속이 추가되었습니다. 사용자 메뉴에서 기관을 전환할 수 있습니다."}
        </Alert>
        <ButtonLink href={accept.data.accountCreated ? "/login" : home}>{accept.data.accountCreated ? "로그인" : `${roleLabel} 화면으로`}</ButtonLink>
      </div>
    );
  }

  const acceptError = accept.error instanceof ApiError ? accept.error : null;
  const signedInAsInvitee = auth.status === "authenticated" && auth.user?.email === inv.email;

  return (
    <div className="flex flex-col gap-5">
      <dl className="grid grid-cols-[88px_minmax(0,1fr)] gap-y-2 rounded-lg border border-line bg-canvas p-4 text-sm">
        <dt className="text-ink-2">기관</dt><dd className="font-semibold text-ink">{inv.organizationName}</dd>
        <dt className="text-ink-2">이메일</dt><dd className="text-ink">{inv.email}</dd>
        <dt className="text-ink-2">역할</dt><dd className="text-ink">{roleLabel}</dd>
        <dt className="text-ink-2">만료</dt><dd className="tabular text-ink">{formatDateTime(inv.expiresAt)}</dd>
      </dl>
      {acceptError ? <Alert tone="danger" live title={acceptError.message} /> : null}

      {inv.accountExists ? (
        signedInAsInvitee ? (
          <Button size="lg" loading={accept.isPending} onClick={() => accept.mutate({ token })}>
            현재 계정에 {roleLabel} 소속 추가
          </Button>
        ) : (
          <Alert tone="info" title="이미 가입된 이메일입니다">
            {inv.email} 계정으로 로그인한 뒤 이 초대 링크를 다시 열어 수락하세요. 초대로는 기존 계정의 비밀번호를 바꿀 수 없습니다.
            <div className="mt-3">
              <ButtonLink href="/login" size="sm">로그인</ButtonLink>
            </div>
          </Alert>
        )
      ) : (
        <form noValidate className="flex flex-col gap-5" onSubmit={form.handleSubmit((v) => accept.mutate({ token, name: v.name, password: v.password }))}>
          <Field id="inv-name" label="이름" required error={errors.name?.message}>
            <Input id="inv-name" autoComplete="name" invalid={!!errors.name} aria-describedby={describedBy("inv-name", { error: errors.name })} {...form.register("name")} />
          </Field>
          <Field id="inv-pw" label="비밀번호" required error={errors.password?.message} hint="15자 이상">
            <PasswordInput id="inv-pw" autoComplete="new-password" invalid={!!errors.password} aria-describedby={describedBy("inv-pw", { error: errors.password, hint: true })} {...form.register("password")} />
          </Field>
          <Field id="inv-pw2" label="비밀번호 확인" required error={errors.passwordConfirm?.message}>
            <PasswordInput id="inv-pw2" autoComplete="new-password" invalid={!!errors.passwordConfirm} aria-describedby={describedBy("inv-pw2", { error: errors.passwordConfirm })} {...form.register("passwordConfirm")} />
          </Field>
          <Button type="submit" size="lg" loading={accept.isPending}>계정 만들고 초대 수락</Button>
        </form>
      )}
    </div>
  );
}
