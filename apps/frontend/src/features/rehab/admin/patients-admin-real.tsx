"use client";

import type { PatientStatus } from "@remove/shared-types";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, UserPlus } from "lucide-react";
import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Pagination } from "@/components/ui/pagination";
import { Panel } from "@/components/ui/panel";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { Table, TableContainer, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { toast } from "@/stores/toast-store";
import { formatDate, formatDateTime } from "@/utils/format";
import { type PatientListQuery, rehabApi, rk } from "../api";
import { MutationError, QueryState } from "../common";
import { PATIENT_STATUS, StatusPill } from "../labels";
import { useOrg } from "../use-org";

const ACCOUNT = { ACTIVE: "활성", INVITED: "초대됨", INACTIVE: "비활성" } as const;

/**
 * 기관 환자 운영(ADMIN, 실제 API) — 등록(일회성 초대)·운영 목록·관리 상태·담당 배정.
 * 평가·자기보고·피드백·프로그램·AI 기록은 이 화면과 응답에 포함되지 않는다.
 */
export function PatientsAdminReal() {
  const { orgId } = useOrg();
  const [search, setSearch] = useState("");
  const [q, setQ] = useState<PatientListQuery>({ page: 1, limit: 20, sortBy: "registeredAt", sortOrder: "desc" });
  const list = useQuery({ queryKey: rk.patients(orgId, { admin: true, ...q }), queryFn: () => rehabApi.adminPatients(q), placeholderData: keepPreviousData });
  const [selected, setSelected] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-6">
      <RegisterPanel />
      <PendingInvitations />
      <Panel title="기관 환자 운영 목록" description="운영 목적의 최소 정보만 표시합니다." bodyClassName="flex flex-col gap-4">
        <form role="search" className="grid gap-3 md:grid-cols-[1fr_200px]" onSubmit={(e) => { e.preventDefault(); setQ((x) => ({ ...x, page: 1, search: search.trim() || undefined })); }}>
          <SearchInput label="이름 또는 환자 코드 검색" placeholder="이름·환자 코드 (Enter)" value={search} onChange={(e) => setSearch(e.target.value)} onClear={() => { setSearch(""); setQ((x) => ({ ...x, page: 1, search: undefined })); }} />
          <Select aria-label="관리 상태" value={q.status ?? ""} onChange={(e) => setQ((x) => ({ ...x, page: 1, status: e.target.value || undefined }))} options={[{ value: "", label: "전체 상태" }, ...Object.entries(PATIENT_STATUS).map(([value, e]) => ({ value, label: e.label }))]} />
        </form>
        <QueryState query={list} isEmpty={(d) => d.items.length === 0} empty={{ title: "환자가 없습니다" }}>
          {(d) => (
            <>
              <TableContainer label="기관 환자 운영 목록">
                <Table data-testid="admin-patient-table">
                  <THead><TR><TH>환자</TH><TH>환자 코드</TH><TH>관리 상태</TH><TH>계정</TH><TH>담당 치료사</TH><TH>등록일</TH><TH className="text-right">관리</TH></TR></THead>
                  <TBody>
                    {d.items.map((p) => (
                      <TR key={p.patientId}>
                        <TD className="whitespace-nowrap font-semibold text-navy">{p.displayName}</TD>
                        <TD className="whitespace-nowrap font-mono text-[13px]">{p.patientCode}</TD>
                        <TD><StatusPill entry={PATIENT_STATUS[p.status]} /></TD>
                        <TD>{ACCOUNT[p.accountStatus]}</TD>
                        <TD>{p.assignedTherapists.map((t) => t.displayName).join(", ") || <Badge tone="warning">미배정</Badge>}</TD>
                        <TD className="whitespace-nowrap">{formatDate(p.registeredAt)}</TD>
                        <TD className="text-right"><Button size="sm" variant="ghost" onClick={() => setSelected(p.patientId)}>관리<span className="sr-only"> {p.displayName}</span></Button></TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </TableContainer>
              <Pagination page={d.meta.page} pageCount={d.meta.totalPages} totalItems={d.meta.total} onPageChange={(page) => setQ((x) => ({ ...x, page }))} />
            </>
          )}
        </QueryState>
      </Panel>
      {selected ? <PatientAdminDrawer patientId={selected} onClose={() => setSelected(null)} /> : null}
    </div>
  );
}

function RegisterPanel() {
  const { orgId, membership } = useOrg();
  const qc = useQueryClient();
  const [f, setF] = useState({ email: "", displayName: "", patientCode: "", birthYear: "" });
  const [link, setLink] = useState<string | null>(null);
  const reg = useMutation({
    mutationFn: () => rehabApi.registerPatient({ email: f.email.trim(), displayName: f.displayName.trim(), patientCode: f.patientCode.trim(), birthYear: f.birthYear ? Number(f.birthYear) : null }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: rk.invitations(orgId) });
      void qc.invalidateQueries({ queryKey: rk.operational(orgId) });
      setLink(r.devInvitationToken ? `${window.location.origin}/invite#token=${r.devInvitationToken}` : null);
      setF({ email: "", displayName: "", patientCode: "", birthYear: "" });
      toast.success("환자 등록 초대를 만들었습니다", "초대를 수락하면 환자로 등록됩니다.");
    },
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  return (
    <Panel title="환자 등록" description={`${membership?.organizationName ?? ""}에 환자를 등록합니다. 이메일만으로 기존 계정을 연결하지 않으며, 기존 계정은 본인이 로그인한 뒤 수락해야 합니다.`}>
      <form className="grid gap-3 md:grid-cols-[1.4fr_1fr_1fr_120px_auto] md:items-end" onSubmit={(e) => { e.preventDefault(); reg.mutate(); }} data-testid="register-patient-form">
        <Field id="rp-email" label="초대 이메일" required><Input id="rp-email" type="email" value={f.email} onChange={set("email")} /></Field>
        <Field id="rp-name" label="표시 이름(가명 권장)" required><Input id="rp-name" value={f.displayName} onChange={set("displayName")} maxLength={100} /></Field>
        <Field id="rp-code" label="환자 코드" required><Input id="rp-code" value={f.patientCode} onChange={set("patientCode")} maxLength={40} /></Field>
        <Field id="rp-year" label="출생연도"><Input id="rp-year" type="number" min={1900} max={2100} value={f.birthYear} onChange={set("birthYear")} /></Field>
        <Button type="submit" leadingIcon={<UserPlus aria-hidden className="size-4" />} loading={reg.isPending} disabled={!f.email.trim() || !f.displayName.trim() || !f.patientCode.trim()}>등록 초대</Button>
      </form>
      <div className="mt-3"><MutationError error={reg.error} /></div>
      {link ? (
        <Alert tone="warning" className="mt-3" title="개발 환경 전용 초대 링크 (이메일 미연동)">
          <p className="break-all font-mono text-[12.5px]" data-testid="patient-invite-link">{link}</p>
          <Button size="sm" variant="secondary" className="mt-2" leadingIcon={<Copy aria-hidden className="size-4" />} onClick={() => void navigator.clipboard?.writeText(link).then(() => toast.info("복사했습니다"))}>링크 복사</Button>
        </Alert>
      ) : null}
    </Panel>
  );
}

function PendingInvitations() {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: rk.invitations(orgId), queryFn: () => rehabApi.pendingInvitations() });
  const revoke = useMutation({ mutationFn: (id: string) => rehabApi.revokeInvitation(id), onSuccess: () => void qc.invalidateQueries({ queryKey: rk.invitations(orgId) }) });
  if (!q.data?.length) return null;
  return (
    <Panel title="등록 대기 중인 환자 초대">
      <ul className="flex flex-col gap-2 text-[14px]">
        {q.data.map((i) => (
          <li key={i.invitationId} className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2">
            <span><span className="font-semibold text-navy">{i.displayName}</span> · <span className="font-mono">{i.patientCode}</span> · {i.email}</span>
            <span className="flex items-center gap-2"><Badge tone={i.status === "EXPIRED" ? "neutral" : "warning"}>{i.status === "EXPIRED" ? "만료" : `대기 · ${formatDateTime(i.expiresAt)}까지`}</Badge><Button size="sm" variant="ghost" loading={revoke.isPending && revoke.variables === i.invitationId} onClick={() => revoke.mutate(i.invitationId)}>취소</Button></span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function PatientAdminDrawer({ patientId, onClose }: { patientId: string; onClose: () => void }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const detail = useQuery({ queryKey: [...rk.patient(orgId, patientId), "operational"], queryFn: () => rehabApi.patientOperational(patientId) });
  const history = useQuery({ queryKey: rk.assignments(orgId, patientId), queryFn: () => rehabApi.assignments(patientId) });
  const therapists = useQuery({ queryKey: rk.therapists(orgId), queryFn: () => rehabApi.therapistOptions() });
  const [therapistId, setTherapistId] = useState("");
  const [replaceId, setReplaceId] = useState("");
  const [status, setStatus] = useState<PatientStatus | "">("");
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: rk.patient(orgId, patientId) });
    void qc.invalidateQueries({ queryKey: rk.assignments(orgId, patientId) });
    void qc.invalidateQueries({ queryKey: rk.patientsAll(orgId) });
    void qc.invalidateQueries({ queryKey: rk.therapists(orgId) });
    void qc.invalidateQueries({ queryKey: rk.operational(orgId) });
  };
  const assign = useMutation({ mutationFn: () => rehabApi.assign(patientId, therapistId, replaceId || undefined), onSuccess: () => { refresh(); setTherapistId(""); setReplaceId(""); toast.success(replaceId ? "담당 치료사를 변경했습니다" : "담당 치료사를 배정했습니다"); } });
  const end = useMutation({ mutationFn: (id: string) => rehabApi.endAssignment(patientId, id), onSuccess: () => { refresh(); toast.success("담당 관계를 종료했습니다", "종료 즉시 해당 치료사의 접근이 차단됩니다."); } });
  const changeStatus = useMutation({ mutationFn: () => rehabApi.setPatientStatus(patientId, status), onSuccess: () => { refresh(); setStatus(""); toast.success("관리 상태를 변경했습니다", "기존 기록은 삭제되지 않습니다."); } });
  const active = history.data?.filter((a) => a.status === "ACTIVE") ?? [];
  return (
    <Drawer open onClose={onClose} title="환자 운영 관리">
      <QueryState query={detail}>
        {(p) => (
          <div className="flex flex-col gap-5" data-testid="admin-patient-drawer">
            <div>
              <p className="font-mono text-[13px] text-ink-3">{p.patientCode}</p>
              <h3 className="text-lg font-bold text-navy">{p.displayName}</h3>
              <div className="mt-1 flex flex-wrap gap-2"><StatusPill entry={PATIENT_STATUS[p.status]} /><Badge>계정 {ACCOUNT[p.accountStatus]}</Badge><Badge>배정 이력 {p.assignmentHistoryCount}건</Badge></div>
              <p className="mt-2 text-[12.5px] text-ink-3">임상 기록(평가·자기보고·피드백·AI 분석)은 관리자에게 표시되지 않습니다.</p>
            </div>
            <section className="flex flex-col gap-2">
              <h4 className="text-[14px] font-bold text-navy">담당 치료사 배정 · 변경</h4>
              <Field id="as-therapist" label="치료사">
                <Select id="as-therapist" value={therapistId} onChange={(e) => setTherapistId(e.target.value)} options={[{ value: "", label: "치료사 선택" }, ...(therapists.data ?? []).map((t) => ({ value: t.therapistId, label: `${t.displayName} (${t.therapistCode}) · 담당 ${t.activePatientCount}명${t.accountStatus !== "ACTIVE" ? " · 비활성" : ""}`, disabled: t.accountStatus !== "ACTIVE" }))]} />
              </Field>
              {active.length ? (
                <Field id="as-replace" label="기존 담당 종료(변경 시)">
                  <Select id="as-replace" value={replaceId} onChange={(e) => setReplaceId(e.target.value)} options={[{ value: "", label: "추가 배정(기존 유지)" }, ...active.map((a) => ({ value: a.id, label: `${a.therapist.displayName} → 변경` }))]} />
                </Field>
              ) : null}
              <MutationError error={assign.error} />
              <Button loading={assign.isPending} disabled={!therapistId || assign.isPending} onClick={() => assign.mutate()} data-testid="assign-therapist">{replaceId ? "담당 변경" : "배정"}</Button>
            </section>
            <section>
              <h4 className="text-[14px] font-bold text-navy">담당 이력</h4>
              <QueryState query={history} isEmpty={(d) => d.length === 0} empty={{ title: "배정 이력이 없습니다" }}>
                {(rows) => (
                  <ul className="mt-2 flex flex-col gap-2 text-[13.5px]">
                    {rows.map((a) => (
                      <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-line px-3 py-2">
                        <span><span className="font-semibold">{a.therapist.displayName}</span> · {formatDate(a.assignedAt)} ~ {a.endedAt ? formatDate(a.endedAt) : "현재"}{a.endReason ? ` (${a.endReason})` : ""}</span>
                        {a.status === "ACTIVE" ? <Button size="sm" variant="danger" loading={end.isPending && end.variables === a.id} onClick={() => window.confirm("담당 관계를 종료할까요? 종료 즉시 해당 치료사는 환자 정보에 접근할 수 없습니다.") && end.mutate(a.id)}>종료</Button> : <Badge>종료</Badge>}
                      </li>
                    ))}
                  </ul>
                )}
              </QueryState>
              <MutationError error={end.error} />
            </section>
            <section className="flex flex-col gap-2">
              <h4 className="text-[14px] font-bold text-navy">관리 상태</h4>
              <Select aria-label="새 관리 상태" value={status} onChange={(e) => setStatus(e.target.value as PatientStatus)} options={[{ value: "", label: "상태 선택" }, ...Object.entries(PATIENT_STATUS).filter(([v]) => v !== p.status).map(([value, e]) => ({ value, label: e.label }))]} />
              <p className="text-[12.5px] text-ink-3">보관(ARCHIVED)은 활성 담당 관계를 종료합니다. 진행 중인 프로그램이 있으면 관리 종료·보관할 수 없습니다(치료사가 먼저 종료).</p>
              <MutationError error={changeStatus.error} />
              <Button variant="secondary" loading={changeStatus.isPending} disabled={!status || changeStatus.isPending} onClick={() => changeStatus.mutate()}>상태 변경</Button>
            </section>
          </div>
        )}
      </QueryState>
    </Drawer>
  );
}
