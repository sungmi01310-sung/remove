"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { Pagination } from "@/components/ui/pagination";
import { Panel } from "@/components/ui/panel";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { Table, TableContainer, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDate, formatDateTime } from "@/utils/format";
import { type PatientListQuery, rehabApi, rk } from "../api";
import { QueryState } from "../common";
import { PATIENT_STATUS, StatusPill } from "../labels";
import { useOrg } from "../use-org";

/** 담당 환자 목록(실제 API). 검색·필터·정렬·페이지네이션은 서버가 처리하고, 비담당·다른 기관 환자는 응답에 없다. */
export function PatientListReal() {
  const { orgId } = useOrg();
  const [search, setSearch] = useState("");
  const [q, setQ] = useState<PatientListQuery>({ page: 1, limit: 20, sortBy: "registeredAt", sortOrder: "desc" });
  const query = useQuery({ queryKey: rk.patients(orgId, q), queryFn: () => rehabApi.therapistPatients(q), placeholderData: keepPreviousData });
  const set = (patch: Partial<PatientListQuery>) => setQ((prev) => ({ ...prev, page: 1, ...patch }));

  return (
    <Panel title="담당 환자" description="활성 담당 관계가 있는 환자만 표시됩니다." bodyClassName="flex flex-col gap-4">
      <form
        role="search"
        className="grid gap-3 md:grid-cols-[1fr_180px_180px_200px]"
        onSubmit={(e) => {
          e.preventDefault();
          set({ search: search.trim() || undefined });
        }}
      >
        <SearchInput label="이름 또는 환자 코드 검색" placeholder="이름·환자 코드 (Enter)" value={search} onChange={(e) => setSearch(e.target.value)} onClear={() => { setSearch(""); set({ search: undefined }); }} />
        <Select aria-label="환자 상태" value={q.status ?? ""} onChange={(e) => set({ status: e.target.value || undefined })} options={[{ value: "", label: "전체 상태" }, ...Object.entries(PATIENT_STATUS).map(([v, e]) => ({ value: v, label: e.label }))]} />
        <Select aria-label="프로그램 상태" value={q.planStatus ?? ""} onChange={(e) => set({ planStatus: (e.target.value || undefined) as PatientListQuery["planStatus"] })} options={[{ value: "", label: "전체 프로그램" }, { value: "ACTIVE", label: "진행 중 프로그램 있음" }, { value: "NONE", label: "진행 중 프로그램 없음" }]} />
        <Select
          aria-label="정렬"
          value={`${q.sortBy}:${q.sortOrder}`}
          onChange={(e) => {
            const [sortBy, sortOrder] = e.target.value.split(":") as [PatientListQuery["sortBy"], PatientListQuery["sortOrder"]];
            set({ sortBy, sortOrder });
          }}
          options={[
            { value: "registeredAt:desc", label: "최근 등록순" },
            { value: "registeredAt:asc", label: "오래된 등록순" },
            { value: "displayName:asc", label: "이름순" },
            { value: "patientCode:asc", label: "환자 코드순" },
          ]}
        />
      </form>
      <QueryState query={query} isEmpty={(d) => d.items.length === 0} empty={{ title: q.search || q.status || q.planStatus ? "조건에 맞는 담당 환자가 없습니다" : "담당 중인 환자가 없습니다", description: "기관 관리자가 담당 치료사를 배정하면 이 목록에 표시됩니다." }} loadingLabel="담당 환자 불러오는 중">
        {(d) => (
          <>
            <div data-testid="assigned-patients">
            <TableContainer label="담당 환자 목록">
              <Table data-testid="patient-table">
                <THead>
                  <TR>
                    <TH>환자명</TH>
                    <TH>환자 코드</TH>
                    <TH>등록일</TH>
                    <TH numeric>진행 중 프로그램</TH>
                    <TH>최근 활동</TH>
                    <TH>상태</TH>
                    <TH className="text-right">상세</TH>
                  </TR>
                </THead>
                <TBody>
                  {d.items.map((p) => (
                    <TR key={p.patientId}>
                      <TD className="whitespace-nowrap font-semibold text-navy">{p.displayName}</TD>
                      <TD className="whitespace-nowrap font-mono text-[13px]">{p.patientCode}</TD>
                      <TD className="whitespace-nowrap">{formatDate(p.registeredAt)}</TD>
                      <TD numeric>{p.activePlanCount}</TD>
                      <TD>{p.lastActivityAt ? formatDateTime(p.lastActivityAt) : <span className="text-ink-3">기록 없음</span>}</TD>
                      <TD><StatusPill entry={PATIENT_STATUS[p.status]} /></TD>
                      <TD className="text-right">
                        <Link href={`/therapist/patients/${p.patientId}`} className="font-semibold text-primary hover:underline">
                          상세보기<span className="sr-only"> {p.displayName}</span>
                        </Link>
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </TableContainer>
            </div>
            <Pagination page={d.meta.page} pageCount={d.meta.totalPages} totalItems={d.meta.total} onPageChange={(page) => setQ((prev) => ({ ...prev, page }))} />
          </>
        )}
      </QueryState>
    </Panel>
  );
}
