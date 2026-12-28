"use client";

import { useMemo, useState } from "react";

export type SortDir = "asc" | "desc";

export interface TableStateOptions<T, F extends Record<string, string>> {
  rows: T[];
  pageSize: number;
  initialQuery?: string;
  initialFilters: F;
  initialSort: { key: keyof T & string; dir: SortDir };
  /** 검색 대상 문자열 */
  searchText: (row: T) => string;
  /** 필터 적용 (값 ""은 전체) */
  filter: (row: T, filters: F) => boolean;
}

/** 검색 → 필터 → 정렬 → 페이지네이션. 조건이 바뀌면 1페이지로 돌아간다. */
export function useTableState<T, F extends Record<string, string>>(o: TableStateOptions<T, F>) {
  const [query, setQueryRaw] = useState(o.initialQuery ?? "");
  const [filters, setFiltersRaw] = useState<F>(o.initialFilters);
  const [sort, setSort] = useState(o.initialSort);
  const [page, setPage] = useState(1);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const res = o.rows.filter((r) => (!q || o.searchText(r).toLowerCase().includes(q)) && o.filter(r, filters));
    const dir = sort.dir === "asc" ? 1 : -1;
    return [...res].sort((a, b) => {
      const av = a[sort.key] as unknown;
      const bv = b[sort.key] as unknown;
      if (av == null && bv == null) return 0;
      if (av == null) return 1; // 값 없음은 항상 뒤
      if (bv == null) return -1;
      if (typeof av === "number" && typeof bv === "number") return (av - bv) * dir;
      return String(av).localeCompare(String(bv), "ko") * dir;
    });
    // o.searchText/o.filter는 호출부에서 고정 함수로 전달한다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [o.rows, query, filters, sort]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / o.pageSize));
  const safePage = Math.min(page, pageCount);
  const pageRows = filtered.slice((safePage - 1) * o.pageSize, safePage * o.pageSize);

  return {
    query,
    setQuery: (v: string) => (setQueryRaw(v), setPage(1)),
    filters,
    setFilter: <K extends keyof F>(k: K, v: F[K]) => (setFiltersRaw((f) => ({ ...f, [k]: v })), setPage(1)),
    resetFilters: () => (setFiltersRaw(o.initialFilters), setQueryRaw(""), setPage(1)),
    sort,
    toggleSort: (key: keyof T & string) => setSort((s) => ({ key, dir: s.key === key && s.dir === "asc" ? "desc" : "asc" })),
    page: safePage,
    setPage,
    pageCount,
    total: filtered.length,
    pageRows,
  };
}
