import type { Ref, SelectHTMLAttributes } from "react";
import { controlClass } from "./field";

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  options: SelectOption[];
  placeholder?: string;
  invalid?: boolean;
  ref?: Ref<HTMLSelectElement>;
}

/** 네이티브 select — 모바일 접근성과 키보드 동작을 브라우저 기본으로 보장한다. */
export function Select({ options, placeholder, invalid, className, ref, ...rest }: SelectProps) {
  return (
    <select ref={ref} aria-invalid={invalid || undefined} className={controlClass(invalid, `h-11 appearance-auto pr-8 ${className ?? ""}`)} {...rest}>
      {placeholder ? <option value="">{placeholder}</option> : null}
      {options.map((o) => (
        <option key={o.value} value={o.value} disabled={o.disabled}>
          {o.label}
        </option>
      ))}
    </select>
  );
}
