import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export interface PanelProps {
  title?: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  /** 헤더 아래 메타(출처·측정일) */
  meta?: ReactNode;
  as?: "section" | "div" | "article";
  className?: string;
  bodyClassName?: string;
  headingLevel?: 2 | 3;
}

/** 섹션 컨테이너. 카드 남용 대신 Panel + 구분선을 사용한다(docs/07 §3). */
export function Panel({ title, description, action, children, meta, as: Tag = "section", className, bodyClassName, headingLevel = 2 }: PanelProps) {
  const H = headingLevel === 2 ? "h2" : "h3";
  return (
    <Tag className={cn("rounded-lg border border-line bg-surface", className)}>
      {title || action ? (
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0">
            {title ? <H className="text-[17px] font-bold text-navy">{title}</H> : null}
            {description ? <p className="mt-0.5 text-sm text-ink-2">{description}</p> : null}
            {meta ? <div className="mt-1.5 text-[13px] text-ink-2">{meta}</div> : null}
          </div>
          {action ? <div className="flex shrink-0 items-center gap-2">{action}</div> : null}
        </header>
      ) : null}
      <div className={cn("px-5 py-4", bodyClassName)}>{children}</div>
    </Tag>
  );
}
