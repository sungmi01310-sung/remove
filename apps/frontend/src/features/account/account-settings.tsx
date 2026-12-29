"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LogOut, MonitorSmartphone } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { describedBy, Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Panel } from "@/components/ui/panel";
import { Skeleton } from "@/components/ui/skeleton";
import { accountApi, authApi, authKeys } from "@/features/auth/api/auth.api";
import { PasswordInput } from "@/features/auth/password-input";
import { changePasswordSchema, type ChangePasswordInput } from "@/features/auth/schemas";
import { ApiError } from "@/lib/api-client";
import { useAuthStore } from "@/stores/auth-store";
import { toast } from "@/stores/toast-store";
import { formatDateTime } from "@/utils/format";

function ProfileSection() {
  const qc = useQueryClient();
  const profile = useQuery({ queryKey: authKeys.profile, queryFn: accountApi.profile });
  const [name, setName] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (n: string) => accountApi.updateProfile(n),
    onSuccess: (p) => {
      qc.setQueryData(authKeys.profile, p);
      useAuthStore.getState().updateUserName(p.name);
      setName(null);
      toast.success("이름을 변경했습니다");
    },
  });
  if (profile.isPending) return <Skeleton className="h-40 w-full" label="프로필 불러오는 중" />;
  if (profile.isError) return <Alert tone="danger">프로필을 불러오지 못했습니다.</Alert>;
  const p = profile.data;
  const value = name ?? p.name;
  const invalid = value.trim().length < 2 || value.trim().length > 50;
  return (
    <Panel title="프로필" description="이메일·역할·소속은 직접 변경할 수 없습니다.">
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!invalid) save.mutate(value.trim());
        }}
      >
        <dl className="grid gap-3 text-sm sm:grid-cols-3">
          <div><dt className="text-ink-2">이메일</dt><dd className="font-medium text-ink">{p.email}</dd></div>
          <div><dt className="text-ink-2">가입일</dt><dd className="tabular text-ink">{formatDateTime(p.createdAt)}</dd></div>
          <div><dt className="text-ink-2">최근 로그인</dt><dd className="tabular text-ink">{p.lastLoginAt ? formatDateTime(p.lastLoginAt) : "—"}</dd></div>
        </dl>
        <Field id="profile-name" label="이름" required error={invalid && name !== null ? "이름은 2~50자로 입력하세요." : undefined}>
          <Input id="profile-name" value={value} onChange={(e) => setName(e.target.value)} invalid={invalid && name !== null} autoComplete="name" />
        </Field>
        <Button type="submit" className="self-start" disabled={name === null || invalid} loading={save.isPending}>저장</Button>
      </form>
    </Panel>
  );
}

function PasswordSection() {
  const router = useRouter();
  const qc = useQueryClient();
  const form = useForm<ChangePasswordInput>({ resolver: zodResolver(changePasswordSchema), mode: "onTouched", defaultValues: { currentPassword: "", newPassword: "", newPasswordConfirm: "" } });
  const { errors } = form.formState;
  const change = useMutation({
    mutationFn: (v: ChangePasswordInput) => authApi.changePassword({ currentPassword: v.currentPassword, newPassword: v.newPassword }),
    onSuccess: () => {
      qc.clear();
      useAuthStore.getState().setUnauthenticated();
      router.replace("/login?passwordChanged=1");
    },
  });
  const apiError = change.error instanceof ApiError ? change.error : null;
  return (
    <Panel title="비밀번호 변경" description="변경하면 이 기기를 포함한 모든 기기에서 로그아웃되고 다시 로그인해야 합니다.">
      <form noValidate className="grid gap-4 md:grid-cols-3" onSubmit={form.handleSubmit((v) => change.mutate(v))}>
        <Field id="cur-pw" label="현재 비밀번호" required error={errors.currentPassword?.message}>
          <PasswordInput id="cur-pw" autoComplete="current-password" invalid={!!errors.currentPassword} aria-describedby={describedBy("cur-pw", { error: errors.currentPassword })} {...form.register("currentPassword")} />
        </Field>
        <Field id="new-pw" label="새 비밀번호" required error={errors.newPassword?.message} hint="15자 이상">
          <PasswordInput id="new-pw" autoComplete="new-password" invalid={!!errors.newPassword} aria-describedby={describedBy("new-pw", { error: errors.newPassword, hint: true })} {...form.register("newPassword")} />
        </Field>
        <Field id="new-pw2" label="새 비밀번호 확인" required error={errors.newPasswordConfirm?.message}>
          <PasswordInput id="new-pw2" autoComplete="new-password" invalid={!!errors.newPasswordConfirm} aria-describedby={describedBy("new-pw2", { error: errors.newPasswordConfirm })} {...form.register("newPasswordConfirm")} />
        </Field>
        {apiError ? <Alert tone="danger" live className="md:col-span-3" title={apiError.code === "AUTH_INVALID_CREDENTIALS" ? "현재 비밀번호가 올바르지 않습니다." : apiError.message} /> : null}
        <Button type="submit" className="justify-self-start md:col-span-3" loading={change.isPending}>비밀번호 변경</Button>
      </form>
    </Panel>
  );
}

function SessionsSection() {
  const router = useRouter();
  const qc = useQueryClient();
  const [confirmAll, setConfirmAll] = useState(false);
  const sessions = useQuery({ queryKey: authKeys.sessions, queryFn: authApi.sessions });
  const revoke = useMutation({
    mutationFn: authApi.revokeSession,
    onSuccess: (r) => {
      if (r.current) {
        qc.clear();
        useAuthStore.getState().setUnauthenticated();
        router.replace("/login?loggedOut=1");
        return;
      }
      void qc.invalidateQueries({ queryKey: authKeys.sessions });
      toast.success("세션을 종료했습니다");
    },
    onError: () => toast.error("세션을 종료하지 못했습니다"),
  });
  const logoutAll = useMutation({
    mutationFn: authApi.logoutAll,
    onSuccess: () => {
      qc.clear();
      useAuthStore.getState().setUnauthenticated();
      router.replace("/login?loggedOut=1");
    },
    onError: () => toast.error("모든 기기에서 로그아웃하지 못했습니다", "다시 시도해주세요."),
  });

  return (
    <Panel
      title="로그인 세션"
      description="이 계정으로 로그인한 기기 목록입니다. 모르는 기기가 있으면 종료하세요."
      action={
        <Button size="sm" variant="secondary" className="text-danger" leadingIcon={<LogOut aria-hidden className="size-4" />} onClick={() => setConfirmAll(true)}>
          모든 기기에서 로그아웃
        </Button>
      }
    >
      {sessions.isPending ? (
        <Skeleton className="h-24 w-full" label="세션 불러오는 중" />
      ) : sessions.isError ? (
        <Alert tone="danger">세션 목록을 불러오지 못했습니다.</Alert>
      ) : (
        <ul className="divide-y divide-line">
          {sessions.data.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-3 py-3">
              <MonitorSmartphone aria-hidden className="size-5 text-ink-2" />
              <div className="min-w-[12rem] flex-1">
                <p className="flex flex-wrap items-center gap-2 text-[15px] font-medium text-ink">
                  {s.device}
                  {s.current ? <Badge tone="info">현재 기기</Badge> : null}
                </p>
                <p className="tabular text-[12.5px] text-ink-2">
                  로그인 {formatDateTime(s.createdAt)} · 최근 활동 {formatDateTime(s.lastSeenAt)} · 만료 {formatDateTime(s.expiresAt)}
                </p>
              </div>
              <Button size="sm" variant="ghost" className="text-danger" onClick={() => revoke.mutate(s.id)} disabled={revoke.isPending} aria-label={`${s.device} 세션 종료${s.current ? " (현재 기기 — 로그아웃됩니다)" : ""}`}>
                {s.current ? "로그아웃" : "종료"}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Dialog
        open={confirmAll}
        onClose={() => setConfirmAll(false)}
        title="모든 기기에서 로그아웃할까요?"
        description="이 기기를 포함한 모든 세션이 종료됩니다."
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmAll(false)}>취소</Button>
            <Button variant="danger" loading={logoutAll.isPending} onClick={() => logoutAll.mutate()}>모두 로그아웃</Button>
          </>
        }
      />
    </Panel>
  );
}

/** 실제 계정 설정 (STEP 05): 프로필 · 비밀번호 변경 · 세션 관리 */
export function AccountSettings() {
  return (
    <div className="flex flex-col gap-5">
      <ProfileSection />
      <PasswordSection />
      <SessionsSection />
    </div>
  );
}
