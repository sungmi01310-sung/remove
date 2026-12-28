import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export type BadgeTone = "neutral" | "info" | "success" | "warning" | "danger" | "ai" | "demo" | "navy";

const tones: Record<BadgeTone, string> = {
  neutral: "bg-canvas text-ink-2 border-line",
  info: "bg-primary-50 text-primary border-primary-100",
  success: "bg-success-50 text-success border-[#cde9d5]",
  warning: "bg-warning-50 text-warning border-[#f6dcb5]",
  danger: "bg-danger-50 text-[#b91c1c] border-[#f7caca]",
  ai: "bg-ai-50 text-ai border-[#ddd8f4]",
  demo: "bg-[#fff7e0] text-[#7a4a00] border-[#f1d98f]",
  navy: "bg-navy text-white border-navy",
};

export interface BadgeProps {
  tone?: BadgeTone;
  children: ReactNode;
  /** 색 외 구분 수단: 앞에 붙는 기호/아이콘 */
  icon?: ReactNode;
  className?: string;
}

export function Badge({ tone = "neutral", children, icon, className }: BadgeProps) {
  return (
    <span className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded-sm border px-2 py-0.5 text-[12.5px] font-semibold leading-5", tones[tone], className)}>
      {icon}
      {children}
    </span>
  );
}
