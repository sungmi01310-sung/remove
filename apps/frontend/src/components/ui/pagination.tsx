"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/cn";

export interface PaginationProps {
  page: number;
  pageCount: number;
  onPageChange: (page: number) => void;
  totalItems?: number;
  className?: string;
}

export function Pagination({ page, pageCount, onPageChange, totalItems, className }: PaginationProps) {
  if (pageCount <= 1 && totalItems === undefined) return null;
  const pages = Array.from({ length: pageCount }, (_, i) => i + 1);
  const btn = "inline-flex size-10 items-center justify-center rounded-md text-sm font-semibold disabled:opacity-40";
  return (
    <nav aria-label="페이지 이동" className={cn("flex flex-wrap items-center justify-between gap-3", className)}>
      {totalItems !== undefined ? (
        <p className="text-sm text-ink-2" aria-live="polite">
          총 <span className="tabular font-semibold text-ink">{totalItems}</span>건 · {page}/{Math.max(pageCount, 1)} 페이지
        </p>
      ) : (
        <span />
      )}
      <ul className="flex items-center gap-1">
        <li>
          <button type="button" className={cn(btn, "text-ink hover:bg-canvas")} onClick={() => onPageChange(page - 1)} disabled={page <= 1} aria-label="이전 페이지">
            <ChevronLeft aria-hidden className="size-4" />
          </button>
        </li>
        {pages.map((p) => (
          <li key={p}>
            <button
              type="button"
              onClick={() => onPageChange(p)}
              aria-current={p === page ? "page" : undefined}
              aria-label={`${p} 페이지`}
              className={cn(btn, "tabular", p === page ? "bg-navy text-white" : "text-ink hover:bg-canvas")}
            >
              {p}
            </button>
          </li>
        ))}
        <li>
          <button type="button" className={cn(btn, "text-ink hover:bg-canvas")} onClick={() => onPageChange(page + 1)} disabled={page >= pageCount} aria-label="다음 페이지">
            <ChevronRight aria-hidden className="size-4" />
          </button>
        </li>
      </ul>
    </nav>
  );
}
