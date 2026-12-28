import type { Ref, TextareaHTMLAttributes } from "react";
import { controlClass } from "./field";

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  invalid?: boolean;
  ref?: Ref<HTMLTextAreaElement>;
}

export function Textarea({ invalid, className, ref, rows = 4, ...rest }: TextareaProps) {
  return <textarea ref={ref} rows={rows} aria-invalid={invalid || undefined} className={controlClass(invalid, `py-2.5 leading-relaxed ${className ?? ""}`)} {...rest} />;
}
