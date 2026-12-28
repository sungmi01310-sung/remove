import type { InputHTMLAttributes, ReactNode, Ref } from "react";
import { cn } from "@/lib/cn";

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {
  label: ReactNode;
  description?: ReactNode;
  invalid?: boolean;
  ref?: Ref<HTMLInputElement>;
}

export function Checkbox({ label, description, invalid, className, id, ref, ...rest }: CheckboxProps) {
  return (
    <label htmlFor={id} className={cn("flex min-h-11 cursor-pointer items-start gap-3 py-1.5", className)}>
      <input
        ref={ref}
        id={id}
        type="checkbox"
        aria-invalid={invalid || undefined}
        className={cn("mt-0.5 size-5 shrink-0 cursor-pointer rounded-sm accent-primary", invalid && "outline outline-2 outline-danger")}
        {...rest}
      />
      <span className="flex flex-col gap-0.5">
        <span className="text-[15px] text-ink">{label}</span>
        {description ? <span className="text-[13px] text-ink-2">{description}</span> : null}
      </span>
    </label>
  );
}
