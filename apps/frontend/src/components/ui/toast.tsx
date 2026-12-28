"use client";

import { CheckCircle2, Info, TriangleAlert, X } from "lucide-react";
import { useEffect } from "react";
import { cn } from "@/lib/cn";
import { useToastStore, type ToastItem } from "@/stores/toast-store";

const icons = { success: CheckCircle2, error: TriangleAlert, info: Info } as const;
const tones = {
  success: "border-l-success",
  error: "border-l-danger",
  info: "border-l-primary",
} as const;

function ToastView({ toast }: { toast: ToastItem }) {
  const dismiss = useToastStore((s) => s.dismiss);
  const Icon = icons[toast.tone];
  useEffect(() => {
    // 오류 토스트는 사용자가 직접 닫는다(docs/07 §3).
    if (toast.tone === "error") return;
    const t = setTimeout(() => dismiss(toast.id), 4000);
    return () => clearTimeout(t);
  }, [toast, dismiss]);
  return (
    <li className={cn("pointer-events-auto flex w-full items-start gap-3 rounded-lg border border-line border-l-4 bg-surface p-4 shadow-lg animate-fade-in", tones[toast.tone])}>
      <Icon aria-hidden className={cn("mt-0.5 size-5 shrink-0", toast.tone === "success" ? "text-success" : toast.tone === "error" ? "text-danger" : "text-primary")} />
      <div className="flex-1">
        <p className="text-sm font-semibold text-ink">{toast.title}</p>
        {toast.description ? <p className="mt-0.5 text-sm text-ink-2">{toast.description}</p> : null}
      </div>
      <button type="button" onClick={() => dismiss(toast.id)} aria-label="알림 닫기" className="-m-1 inline-flex size-8 items-center justify-center rounded-md text-ink-2 hover:bg-canvas">
        <X aria-hidden className="size-4" />
      </button>
    </li>
  );
}

/** 루트 레이아웃에 1회 배치. 새 알림은 aria-live 영역으로 스크린 리더에 전달된다. */
export function Toaster() {
  const toasts = useToastStore((s) => s.toasts);
  return (
    <div aria-live="polite" aria-relevant="additions" className="pointer-events-none fixed inset-x-0 bottom-20 z-[90] flex justify-center px-4 md:bottom-6 md:justify-end md:px-6">
      <ol className="flex w-full max-w-sm flex-col gap-2">
        {toasts.map((t) => (
          <ToastView key={t.id} toast={t} />
        ))}
      </ol>
    </div>
  );
}
