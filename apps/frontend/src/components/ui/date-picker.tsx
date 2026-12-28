import type { InputHTMLAttributes, Ref } from "react";
import { controlClass } from "./field";

export interface DatePickerProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {
  invalid?: boolean;
  ref?: Ref<HTMLInputElement>;
}

/**
 * 날짜 입력. 네이티브 date input을 사용한다 — 브라우저 달력, 키보드 입력, 스크린 리더 지원을 별도 라이브러리 없이 제공.
 * 값 형식은 shared-types IsoDate(YYYY-MM-DD)와 같다.
 */
export function DatePicker({ invalid, className, ref, ...rest }: DatePickerProps) {
  return <input ref={ref} type="date" aria-invalid={invalid || undefined} className={controlClass(invalid, `h-11 tabular ${className ?? ""}`)} {...rest} />;
}
