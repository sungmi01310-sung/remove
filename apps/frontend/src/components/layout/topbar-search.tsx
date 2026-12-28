"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { SearchInput } from "@/components/ui/search-input";

/** 치료사 상단 검색 → 환자 목록 검색으로 이동 (Demo 데이터 검색) */
export function TopbarSearch() {
  const router = useRouter();
  const [q, setQ] = useState("");
  return (
    <form
      className="hidden flex-1 md:block md:max-w-md"
      onSubmit={(e) => {
        e.preventDefault();
        router.push(`/therapist/patients?q=${encodeURIComponent(q.trim())}`);
      }}
    >
      <SearchInput label="환자 코드 또는 가명 검색" placeholder="환자 코드·가명 검색 (예: DEMO-P-003)" value={q} onChange={(e) => setQ(e.target.value)} onClear={() => setQ("")} />
    </form>
  );
}
