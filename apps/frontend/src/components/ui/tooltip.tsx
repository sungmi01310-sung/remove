"use client";

import { useId, type ReactNode } from "react";
import { cn } from "@/lib/cn";

/**
 * CSS 기반 툴팁: hover와 키보드 focus 모두에서 표시되며 aria-describedby로 연결된다.
 * 필수 정보는 툴팁에만 두지 않는다(터치 기기에서 hover 불가).
 */
export function Tooltip({ content, children, side = "top", className }: { content: ReactNode; children: ReactNode; side?: "top" | "bottom"; className?: string }) {
  const id = useId();
  return (
    <span className={cn("group/tt relative inline-flex", className)} aria-describedby={id}>
      {children}
      <span
        id={id}
        role="tooltip"
        className={cn(
          "pointer-events-none invisible absolute left-1/2 z-50 w-max max-w-64 -translate-x-1/2 rounded-md bg-navy px-2.5 py-1.5 text-xs font-medium leading-relaxed text-white opacity-0 shadow-md transition-opacity",
          "group-hover/tt:visible group-hover/tt:opacity-100 group-focus-within/tt:visible group-focus-within/tt:opacity-100",
          side === "top" ? "bottom-full mb-2" : "top-full mt-2",
        )}
      >
        {content}
      </span>
    </span>
  );
}
