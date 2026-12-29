"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, UserPlus } from "lucide-react";
import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Panel } from "@/components/ui/panel";
import { Skeleton } from "@/components/ui/skeleton";
import { authKeys, organizationApi } from "@/features/auth/api/auth.api";
import { ApiError } from "@/lib/api-client";
import { useAuthStore } from "@/stores/auth-store";
import { toast } from "@/stores/toast-store";
import { formatDateTime } from "@/utils/format";

const ROLE = { PATIENT: "환자", THERAPIST: "치료사", ADMIN: "관리자" } as const;
const INV = { PENDING: "대기", ACCEPTED: "수락", REVOKED: "폐기", EXPIRED: "만료" } as const;

/** 실제 기관 구성원·초대 관리 (ADMIN, 자기 기관). 임상 정보는 없다. */
export function AdminMembers() {
  const membership = useAuthStore((s) => s.activeMembership)!;
  const orgId = membership.organizationId;
  const qc = useQueryClient();
  const members = useQuery({ queryKey: authKeys.org(orgId, "members"), queryFn: () => organizationApi.members(orgId) });
  const invitations = useQuery({ queryKey: authKeys.org(orgId, "invitations"), queryFn: () => organizationApi.invitations(orgId) });
  const [email, setEmail] = useState("");
  const [devLink, setDevLink] = useState<string | null>(null);

  const setStatus = useMutation({
    mutationFn: (v: { membershipId: string; status: "ACTIVE" | "INACTIVE" }) => organizationApi.setMemberStatus(orgId, v.membershipId, v.status),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: authKeys.org(orgId, "members") });
      toast.success(r.status === "INACTIVE" ? `비활성화했습니다 (세션 ${r.revokedSessions}개 종료)` : "활성화했습니다");
    },
    onError: (e) => toast.error("변경하지 못했습니다", e instanceof ApiError ? e.message : undefined),
  });
  const invite = useMutation({
    mutationFn: () => organizationApi.createInvitation(orgId, { email: email.trim(), role: "THERAPIST" }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: authKeys.org(orgId, "invitations") });
      setEmail("");
      setDevLink(r.devInvitationToken ? `${window.location.origin}/invite#token=${r.devInvitationToken}` : null);
      toast.success("초대를 만들었습니다", r.devInvitationToken ? "개발 환경: 아래 링크를 초대 대상에게 전달하세요." : "이메일 발송은 아직 연동되지 않았습니다.");
    },
  });
  const inviteError = invite.error instanceof ApiError ? invite.error : null;

  return (
    <div className="flex flex-col gap-6">
      <Panel title="치료사 초대" description={`${membership.organizationName}에 치료사를 초대합니다. 일회성 링크이며 72시간 후 만료됩니다.`}>
        <form
          className="flex flex-col gap-3 md:flex-row md:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            if (email.trim()) invite.mutate();
          }}
        >
          <Field id="invite-email" label="초대할 이메일" className="md:w-96">
            <Input id="invite-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="therapist@example.com" />
          </Field>
          <Button type="submit" leadingIcon={<UserPlus aria-hidden className="size-4" />} loading={invite.isPending} disabled={!email.trim()}>
            초대 만들기
          </Button>
        </form>
        {inviteError ? <Alert tone="danger" live className="mt-3" title={inviteError.message} /> : null}
        {devLink ? (
          <Alert tone="warning" className="mt-3" title="개발 환경 전용 초대 링크 (이메일 미연동)">
            <p className="break-all font-mono text-[12.5px]">{devLink}</p>
            <Button size="sm" variant="secondary" className="mt-2" leadingIcon={<Copy aria-hidden className="size-4" />} onClick={() => void navigator.clipboard?.writeText(devLink).then(() => toast.info("복사했습니다"))}>
              링크 복사
            </Button>
            <p className="mt-2 text-[12.5px]">운영 환경에서는 토큰이 응답에 포함되지 않으며 이메일 발송으로 전달해야 합니다.</p>
          </Alert>
        ) : null}
        <div className="mt-4">
          <h3 className="text-[14px] font-bold text-navy">최근 초대</h3>
          {invitations.isPending ? <Skeleton className="mt-2 h-16 w-full" /> : (
            <ul className="mt-2 divide-y divide-line text-sm">
              {(invitations.data ?? []).map((i) => (
                <li key={i.id} className="flex flex-wrap items-center gap-3 py-2">
                  <span className="min-w-[12rem] flex-1 text-ink">{i.email}</span>
                  <Badge tone={i.status === "PENDING" ? "info" : i.status === "ACCEPTED" ? "success" : "neutral"}>{INV[i.status]}</Badge>
                  <span className="tabular text-[12.5px] text-ink-2">만료 {formatDateTime(i.expiresAt)}</span>
                </li>
              ))}
              {invitations.data?.length === 0 ? <li className="py-2 text-ink-3">초대 기록이 없습니다.</li> : null}
            </ul>
          )}
        </div>
      </Panel>

      <Panel title="기관 구성원" description="계정 메타데이터만 표시합니다(측정·상담 기록 없음). 비활성화하면 해당 소속으로 열린 세션이 즉시 종료됩니다.">
        {members.isPending ? (
          <Skeleton className="h-48 w-full" label="구성원 불러오는 중" />
        ) : members.isError ? (
          <Alert tone="danger">구성원 목록을 불러오지 못했습니다.</Alert>
        ) : (
          <div role="region" aria-label="기관 구성원 표" tabIndex={0} className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-sm">
              <caption className="sr-only">기관 구성원</caption>
              <thead className="text-[12.5px] text-ink-2">
                <tr className="border-b border-line"><th scope="col" className="py-2">이름</th><th scope="col" className="py-2">이메일</th><th scope="col" className="py-2">역할</th><th scope="col" className="py-2">소속 상태</th><th scope="col" className="py-2">최근 로그인</th><th scope="col" className="py-2"><span className="sr-only">관리</span></th></tr>
              </thead>
              <tbody className="divide-y divide-line">
                {members.data.map((m) => {
                  const self = m.membershipId === membership.id;
                  return (
                    <tr key={m.membershipId}>
                      <td className="py-2.5 font-medium">{m.name}{self ? <Badge tone="info" className="ml-2">나</Badge> : null}</td>
                      <td className="py-2.5 font-mono text-[12.5px] text-ink-2">{m.email}</td>
                      <td className="py-2.5">{ROLE[m.role]}</td>
                      <td className="py-2.5"><Badge tone={m.membershipStatus === "ACTIVE" ? "success" : "neutral"}>{m.membershipStatus === "ACTIVE" ? "활성" : m.membershipStatus === "INVITED" ? "초대됨" : "비활성"}</Badge></td>
                      <td className="tabular py-2.5 text-ink-2">{m.lastLoginAt ? formatDateTime(m.lastLoginAt) : "기록 없음"}</td>
                      <td className="py-2.5 text-right">
                        {self ? null : (
                          <Button
                            size="sm"
                            variant="ghost"
                            className={m.membershipStatus === "ACTIVE" ? "text-danger" : undefined}
                            disabled={setStatus.isPending}
                            onClick={() => setStatus.mutate({ membershipId: m.membershipId, status: m.membershipStatus === "ACTIVE" ? "INACTIVE" : "ACTIVE" })}
                          >
                            {m.membershipStatus === "ACTIVE" ? "비활성화" : "활성화"}<span className="sr-only"> — {m.name}</span>
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}

export function AdminAuditLogs() {
  const orgId = useAuthStore((s) => s.activeMembership)!.organizationId;
  const logs = useQuery({ queryKey: authKeys.org(orgId, "audit"), queryFn: () => organizationApi.auditLogs(orgId) });
  if (logs.isPending) return <Skeleton className="h-64 w-full" label="감사 로그 불러오는 중" />;
  if (logs.isError) return <Alert tone="danger">감사 로그를 불러오지 못했습니다.</Alert>;
  return (
    <div role="region" aria-label="감사 로그 표" tabIndex={0} className="overflow-x-auto rounded-lg border border-line bg-surface">
      <table className="w-full min-w-[820px] text-left text-sm">
        <caption className="sr-only">기관 감사 로그 (최근 100건)</caption>
        <thead className="bg-canvas text-[13px] text-ink-2"><tr><th scope="col" className="px-4 py-2.5">시각</th><th scope="col" className="px-4 py-2.5">행위자</th><th scope="col" className="px-4 py-2.5">행위</th><th scope="col" className="px-4 py-2.5">대상</th><th scope="col" className="px-4 py-2.5">결과</th></tr></thead>
        <tbody className="divide-y divide-line font-mono text-[12.5px]">
          {logs.data.map((l) => (
            <tr key={l.id} className={l.result === "FAILURE" ? "bg-danger-50/50" : undefined}>
              <td className="tabular px-4 py-2.5">{formatDateTime(l.createdAt)}</td>
              <td className="px-4 py-2.5 font-sans text-sm">{l.actorName ?? "시스템/익명"}</td>
              <td className="px-4 py-2.5">{l.action}</td>
              <td className="px-4 py-2.5">{l.resourceType}{l.resourceId ? `:${l.resourceId.slice(0, 8)}…` : ""}</td>
              <td className={`px-4 py-2.5 ${l.result === "FAILURE" ? "font-bold text-[#b91c1c]" : "text-success"}`}>{l.result === "FAILURE" ? "× FAILURE" : "✓ SUCCESS"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function AdminOverviewReal() {
  const m = useAuthStore((s) => s.activeMembership)!;
  const ov = useQuery({ queryKey: authKeys.org(m.organizationId, "overview"), queryFn: () => organizationApi.overview(m.organizationId) });
  if (ov.isPending) return <Skeleton className="h-24 w-full" />;
  if (ov.isError) return <Alert tone="danger">기관 정보를 불러오지 못했습니다.</Alert>;
  const count = (role: string) => ov.data.memberCounts.filter((c) => c.role === role && c.status === "ACTIVE").reduce((a, c) => a + c.count, 0);
  return (
    <Panel title={`${ov.data.name} (실제 데이터)`} description={`slug ${ov.data.slug} · ${ov.data.isDemo ? "시연 기관" : "운영 기관"} · ${ov.data.isActive ? "활성" : "비활성"}`} className="mb-6">
      <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        {[["관리자", count("ADMIN")], ["치료사", count("THERAPIST")], ["환자", count("PATIENT")], ["활성 세션", ov.data.activeSessions]].map(([k, v]) => (
          <div key={k as string}><dt className="text-[13px] text-ink-2">{k}</dt><dd className="tabular text-2xl font-bold text-navy">{v}</dd></div>
        ))}
      </dl>
    </Panel>
  );
}
