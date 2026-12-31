"use client";

import { X } from "lucide-react";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { cn } from "@/lib/cn";

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  size?: "sm" | "md" | "lg";
  /** drawer: 화면 오른쪽(모바일은 하단)에서 열리는 패널 */
  variant?: "modal" | "drawer";
  className?: string;
}

/**
 * 네이티브 <dialog>.showModal() 기반 모달.
 * - 배경 inert 처리와 포커스 가두기(focus trap)를 브라우저가 보장한다.
 * - Esc로 닫기, 닫힐 때 열기 전 포커스 위치로 복귀.
 */
export function Dialog({ open, onClose, title, description, children, footer, size = "md", variant = "modal", className }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const restoreRef = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) {
      restoreRef.current = document.activeElement as HTMLElement | null;
      if (typeof el.showModal === "function") el.showModal();
      else el.setAttribute("open", "");
    } else if (!open && el.open) {
      if (typeof el.close === "function") el.close();
      else el.removeAttribute("open");
      restoreRef.current?.focus?.();
    }
  }, [open]);

  // 열린 채로 화면이 바뀌면 이전 화면이 숨겨진 상태로 남아 새 화면의 입력을 막는다. 숨겨지거나 사라질 때 닫는다
  useEffect(() => {
    const el = ref.current;
    return () => {
      if (el?.open && typeof el.close === "function") el.close();
    };
  }, []);

  const width = { sm: "max-w-md", md: "max-w-lg", lg: "max-w-3xl" }[size];

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={description ? descId : undefined}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className={cn(
        "bg-surface p-0 text-ink shadow-lg backdrop:backdrop-blur-[1px]",
        variant === "modal" && cn("m-auto w-[calc(100%-2rem)] rounded-lg animate-fade-in", width),
        variant === "drawer" &&
          "fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-none w-full max-w-md rounded-none [animation:rm-drawer-in_200ms_var(--ease-out-soft)]",
        className,
      )}
    >
      {open ? (
        <div className={cn("flex flex-col", variant === "drawer" ? "h-full" : "max-h-[85dvh]")}>
          <header className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
            <div>
              <h2 id={titleId} className="text-lg font-bold text-navy">
                {title}
              </h2>
              {description ? (
                <p id={descId} className="mt-1 text-sm text-ink-2">
                  {description}
                </p>
              ) : null}
            </div>
            <button type="button" onClick={onClose} aria-label="닫기" className="-mr-2 inline-flex size-10 items-center justify-center rounded-md text-ink-2 hover:bg-canvas">
              <X aria-hidden className="size-5" />
            </button>
          </header>
          <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
          {footer ? <footer className="flex flex-wrap justify-end gap-2 border-t border-line px-5 py-3">{footer}</footer> : null}
        </div>
      ) : null}
    </dialog>
  );
}
