"use client";

import { useId, useRef, type ReactNode } from "react";
import { cn } from "@/lib/cn";

export interface TabItem {
  id: string;
  label: ReactNode;
  /** 탭 옆 카운트 등 */
  meta?: ReactNode;
}

export interface TabsProps {
  items: TabItem[];
  value: string;
  onValueChange: (id: string) => void;
  ariaLabel: string;
  /** 패널 렌더 함수 — 선택된 탭만 렌더한다 */
  children?: (activeId: string) => ReactNode;
  variant?: "underline" | "segmented";
  className?: string;
}

/** WAI-ARIA Tabs: ←→ 이동, Home/End, 자동 활성화. 좁은 화면에서는 가로 스크롤. */
export function Tabs({ items, value, onValueChange, ariaLabel, children, variant = "underline", className }: TabsProps) {
  const baseId = useId();
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});

  const focusAt = (index: number) => {
    const next = items[(index + items.length) % items.length];
    if (!next) return;
    onValueChange(next.id);
    refs.current[next.id]?.focus();
  };

  return (
    <div className={className}>
      <div
        role="tablist"
        aria-label={ariaLabel}
        className={cn(
          "flex overflow-x-auto [scrollbar-width:thin]",
          variant === "underline" ? "gap-1 border-b border-line" : "inline-flex gap-1 rounded-lg bg-canvas p-1",
        )}
      >
        {items.map((item, index) => {
          const selected = item.id === value;
          return (
            <button
              key={item.id}
              ref={(el) => {
                refs.current[item.id] = el;
              }}
              id={`${baseId}-tab-${item.id}`}
              role="tab"
              type="button"
              aria-selected={selected}
              aria-controls={children ? `${baseId}-panel-${item.id}` : undefined}
              tabIndex={selected ? 0 : -1}
              onClick={() => onValueChange(item.id)}
              onKeyDown={(e) => {
                if (e.key === "ArrowRight") { e.preventDefault(); focusAt(index + 1); }
                else if (e.key === "ArrowLeft") { e.preventDefault(); focusAt(index - 1); }
                else if (e.key === "Home") { e.preventDefault(); focusAt(0); }
                else if (e.key === "End") { e.preventDefault(); focusAt(items.length - 1); }
              }}
              className={cn(
                "inline-flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap px-3.5 text-[15px] font-semibold transition-colors",
                variant === "underline" &&
                  (selected ? "border-b-2 border-primary text-primary" : "border-b-2 border-transparent text-ink-2 hover:text-ink"),
                variant === "segmented" && cn("min-h-10 rounded-md", selected ? "bg-surface text-navy shadow-sm" : "text-ink-2 hover:text-ink"),
              )}
            >
              {item.label}
              {item.meta}
            </button>
          );
        })}
      </div>
      {children ? (<div role="tabpanel" id={`${baseId}-panel-${value}`} aria-labelledby={`${baseId}-tab-${value}`} tabIndex={0} className="pt-5 focus-visible:outline-offset-4">
        {children(value)}
      </div>) : null}
    </div>
  );
}
