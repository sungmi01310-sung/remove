import { CircleAlert, CircleCheck, Info, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export type AlertTone = "info" | "success" | "warning" | "danger" | "demo";

const config: Record<AlertTone, { icon: typeof Info; cls: string; label: string }> = {
  info: { icon: Info, cls: "border-primary-100 bg-primary-50 text-navy", label: "안내" },
  success: { icon: CircleCheck, cls: "border-[#cde9d5] bg-success-50 text-[#14532d]", label: "완료" },
  warning: { icon: TriangleAlert, cls: "border-[#f6dcb5] bg-warning-50 text-[#78350f]", label: "주의" },
  danger: { icon: CircleAlert, cls: "border-[#f7caca] bg-danger-50 text-[#7f1d1d]", label: "오류" },
  demo: { icon: Info, cls: "border-[#f1d98f] bg-[#fffbeb] text-[#5c3b00]", label: "시연 모드" },
};

export interface AlertProps {
  tone?: AlertTone;
  title?: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
  /** 동적으로 나타나는 경고는 role=alert로 즉시 알린다 */
  live?: boolean;
}

export function Alert({ tone = "info", title, children, action, className, live }: AlertProps) {
  const { icon: Icon, cls, label } = config[tone];
  return (
    <div role={live ? "alert" : undefined} className={cn("flex gap-3 rounded-lg border px-4 py-3", cls, className)}>
      <Icon aria-hidden className="mt-0.5 size-5 shrink-0" />
      <div className="flex-1 text-sm leading-relaxed">
        <span className="sr-only">{label}: </span>
        {title ? <p className="font-semibold">{title}</p> : null}
        {children ? <div className={cn(title && "mt-0.5")}>{children}</div> : null}
      </div>
      {action ? <div className="shrink-0 self-center">{action}</div> : null}
    </div>
  );
}
