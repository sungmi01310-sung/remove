"use client";

import { LogOut, Repeat, Settings } from "lucide-react";
import { useRouter } from "next/navigation";
import { Dropdown } from "@/components/ui/dropdown";
import { useDemoSession } from "@/stores/demo-session-store";
import type { AppRole } from "./nav-config";

export function UserMenu({ role }: { role: AppRole }) {
  const router = useRouter();
  const exit = useDemoSession((s) => s.exit);
  const enter = useDemoSession((s) => s.enter);
  const other: AppRole = role === "patient" ? "therapist" : "patient";
  return (
    <Dropdown
      label={<span className="sr-only md:not-sr-only">메뉴</span>}
      ariaLabel="사용자 메뉴"
      items={[
        ...(role !== "admin"
          ? [{ id: "settings", label: "설정", icon: <Settings aria-hidden className="size-4" />, onSelect: () => router.push(`/${role}/settings`) }]
          : []),
        {
          id: "switch",
          label: other === "patient" ? "환자 데모로 전환" : "치료사 데모로 전환",
          icon: <Repeat aria-hidden className="size-4" />,
          onSelect: () => {
            enter(other === "patient" ? "PATIENT" : "THERAPIST");
            router.push(`/${other}`);
          },
        },
        {
          id: "exit",
          label: "시연 모드 종료",
          icon: <LogOut aria-hidden className="size-4" />,
          danger: true,
          onSelect: () => {
            exit();
            router.push("/login");
          },
        },
      ]}
    />
  );
}
