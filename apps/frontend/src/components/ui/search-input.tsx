import { Search, X } from "lucide-react";
import type { InputHTMLAttributes, Ref } from "react";
import { cn } from "@/lib/cn";
import { controlClass } from "./field";

export interface SearchInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {
  /** 시각적으로 숨겨진 레이블(접근성 이름) */
  label: string;
  onClear?: () => void;
  ref?: Ref<HTMLInputElement>;
}

export function SearchInput({ label, onClear, className, value, ref, ...rest }: SearchInputProps) {
  return (
    <div role="search" className={cn("relative", className)}>
      <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" />
      <input ref={ref} type="search" aria-label={label} value={value} className={controlClass(false, "h-11 pl-9 pr-10 [&::-webkit-search-cancel-button]:hidden")} {...rest} />
      {onClear && value ? (
        <button type="button" onClick={onClear} aria-label="검색어 지우기" className="absolute right-1.5 top-1/2 inline-flex size-8 -translate-y-1/2 items-center justify-center rounded-md text-ink-2 hover:bg-canvas">
          <X aria-hidden className="size-4" />
        </button>
      ) : null}
    </div>
  );
}
