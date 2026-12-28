"use client";

import { ChevronDown } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";

export interface DropdownItem {
  id: string;
  label: string;
  icon?: ReactNode;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
}

export interface DropdownProps {
  label: ReactNode;
  /** 아이콘만 있는 트리거의 접근성 이름 */
  ariaLabel?: string;
  items: DropdownItem[];
  align?: "start" | "end";
  triggerClassName?: string;
}

/** 메뉴 버튼 패턴(WAI-ARIA menu button): ↑↓ 이동, Home/End, Esc 닫기, 바깥 클릭 닫기 */
export function Dropdown({ label, ariaLabel, items, align = "end", triggerClassName }: DropdownProps) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const menuId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (!open) return;
    itemRefs.current[active]?.focus();
  }, [open, active]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const enabled = items.map((it, i) => (it.disabled ? -1 : i)).filter((i) => i >= 0);
  const move = (dir: 1 | -1) => {
    const pos = enabled.indexOf(active);
    setActive(enabled[(pos + dir + enabled.length) % enabled.length] ?? 0);
  };

  const close = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };

  return (
    <div ref={rootRef} className="relative inline-block">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={ariaLabel}
        onClick={() => {
          setActive(enabled[0] ?? 0);
          setOpen((v) => !v);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive(enabled[0] ?? 0);
            setOpen(true);
          }
        }}
        className={cn("inline-flex h-10 items-center gap-1.5 rounded-md px-3 text-sm font-medium text-ink hover:bg-canvas", triggerClassName)}
      >
        {label}
        <ChevronDown aria-hidden className={cn("size-4 transition-transform", open && "rotate-180")} />
      </button>
      {open ? (
        <div
          id={menuId}
          role="menu"
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); move(1); }
            else if (e.key === "ArrowUp") { e.preventDefault(); move(-1); }
            else if (e.key === "Home") { e.preventDefault(); setActive(enabled[0] ?? 0); }
            else if (e.key === "End") { e.preventDefault(); setActive(enabled.at(-1) ?? 0); }
            else if (e.key === "Escape" || e.key === "Tab") close();
          }}
          className={cn(
            "absolute z-50 mt-1 min-w-48 rounded-lg border border-line bg-surface py-1 shadow-md animate-fade-in",
            align === "end" ? "right-0" : "left-0",
          )}
        >
          {items.map((it, i) => (
            <button
              key={it.id}
              ref={(el) => {
                itemRefs.current[i] = el;
              }}
              type="button"
              role="menuitem"
              tabIndex={i === active ? 0 : -1}
              disabled={it.disabled}
              onClick={() => {
                it.onSelect();
                close();
              }}
              className={cn(
                "flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm hover:bg-canvas focus:bg-primary-50 focus:outline-none disabled:opacity-50",
                it.danger ? "text-danger" : "text-ink",
              )}
            >
              {it.icon}
              {it.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
