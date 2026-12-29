"use client";

import { CircleAlert, Clock, Lock, ShieldX, WifiOff } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import type { UserRole } from "@remove/shared-types";
import { Logo } from "@/components/brand/logo";
import { Button, ButtonLink } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useAuthStore } from "@/stores/auth-store";
import { bootstrapAuth, ROLE_HOME } from "./hooks";

const ROLE_LABEL: Record<UserRole, string> = { PATIENT: "환자", THERAPIST: "치료사", ADMIN: "관리자" };

export type GateScreen = "loading" | "login-required" | "forbidden" | "expired" | "server-error";

/** 인증 상태 화면 (보호 화면이 잠깐이라도 노출되지 않도록 판단 전에는 이 화면만 보여 준다) */
export function AuthStatusScreen({ screen, role, currentRole, next, onRetry }: { screen: GateScreen; role?: UserRole; currentRole?: UserRole; next?: string; onRetry?: () => void }) {
  const loginHref = `/login${next ? `?next=${encodeURIComponent(next)}` : ""}`;
  const content = {
    loading: { icon: <Spinner size="lg" label="" className="text-primary" />, title: "인증 확인 중", body: "로그인 상태를 확인하고 있습니다." },
    "login-required": { icon: <Lock aria-hidden className="size-10 text-navy" />, title: "로그인이 필요합니다", body: `${role ? ROLE_LABEL[role] + " 화면은" : "이 화면은"} 로그인한 사용자만 이용할 수 있습니다.` },
    forbidden: { icon: <ShieldX aria-hidden className="size-10 text-danger" />, title: "접근 권한이 없습니다", body: `현재 계정(${currentRole ? ROLE_LABEL[currentRole] : "-"})으로는 ${role ? ROLE_LABEL[role] : ""} 화면에 접근할 수 없습니다.` },
    expired: { icon: <Clock aria-hidden className="size-10 text-warning" />, title: "세션이 만료되었습니다", body: "보안을 위해 로그아웃되었습니다. 다시 로그인해주세요." },
    "server-error": { icon: <WifiOff aria-hidden className="size-10 text-ink-2" />, title: "서버에 연결할 수 없습니다", body: "인증 서버에 연결하지 못했습니다. 잠시 후 다시 시도해주세요." },
  }[screen];

  return (
    <main id="main" className="flex min-h-dvh flex-1 flex-col items-center justify-center gap-5 bg-canvas px-6 text-center" aria-busy={screen === "loading"}>
      <Link href="/" aria-label="RE:MOVE 홈">
        <Logo size="md" />
      </Link>
      <div role={screen === "loading" ? "status" : "alert"} className="flex max-w-md flex-col items-center gap-3">
        {content.icon}
        <h1 className="text-section font-bold text-navy">{content.title}</h1>
        <p className="text-[15px] leading-relaxed text-ink-2">{content.body}</p>
      </div>
      {screen === "login-required" || screen === "expired" ? (
        <div className="flex flex-wrap justify-center gap-2">
          <ButtonLink href={loginHref}>로그인</ButtonLink>
          <ButtonLink href="/login#demo" variant="secondary">
            데모 체험
          </ButtonLink>
        </div>
      ) : null}
      {screen === "forbidden" && currentRole ? <ButtonLink href={ROLE_HOME[currentRole]}>내 화면으로 이동</ButtonLink> : null}
      {screen === "server-error" ? (
        <Button onClick={onRetry} leadingIcon={<CircleAlert aria-hidden className="size-4" />}>
          다시 시도
        </Button>
      ) : null}
    </main>
  );
}

/**
 * 실제 인증 모드의 화면 접근 UX. Cookie 존재 여부가 아니라 서버 세션(GET /auth/me) 결과로 판단한다.
 * 이것은 UX일 뿐이며 실제 권한은 NestJS Guard·Policy가 모든 API에서 다시 검증한다.
 */
export function AuthGate({ role, children }: { role: UserRole; children: ReactNode }) {
  const status = useAuthStore((s) => s.status);
  const membership = useAuthStore((s) => s.activeMembership);
  const pathname = usePathname();

  useEffect(() => {
    if (status === "idle") void bootstrapAuth();
  }, [status]);

  if (status === "idle" || status === "loading") return <AuthStatusScreen screen="loading" />;
  if (status === "error") return <AuthStatusScreen screen="server-error" onRetry={() => void bootstrapAuth(true)} />;
  if (status === "expired") return <AuthStatusScreen screen="expired" role={role} next={pathname} />;
  if (status === "unauthenticated" || !membership) return <AuthStatusScreen screen="login-required" role={role} next={pathname} />;
  if (membership.role !== role) return <AuthStatusScreen screen="forbidden" role={role} currentRole={membership.role} />;
  return <>{children}</>;
}
