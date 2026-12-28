"use client";

import Link from "next/link";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Select } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { useDemoPlanStore } from "@/stores/demo-plan-store";
import type { RehabPlanRecord } from "@/types/domain";
import { formatDate } from "@/utils/format";

/** 재활 계획 목록 — 픽스처 + 이 탭에서 시연으로 등록·수정한 계획 */
export function PlanList({ plans }: { plans: RehabPlanRecord[] }) {
  const created = useDemoPlanStore((s) => s.created);
  const [status, setStatus] = useState("");
  const createdIds = new Set(created.map((c) => c.id));
  const all = [...created, ...plans.filter((p) => !createdIds.has(p.id))];
  const rows = all.filter((p) => !status || p.status === status);
  return (
    <div className="flex flex-col gap-4">
      <label className="flex items-center gap-2 self-start text-sm text-ink-2">
        상태
        <Select value={status} onChange={(e) => setStatus(e.target.value)} className="w-36" options={[{ value: "", label: "전체" }, { value: "ACTIVE", label: "진행 중" }, { value: "DRAFT", label: "임시 저장" }, { value: "SUPERSEDED", label: "이전 버전" }]} />
      </label>
      <div role="region" aria-label="재활 계획 표" tabIndex={0} className="overflow-x-auto rounded-lg border border-line bg-surface">
        <table className="w-full min-w-[760px] text-left text-sm">
          <caption className="sr-only">재활 계획 목록</caption>
          <thead className="bg-canvas text-[13px] text-ink-2">
            <tr><th scope="col" className="px-4 py-2.5">계획</th><th scope="col" className="px-4 py-2.5">환자</th><th scope="col" className="px-4 py-2.5">기간</th><th scope="col" className="px-4 py-2.5 text-right">운동 수</th><th scope="col" className="px-4 py-2.5">상태</th></tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((p) => (
              <tr key={p.id} className="hover:bg-primary-50/40">
                <td className="px-4 py-3">
                  {createdIds.has(p.id) ? (
                    <span className="font-semibold text-ink">{p.title}</span>
                  ) : (
                    <Link href={`/therapist/plans/${p.id}`} className="font-semibold text-primary hover:underline">{p.title}</Link>
                  )}
                  <span className="ml-2 font-mono text-[12px] text-ink-2">v{p.version}</span>
                  {createdIds.has(p.id) ? <Badge tone="demo" className="ml-2">이번 시연에서 저장</Badge> : null}
                </td>
                <td className="px-4 py-3"><span className="font-mono text-[12.5px]">{p.patientCode}</span> <span className="text-ink-2">{p.patientName}</span></td>
                <td className="tabular px-4 py-3 text-ink-2">{p.startDate ? formatDate(p.startDate) : "—"} ~ {p.endDate ? formatDate(p.endDate) : "—"}</td>
                <td className="tabular px-4 py-3 text-right">{p.items.length}</td>
                <td className="px-4 py-3"><StatusBadge kind="plan" status={p.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
