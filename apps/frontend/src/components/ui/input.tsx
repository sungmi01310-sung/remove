import type { InputHTMLAttributes, Ref } from "react";
import { controlClass } from "./field";

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  invalid?: boolean;
  /** 입력 오른쪽 단위 표시 (예: "회", "°") */
  unit?: string;
  ref?: Ref<HTMLInputElement>;
}

export function Input({ invalid, unit, className, ref, ...rest }: InputProps) {
  const input = <input ref={ref} aria-invalid={invalid || undefined} className={controlClass(invalid, `h-11 ${unit ? "pr-12" : ""} ${className ?? ""}`)} {...rest} />;
  if (!unit) return input;
  return (
    <div className="relative">
      {input}
      <span aria-hidden className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-ink-2">
        {unit}
      </span>
    </div>
  );
}
