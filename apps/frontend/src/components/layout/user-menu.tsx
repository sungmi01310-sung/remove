"use client";

import { Building2, LogOut, Repeat, Settings } from "lucide-react";
import { useRouter } from "next/navigation";
import { Dropdown, type DropdownItem } from "@/components/ui/dropdown";
import { useLogout, useSwitchOrganization } from "@/features/auth/hooks";
import { useAuthStore } from "@/stores/auth-store";
import { useDemoSession } from "@/stores/demo-session-store";
import type { AppRole } from "./nav-config";
import { useShellMode } from "./shell-mode";

const ROLE_LABEL = { PATIENT: "환자", THERAPIST: "치료사", ADMIN: "관리자" } as const;

export function UserMenu({ role }: { role: AppRole }) {
  const router = useRouter();
  const mode = useShellMode();
  const exitDemo = useDemoSession((s) => s.exit);
  const enterDemo = useDemoSession((s) => s.enter);
  const logout = useLogout();
  const switchOrg = useSwitchOrganization();
  const memberships = useAuthStore((s) => s.memberships);
  const active = useAuthStore((s) => s.activeMembership);

  let items: DropdownItem[];
  if (mode === "demo") {
    const other: AppRole = role === "patient" ? "therapist" : "patient";
    items = [
      ...(role !== "admin" ? [{ id: "settings", label: "설정", icon: <Settings aria-hidden className="size-4" />, onSelect: () => router.push(`/${role}/settings`) }] : []),
      {
        id: "switch",
        label: other === "patient" ? "환자 데모로 전환" : "치료사 데모로 전환",
        icon: <Repeat aria-hidden className="size-4" />,
        onSelect: () => {
          enterDemo(other === "patient" ? "PATIENT" : "THERAPIST");
          router.push(`/${other}`);
        },
      },
      {
        id: "exit",
        label: "시연 모드 종료",
        icon: <LogOut aria-hidden className="size-4" />,
        danger: true,
        onSelect: () => {
          exitDemo();
          router.push("/login");
        },
      },
    ];
  } else {
    items = [
      { id: "settings", label: "내 계정 설정", icon: <Settings aria-hidden className="size-4" />, onSelect: () => router.push(`/${role}/settings`) },
      ...memberships
        .filter((m) => m.id !== active?.id)
        .map((m) => ({
          id: `org-${m.id}`,
          label: `${m.organizationName} · ${ROLE_LABEL[m.role]}(으)로 전환`,
          icon: <Building2 aria-hidden className="size-4" />,
          disabled: switchOrg.isPending,
          onSelect: () => switchOrg.mutate(m.id),
        })),
      {
        id: "logout",
        label: logout.isPending ? "로그아웃 중…" : "로그아웃",
        icon: <LogOut aria-hidden className="size-4" />,
        danger: true,
        disabled: logout.isPending,
        onSelect: () => logout.mutate(),
      },
    ];
  }

  return <Dropdown label={<span className="sr-only md:not-sr-only">메뉴</span>} ariaLabel="사용자 메뉴" items={items} />;
}
