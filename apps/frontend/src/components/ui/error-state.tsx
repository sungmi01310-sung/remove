import { CircleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export function ErrorState({ title = "문제가 발생했습니다", description, code, action, className }: { title?: string; description?: ReactNode; code?: string; action?: ReactNode; className?: string }) {
  return (
    <div role="alert" className={cn("flex flex-col items-center gap-3 rounded-lg border border-[#f7caca] bg-danger-50 px-6 py-8 text-center", className)}>
      <CircleAlert aria-hidden className="size-8 text-danger" />
      <p className="text-base font-semibold text-[#7f1d1d]">{title}</p>
      {description ? <p className="max-w-md text-sm text-[#7f1d1d]">{description}</p> : null}
      {code ? <p className="font-mono text-xs text-[#991b1b]">오류 코드: {code}</p> : null}
      {action}
    </div>
  );
}
