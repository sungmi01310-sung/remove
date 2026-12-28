import type { InputHTMLAttributes, ReactNode, Ref } from "react";
import { cn } from "@/lib/cn";

export interface RadioProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {
  label: ReactNode;
  description?: ReactNode;
  ref?: Ref<HTMLInputElement>;
}

export function Radio({ label, description, className, id, ref, ...rest }: RadioProps) {
  return (
    <label htmlFor={id} className={cn("flex min-h-11 cursor-pointer items-start gap-3 py-1.5", className)}>
      <input ref={ref} id={id} type="radio" className="mt-0.5 size-5 shrink-0 cursor-pointer accent-primary" {...rest} />
      <span className="flex flex-col gap-0.5">
        <span className="text-[15px] text-ink">{label}</span>
        {description ? <span className="text-[13px] text-ink-2">{description}</span> : null}
      </span>
    </label>
  );
}

/** 카드형 선택지 (가입 구분 등). 내부는 네이티브 radio이므로 화살표 키 탐색이 기본 동작한다. */
export function RadioCard({ label, description, className, id, ref, ...rest }: RadioProps) {
  return (
    <label
      htmlFor={id}
      className={cn(
        "relative flex cursor-pointer flex-col gap-1 rounded-lg border border-line-strong bg-surface p-4 transition-colors",
        "has-[:checked]:border-primary has-[:checked]:bg-primary-50 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-primary",
        className,
      )}
    >
      <input ref={ref} id={id} type="radio" className="absolute right-4 top-4 size-5 accent-primary" {...rest} />
      <span className="pr-8 text-base font-semibold text-ink">{label}</span>
      {description ? <span className="pr-8 text-[13px] text-ink-2">{description}</span> : null}
    </label>
  );
}
