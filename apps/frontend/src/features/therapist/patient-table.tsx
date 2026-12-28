"use client";

import { ChevronRight, FilterX } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Pagination } from "@/components/ui/pagination";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { useTableState } from "@/hooks/use-table-state";
import type { PatientRecord, TherapistRecord } from "@/types/domain";
import { formatDate } from "@/utils/format";
import { SortHeader } from "./sort-header";

type Filters = { plan: string; therapist: string };

const searchText = (p: PatientRecord) => `${p.patientCode} ${p.displayName} ${p.programArea}`;
const filterFn = (p: PatientRecord, f: Filters) => (!f.plan || (f.plan === "NONE" ? p.planStatus == null : p.planStatus === f.plan)) && (!f.therapist || p.therapistId === f.therapist);

/** 담당 환자 목록 — 검색·필터·정렬·페이지네이션이 시연 데이터에서 실제로 동작한다. */
export function PatientTable({ patients, therapists, pageSize = 8 }: { patients: PatientRecord[]; therapists: TherapistRecord[]; pageSize?: number }) {
  const params = useSearchParams();
  const t = useTableState<PatientRecord, Filters>({
    rows: patients,
    pageSize,
    initialQuery: params.get("q") ?? "",
    initialFilters: { plan: "", therapist: "" },
    initialSort: { key: "patientCode", dir: "asc" },
    searchText,
    filter: filterFn,
  });
  const sh = (key: keyof PatientRecord & string, label: string, numeric?: boolean) => <SortHeader label={label} active={t.sort.key === key} dir={t.sort.dir} onClick={() => t.toggleSort(key)} numeric={numeric} />;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 md:flex-row md:items-end">
        <SearchInput label="환자 코드·가명·프로그램 검색" placeholder="환자 코드·가명·프로그램 검색" value={t.query} onChange={(e) => t.setQuery(e.target.value)} onClear={() => t.setQuery("")} className="md:w-80" />
        <div className="grid grid-cols-2 gap-3 md:flex">
          <label className="flex flex-col gap-1 text-[13px] font-semibold text-ink-2">
            재활 계획 상태
            <Select value={t.filters.plan} onChange={(e) => t.setFilter("plan", e.target.value)} options={[{ value: "", label: "전체" }, { value: "ACTIVE", label: "진행 중" }, { value: "DRAFT", label: "임시 저장" }, { value: "COMPLETED", label: "종료" }, { value: "NONE", label: "계획 없음" }]} className="md:w-36" />
          </label>
          <label className="flex flex-col gap-1 text-[13px] font-semibold text-ink-2">
            담당 치료사
            <Select value={t.filters.therapist} onChange={(e) => t.setFilter("therapist", e.target.value)} options={[{ value: "", label: "전체" }, ...therapists.map((th) => ({ value: th.id, label: th.displayName }))]} className="md:w-40" />
          </label>
        </div>
        {t.query || t.filters.plan || t.filters.therapist ? (
          <Button variant="ghost" size="sm" leadingIcon={<FilterX aria-hidden className="size-4" />} onClick={t.resetFilters} className="self-start md:self-auto">
            조건 초기화
          </Button>
        ) : null}
      </div>

      {t.total === 0 ? (
        <EmptyState title="조건에 맞는 환자가 없습니다" description="검색어나 필터를 바꿔 보세요." action={<Button size="sm" variant="secondary" onClick={t.resetFilters}>조건 초기화</Button>} />
      ) : (
        <>
          {/* 데스크톱: 테이블 */}
          <div role="region" aria-label="담당 환자 표" tabIndex={0} className="hidden overflow-x-auto rounded-lg border border-line bg-surface md:block">
            <table className="w-full min-w-[920px] text-left text-sm">
              <caption className="sr-only">담당 환자 목록 (시연 데이터). 열 머리글을 눌러 정렬합니다.</caption>
              <thead className="bg-canvas text-[13px] text-ink-2">
                <tr>
                  {sh("patientCode", "환자 코드")}
                  {sh("displayName", "이름(가명)")}
                  {sh("registeredAt", "등록일")}
                  {sh("therapistName", "담당 치료사")}
                  {sh("lastAssessmentAt", "최근 측정일")}
                  <th scope="col" className="border-b border-line px-4 py-2 font-semibold">재활 계획</th>
                  {sh("weeklyAdherence", "최근 수행 (7일)", true)}
                  <th scope="col" className="border-b border-line px-4 py-2 font-semibold"><span className="sr-only">상세보기</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {t.pageRows.map((p) => (
                  <tr key={p.id} className="hover:bg-primary-50/40">
                    <td className="px-4 py-3 font-mono text-[13px] text-ink">{p.patientCode}</td>
                    <td className="px-4 py-3">
                      <span className="font-semibold text-ink">{p.displayName}</span>
                      {p.pendingReviewCount > 0 ? <Badge tone="warning" className="ml-2">검토 {p.pendingReviewCount}</Badge> : null}
                      <span className="block text-[12.5px] text-ink-2">{p.programArea}</span>
                    </td>
                    <td className="tabular px-4 py-3 text-ink-2">{formatDate(p.registeredAt)}</td>
                    <td className="px-4 py-3 text-ink">{p.therapistName}</td>
                    <td className="tabular px-4 py-3 text-ink">{p.lastAssessmentAt ? formatDate(p.lastAssessmentAt) : <span className="text-ink-3">측정 없음</span>}</td>
                    <td className="px-4 py-3">{p.planStatus ? <StatusBadge kind="plan" status={p.planStatus} /> : <span className="text-ink-3">없음</span>}</td>
                    <td className="tabular px-4 py-3 text-right">{p.recentSessions.planned ? `${p.recentSessions.completed} / ${p.recentSessions.planned}회` : <span className="text-ink-3">—</span>}</td>
                    <td className="px-4 py-3 text-right">
                      <Link href={`/therapist/patients/${p.id}`} className="inline-flex min-h-9 items-center gap-1 rounded-md px-2 font-semibold text-primary hover:bg-primary-50">
                        상세보기<span className="sr-only"> — {p.patientCode}</span>
                        <ChevronRight aria-hidden className="size-4" />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {/* 모바일: 목록 */}
          <ul className="flex flex-col gap-2 md:hidden" aria-label="담당 환자 목록">
            {t.pageRows.map((p) => (
              <li key={p.id}>
                <Link href={`/therapist/patients/${p.id}`} className="flex items-center gap-3 rounded-lg border border-line bg-surface p-4">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2"><span className="font-semibold text-ink">{p.displayName}</span><span className="font-mono text-[12px] text-ink-2">{p.patientCode}</span></p>
                    <p className="mt-1 text-[13px] text-ink-2">{p.programArea} · 최근 측정 {p.lastAssessmentAt ? formatDate(p.lastAssessmentAt) : "없음"}</p>
                    <div className="mt-2 flex flex-wrap gap-2">{p.planStatus ? <StatusBadge kind="plan" status={p.planStatus} /> : null}{p.recentSessions.planned ? <Badge>7일 {p.recentSessions.completed}/{p.recentSessions.planned}회</Badge> : null}</div>
                  </div>
                  <ChevronRight aria-hidden className="size-5 text-ink-3" />
                </Link>
              </li>
            ))}
          </ul>
          <Pagination page={t.page} pageCount={t.pageCount} onPageChange={t.setPage} totalItems={t.total} />
        </>
      )}
    </div>
  );
}
