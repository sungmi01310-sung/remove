import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export interface FieldProps {
  id: string;
  label: ReactNode;
  hint?: ReactNode;
  error?: string;
  required?: boolean;
  /** 입력 오른쪽에 표시할 단위 등 */
  className?: string;
  children: ReactNode;
}

/** 레이블·도움말·오류를 입력과 연결한다. 오류는 아이콘 문자와 텍스트로 표시(색만으로 구분하지 않음). */
export function Field({ id, label, hint, error, required, className, children }: FieldProps) {
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <label htmlFor={id} className="text-sm font-semibold text-ink">
        {label}
        {required ? (
          <span className="ml-1 text-danger" aria-hidden>
            *
          </span>
        ) : null}
        {required ? <span className="sr-only"> (필수)</span> : null}
      </label>
      {children}
      {hint && !error ? (
        <p id={`${id}-hint`} className="text-[13px] text-ink-2">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} role="alert" className="flex items-start gap-1 text-[13px] font-medium text-danger">
          <span aria-hidden>⚠</span>
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function describedBy(id: string, opts: { hint?: unknown; error?: unknown }) {
  return [opts.error ? `${id}-error` : null, opts.hint && !opts.error ? `${id}-hint` : null].filter(Boolean).join(" ") || undefined;
}

export const controlClass = (invalid?: boolean, className?: string) =>
  cn(
    "w-full rounded-md border bg-surface px-3 text-[15px] text-ink placeholder:text-ink-3 transition-colors",
    "focus:border-primary focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-primary",
    "disabled:cursor-not-allowed disabled:bg-canvas disabled:text-ink-3",
    invalid ? "border-danger" : "border-line-strong hover:border-ink-3",
    className,
  );
