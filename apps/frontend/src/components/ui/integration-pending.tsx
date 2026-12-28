import { Plug } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { Badge } from "./badge";

/** 이후 STEP에서 연결할 기능 표식. 버튼을 '동작하는 척' 만들지 않고 미연동 상태를 명시한다. */
export function PendingBadge({ step, className }: { step: string; className?: string }) {
  return (
    <Badge tone="neutral" className={className} icon={<Plug aria-hidden className="size-3.5" />}>
      {step} 연동 예정
    </Badge>
  );
}

export function IntegrationPending({ title, step, children, className }: { title: string; step: string; children?: ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-col gap-2 rounded-lg border border-dashed border-line-strong bg-surface px-5 py-5", className)}>
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-[15px] font-semibold text-ink">{title}</p>
        <PendingBadge step={step} />
      </div>
      {children ? <div className="text-sm leading-relaxed text-ink-2">{children}</div> : null}
    </div>
  );
}
