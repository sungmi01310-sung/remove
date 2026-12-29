"use client";

import { useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Panel } from "@/components/ui/panel";
import { Table, TableContainer, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { rehabApi, rk } from "../api";
import { QueryState } from "../common";
import { useOrg } from "../use-org";

/** 담당 배정 현황(ADMIN) — 치료사별 담당 수와 미배정 환자. 배정·변경·종료는 환자 운영 화면에서 처리한다(기능 중복 없음). */
export function AssignmentsReal() {
  const { orgId } = useOrg();
  const therapists = useQuery({ queryKey: rk.therapists(orgId), queryFn: () => rehabApi.therapistOptions() });
  const summary = useQuery({ queryKey: rk.operational(orgId), queryFn: () => rehabApi.operationalSummary(orgId) });
  return (
    <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
      <Panel title="치료사별 담당 현황">
        <QueryState query={therapists} isEmpty={(d) => d.length === 0} empty={{ title: "치료사가 없습니다", description: "사용자 관리에서 치료사를 초대하세요." }}>
          {(rows) => (
            <TableContainer label="치료사별 담당 현황">
              <Table>
                <THead><TR><TH>치료사</TH><TH>코드</TH><TH>계정</TH><TH numeric>담당 환자</TH></TR></THead>
                <TBody>{rows.map((t) => <TR key={t.therapistId}><TD className="font-semibold text-navy">{t.displayName}</TD><TD className="font-mono text-[13px]">{t.therapistCode}</TD><TD>{t.accountStatus === "ACTIVE" ? <Badge tone="success">활성</Badge> : <Badge>비활성</Badge>}</TD><TD numeric>{t.activePatientCount}</TD></TR>)}</TBody>
              </Table>
            </TableContainer>
          )}
        </QueryState>
      </Panel>
      <Panel title="배정 요약">
        <QueryState query={summary}>
          {(s) => (
            <dl className="flex flex-col gap-2 text-[14px]">
              <div className="flex justify-between"><dt>담당 배정된 환자</dt><dd className="font-bold">{s.assignedPatientCount}</dd></div>
              <div className="flex justify-between"><dt>미배정 관리 중 환자</dt><dd className="font-bold">{s.unassignedActivePatientCount}</dd></div>
              <div className="flex justify-between"><dt>최근 30일 배정</dt><dd>{s.assignmentsCreated30d}</dd></div>
              <div className="flex justify-between"><dt>최근 30일 종료</dt><dd>{s.assignmentsEnded30d}</dd></div>
            </dl>
          )}
        </QueryState>
      </Panel>
    </div>
  );
}

/** 기관 운영 요약 카드(ADMIN 대시보드) — 임상 기록·이행률 없음 */
export function OperationalSummaryReal() {
  const { orgId } = useOrg();
  const q = useQuery({ queryKey: rk.operational(orgId), queryFn: () => rehabApi.operationalSummary(orgId) });
  const LABEL = { ACTIVE: "관리 중", ON_HOLD: "보류", DISCHARGED: "관리 종료", ARCHIVED: "보관" } as const;
  return (
    <Panel title="환자 운영 현황" description="인원·배정 현황만 집계합니다(임상 기록 미포함).">
      <QueryState query={q}>
        {(s) => (
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4" data-testid="operational-summary">
            {s.patientCounts.map((c) => <div key={c.status} className="rounded-lg bg-canvas p-3"><p className="text-[12.5px] text-ink-3">환자 · {LABEL[c.status]}</p><p className="text-xl font-bold text-navy">{c.count}</p></div>)}
            <div className="rounded-lg bg-canvas p-3"><p className="text-[12.5px] text-ink-3">활성 치료사</p><p className="text-xl font-bold text-navy">{s.activeTherapistCount}</p></div>
            <div className="rounded-lg bg-canvas p-3"><p className="text-[12.5px] text-ink-3">미배정 환자</p><p className="text-xl font-bold text-navy">{s.unassignedActivePatientCount}</p></div>
            <div className="rounded-lg bg-canvas p-3"><p className="text-[12.5px] text-ink-3">등록 대기 초대</p><p className="text-xl font-bold text-navy">{s.pendingPatientInvitationCount}</p></div>
          </div>
        )}
      </QueryState>
    </Panel>
  );
}
