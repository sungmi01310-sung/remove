"use client";

import { useId } from "react";
import { cn } from "@/lib/cn";

export interface SwitchProps {
  checked: boolean;
  onCheckedChange: (next: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
  id?: string;
}

export function Switch({ checked, onCheckedChange, label, description, disabled, id }: SwitchProps) {
  const autoId = useId();
  const switchId = id ?? autoId;
  return (
    <div className="flex min-h-11 items-center justify-between gap-4 py-1">
      <div className="flex flex-col">
        <label htmlFor={switchId} className="text-[15px] font-medium text-ink">
          {label}
        </label>
        {description ? <span id={`${switchId}-desc`} className="text-[13px] text-ink-2">{description}</span> : null}
      </div>
      <button
        id={switchId}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-describedby={description ? `${switchId}-desc` : undefined}
        disabled={disabled}
        onClick={() => onCheckedChange(!checked)}
        className={cn(
          "relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border-2 border-transparent transition-colors disabled:opacity-50",
          checked ? "bg-primary" : "bg-line-strong",
        )}
      >
        <span aria-hidden className={cn("inline-block size-5 rounded-full bg-white shadow-sm transition-transform", checked ? "translate-x-5" : "translate-x-0.5")} />
        <span className="sr-only">{checked ? "켜짐" : "꺼짐"}</span>
      </button>
    </div>
  );
}
