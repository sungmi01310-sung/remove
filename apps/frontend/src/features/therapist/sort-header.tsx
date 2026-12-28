"use client";

import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import type { SortDir } from "@/hooks/use-table-state";
import { cn } from "@/lib/cn";

/** 정렬 가능한 열 머리글. aria-sort로 현재 정렬 상태를 알린다. */
export function SortHeader({ label, active, dir, onClick, numeric }: { label: string; active: boolean; dir: SortDir; onClick: () => void; numeric?: boolean }) {
  const Icon = !active ? ArrowUpDown : dir === "asc" ? ArrowUp : ArrowDown;
  return (
    <th scope="col" aria-sort={active ? (dir === "asc" ? "ascending" : "descending") : "none"} className={cn("whitespace-nowrap border-b border-line px-4 py-2 font-semibold", numeric && "text-right")}>
      <button type="button" onClick={onClick} className={cn("inline-flex min-h-8 items-center gap-1 rounded-sm hover:text-ink", active && "text-navy")}>
        {label}
        <Icon aria-hidden className="size-3.5" />
      </button>
    </th>
  );
}
