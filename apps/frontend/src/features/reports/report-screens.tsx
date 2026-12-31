"use client";

import {
  type CreateReportRequest, REPORT_KIND_DEFINITIONS, REPORT_KINDS, REPORT_STATUS_LABELS, REPORT_WORKING_STATUSES, type ReportDetail, type ReportKind, type ReportReviewDecision, type ReportSectionKey, type ReportSummary, type ReportVersionDetail, type ReportVersionStatus,
} from "@remove/shared-types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Plus } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Pagination } from "@/components/ui/pagination";
import { Panel } from "@/components/ui/panel";
import { Select } from "@/components/ui/select";
import { Table, TableContainer, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import type { PeriodFilter } from "@/features/analytics/api";
import { msText } from "@/features/analytics/labels";
import { PeriodPicker, Stats, useAnalytics } from "@/features/analytics/parts";
import { rehabApi } from "@/features/rehab/api";
import { ClinicalDisclaimer, MutationError, QueryState } from "@/features/rehab/common";
import { newRequestId, useOrg } from "@/features/rehab/use-org";
import { ApiError } from "@/lib/api-client";
import { toast } from "@/stores/toast-store";
import { formatDateTime } from "@/utils/format";
import { reportKeys, reportsApi } from "./api";
import { ReportDocument } from "./report-document";

const TONE: Record<ReportVersionStatus, BadgeTone> = { DRAFT: "neutral", WAITING_FOR_REVIEW: "warning", APPROVED: "info", QUEUED: "info", GENERATING: "info", VALIDATING: "info", READY: "success", FAILED: "danger", REVOKED: "neutral", DELETING: "neutral", DELETED: "neutral" };
const SECTION_LABEL: Record<ReportSectionKey, string> = { POSTURE: "자세", MOTION: "운동 동작", GAIT: "보행", EXERCISE: "운동 수행", CONSULTATION: "상담 기록", DATA_QUALITY: "데이터 품질" };
const PUBLICATION = { NOT_PUBLISHED: null, PUBLISHED: "환자에게 공개됨", REVOKED: "공개 거둠" } as const;
const working = (s: ReportVersionStatus) => REPORT_WORKING_STATUSES.includes(s);
const day = (s: string) => s.replaceAll("-", ".");
const periodOf = (v: { periodFrom: string | null; periodTo: string }) => `${v.periodFrom ? day(v.periodFrom) : "처음"} ~ ${day(v.periodTo)}`;
const kb = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)} MB` : `${Math.ceil(n / 1000)} KB`);
const fileName = (number: string, version?: number) => `remove-report-${number}${version ? `-v${version}` : ""}.pdf`;
const Status = ({ status }: { status: ReportVersionStatus }) => <Badge tone={TONE[status]}>{REPORT_STATUS_LABELS[status]}</Badge>;

function useKeys() {
  const { orgId, membership } = useOrg();
  return reportKeys.all(orgId, membership?.id ?? "none");
}
/** PDF 받기. 받지 못하면 서버가 알려 준 이유를 보여 준다 */
function DownloadButton({ path, name, label = "PDF 받기", size = "md" }: { path: string; name: string; label?: string; size?: "sm" | "md" }) {
  const m = useMutation({ mutationFn: () => reportsApi.download(path, name), onError: (e) => toast.error(e instanceof ApiError ? e.message : "PDF를 받지 못했습니다.") });
  return <Button size={size} variant="secondary" loading={m.isPending} leadingIcon={<Download aria-hidden className="size-4" />} onClick={() => m.mutate()}>{label}</Button>;
}

// ── 목록 ─────────────────────────────────────────────────────

function ReportTable({ rows, showPatient }: { rows: ReportSummary[]; showPatient: boolean }) {
  return (
    <TableContainer label="리포트 목록">
      <Table>
        <THead><TR><TH>리포트</TH>{showPatient ? <TH>환자</TH> : null}<TH>기간</TH><TH>최근 버전</TH><TH>상태</TH><TH>만든 때</TH></TR></THead>
        <TBody>
          {rows.map((r) => (
            <TR key={r.id}>
              <TD><Link className="font-semibold text-primary hover:underline" href={`/therapist/reports/${r.id}`}>{r.title}</Link><span className="block font-mono text-[12.5px] text-ink-3">{r.reportNumber}</span></TD>
              {showPatient ? <TD>{r.patient.name} <span className="font-mono text-[12.5px] text-ink-3">{r.patient.code}</span></TD> : null}
              <TD className="tabular">{periodOf(r.latest)}</TD>
              <TD className="tabular">{r.latest.version}</TD>
              <TD><span className="flex flex-wrap gap-1.5"><Status status={r.latest.status} />{PUBLICATION[r.publication] ? <Badge tone={r.publication === "PUBLISHED" ? "success" : "neutral"}>{PUBLICATION[r.publication]}</Badge> : null}</span></TD>
              <TD className="tabular">{formatDateTime(r.createdAt)}</TD>
            </TR>
          ))}
        </TBody>
      </Table>
    </TableContainer>
  );
}

/** /therapist/reports, /therapist/patients/[id]/reports */
export function ReportList({ ofPatient = false }: { ofPatient?: boolean }) {
  const params = useParams<Record<string, string>>();
  const patientId = ofPatient ? params.id : undefined;
  const keys = useKeys();
  const [page, setPage] = useState(1);
  const [kind, setKind] = useState("");
  const q = useQuery({
    queryKey: [...keys, "list", patientId ?? "all", kind, page],
    queryFn: () => reportsApi.list({ page, patientId, kind: (kind || undefined) as ReportKind | undefined }),
    refetchInterval: (s) => (s.state.data?.items.some((r) => working(r.latest.status)) ? 4000 : false),
  });
  return (
    <div className="flex flex-col gap-5" data-testid="report-list">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Field id="rp-kind-filter" label="종류" className="w-56"><Select id="rp-kind-filter" value={kind} onChange={(e) => (setKind(e.target.value), setPage(1))} options={[{ value: "", label: "전체" }, ...REPORT_KINDS.map((k) => ({ value: k, label: REPORT_KIND_DEFINITIONS[k].label }))]} /></Field>
        <ButtonLink href={`/therapist/reports/create${patientId ? `?patientId=${patientId}` : ""}`}><Plus aria-hidden className="size-4" />리포트 만들기</ButtonLink>
      </div>
      <QueryState query={q} isEmpty={(d) => d.items.length === 0} empty={{ title: "아직 만든 리포트가 없습니다", description: "확정된 측정·운동·상담 기록으로 리포트를 만들 수 있습니다." }}>
        {(d) => (
          <>
            <ReportTable rows={d.items} showPatient={!ofPatient} />
            {d.total > d.pageSize ? <Pagination page={page} pageCount={Math.ceil(d.total / d.pageSize)} totalItems={d.total} onPageChange={setPage} /> : null}
          </>
        )}
      </QueryState>
      <ClinicalDisclaimer>리포트는 확정된 기록을 정리한 문서입니다. 진단서나 공식 의무기록이 아닙니다.</ClinicalDisclaimer>
    </div>
  );
}

// ── 만들기 ───────────────────────────────────────────────────

/** /therapist/reports/create */
export function CreateReport() {
  const keys = useKeys();
  const { orgId } = useOrg();
  const router = useRouter();
  const qc = useQueryClient();
  const [patientId, setPatientId] = useState(useSearchParams().get("patientId") ?? "");
  const [kind, setKind] = useState<ReportKind>("COMPREHENSIVE_REPORT");
  const [period, setPeriod] = useState<PeriodFilter>({ period: "LAST_30_DAYS" });
  const [off, setOff] = useState<ReportSectionKey[]>([]);
  const [ai, setAi] = useState(false);
  const [comment, setComment] = useState("");
  // 같은 내용을 두 번 눌러도 하나만 만든다. 조건을 바꾸면 새 요청이다
  const [attempt, setAttempt] = useState<{ key: string; id: string } | null>(null);
  const def = REPORT_KIND_DEFINITIONS[kind];
  const sections = def.sections.filter((s) => !off.includes(s));
  const patients = useQuery({ queryKey: ["report-patient-picker", orgId], queryFn: () => rehabApi.therapistPatients({ page: 1, limit: 50 }) });
  const m = useMutation({
    mutationFn: () => {
      const body: Omit<CreateReportRequest, "clientRequestId"> = { patientId, kind, ...period, ...(def.selectable ? { sections } : {}), includeAiOverview: ai, ...(comment.trim() ? { comment: comment.trim() } : {}) };
      const key = JSON.stringify(body);
      const use = attempt?.key === key ? attempt : { key, id: newRequestId() };
      setAttempt(use);
      return reportsApi.create({ ...body, clientRequestId: use.id });
    },
    onSuccess: (r) => (void qc.invalidateQueries({ queryKey: keys }), router.push(`/therapist/reports/${r.id}`)),
  });
  return (
    <form className="flex max-w-3xl flex-col gap-5" data-testid="report-create" onSubmit={(e) => (e.preventDefault(), m.mutate())}>
      <Panel title="무엇을 정리할까요?" description="치료사가 확정한 기록만 넣습니다. 만들고 나서 내용을 확인하고 승인해야 PDF가 생깁니다.">
        <div className="flex flex-col gap-5">
          <Field id="rp-patient" label="환자" required className="max-w-sm" hint={patients.isError ? "담당 환자 목록을 불러오지 못했습니다." : undefined}>
            <Select id="rp-patient" value={patientId} placeholder="환자를 고르세요" onChange={(e) => setPatientId(e.target.value)} options={patients.data?.items.map((p) => ({ value: p.patientId, label: `${p.displayName} (${p.patientCode})` })) ?? []} />
          </Field>
          <Field id="rp-kind" label="종류" className="max-w-sm" hint={def.description}>
            <Select id="rp-kind" value={kind} onChange={(e) => (setKind(e.target.value as ReportKind), setOff([]))} options={REPORT_KINDS.map((k) => ({ value: k, label: REPORT_KIND_DEFINITIONS[k].label }))} />
          </Field>
          <PeriodPicker value={period} onChange={setPeriod} />
          {def.selectable ? (
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-2 text-sm font-semibold text-navy">넣을 항목</legend>
              <div className="flex flex-wrap gap-x-6 gap-y-2">{def.sections.map((s) => <Checkbox key={s} id={`rp-s-${s}`} label={SECTION_LABEL[s]} checked={!off.includes(s)} onChange={(e) => setOff(e.target.checked ? off.filter((x) => x !== s) : [...off, s])} />)}</div>
              {sections.length === 0 ? <p role="alert" className="text-[13px] text-danger">항목을 하나 이상 고르세요.</p> : null}
            </fieldset>
          ) : null}
          <Checkbox id="rp-ai" label="승인된 AI Copilot 정리도 넣기" description="이미 치료사가 승인한 문장만 옮깁니다. AI를 새로 실행하지 않습니다." checked={ai} onChange={(e) => setAi(e.target.checked)} />
          <Field id="rp-comment" label="치료사 의견" hint="선택 사항입니다. 초안에서 고칠 수 있습니다."><Textarea id="rp-comment" maxLength={2000} value={comment} onChange={(e) => setComment(e.target.value)} /></Field>
        </div>
      </Panel>
      <MutationError error={m.error} />
      <div><Button type="submit" loading={m.isPending} disabled={!patientId || sections.length === 0}>초안 만들기</Button></div>
    </form>
  );
}

// ── 상세·검토 ────────────────────────────────────────────────

const DECISION: Record<ReportReviewDecision, string> = { APPROVE: "승인", REQUEST_CHANGES: "수정 요청", REJECT: "반려" };

/** /therapist/reports/[id] */
export function ReportDetailScreen() {
  const { id } = useParams<{ id: string }>();
  const keys = useKeys();
  const router = useRouter();
  const qc = useQueryClient();
  const [selected, setSelected] = useState<number | null>(null);
  const [removing, setRemoving] = useState(false);
  const q = useQuery({ queryKey: [...keys, id], queryFn: () => reportsApi.get(id), retry: false, refetchInterval: (s) => (s.state.data?.versions.some((x) => working(x.status)) ? 2000 : false) });
  const done = (r: ReportDetail) => (qc.setQueryData([...keys, id], r), void qc.invalidateQueries({ queryKey: keys }));
  const newVersion = useMutation({ mutationFn: () => reportsApi.newVersion(id), onSuccess: (r) => (done(r), setSelected(null), toast.success("지금 기록으로 새 버전을 만들었습니다.")) });
  const publish = useMutation({ mutationFn: (version: number | null) => (version ? reportsApi.publish(id, version) : reportsApi.unpublish(id)), onSuccess: (r, version) => (done(r), toast.success(version ? "환자에게 공개했습니다." : "공개를 거뒀습니다.")) });
  const remove = useMutation({ mutationFn: () => reportsApi.remove(id), onSuccess: () => (toast.success("리포트를 삭제했습니다."), void qc.invalidateQueries({ queryKey: [...keys, "list"] }), router.push("/therapist/reports")) });
  return (
    <QueryState query={q}>
      {(r) => {
        const version = selected ?? r.latest.version;
        const current = r.versions.find((x) => x.version === version) ?? r.latest;
        const open = ["DRAFT", "WAITING_FOR_REVIEW"].includes(r.latest.status) || working(r.latest.status);
        return (
          <div className="flex flex-col gap-5" data-testid="report-detail">
            <Panel
              title={r.title}
              description={<span className="font-mono">{r.reportNumber}</span>}
              action={<div className="flex flex-wrap gap-2"><Button size="sm" variant="secondary" loading={newVersion.isPending} disabled={open} onClick={() => newVersion.mutate()}>최신 기록으로 새 버전</Button><Button size="sm" variant="ghost" onClick={() => setRemoving(true)}>삭제</Button></div>}
            >
              <div className="flex flex-col gap-4">
                <Stats rows={[["환자", r.patient.name, r.patient.code], ["기간", periodOf(current)], ["작성", r.authorName], ["환자 공개", r.publishedVersion ? `버전 ${r.publishedVersion}` : "공개하지 않음"]]} />
                <div className="flex flex-wrap items-center gap-2" role="group" aria-label="버전">
                  {r.versions.map((x) => <Button key={x.version} size="sm" variant={x.version === version ? "primary" : "secondary"} aria-pressed={x.version === version} onClick={() => setSelected(x.version)}>버전 {x.version}</Button>)}
                </div>
                <MutationError error={newVersion.error ?? publish.error ?? remove.error} />
              </div>
            </Panel>
            <VersionView key={version} id={id} version={version} status={current.status} report={r} publishing={publish.isPending} onPublish={(x) => publish.mutate(x)} />
            {r.publications.length ? (
              <Panel title="공개 이력"><ul className="flex flex-col gap-1.5 text-sm">{r.publications.map((p, i) => <li key={i} className="tabular">{formatDateTime(p.createdAt)} · 버전 {p.version} {p.status === "PUBLISHED" ? "공개" : "공개 거둠"} · {p.actorName}</li>)}</ul></Panel>
            ) : null}
            <Dialog open={removing} onClose={() => setRemoving(false)} title="리포트를 삭제할까요?" size="sm" footer={<><Button variant="secondary" onClick={() => setRemoving(false)}>닫기</Button><Button variant="danger" loading={remove.isPending} onClick={() => remove.mutate()}>삭제</Button></>}>
              <p className="text-sm text-ink-2">모든 버전의 내용과 PDF가 지워지고 환자도 볼 수 없습니다. 이미 내려받은 파일은 지울 수 없습니다. 원래 기록은 그대로 남습니다.</p>
            </Dialog>
          </div>
        );
      }}
    </QueryState>
  );
}

function VersionView({ id, version, status, report, publishing, onPublish }: { id: string; version: number; status: ReportVersionStatus; report: ReportDetail; publishing: boolean; onPublish: (version: number | null) => void }) {
  const keys = useKeys();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: [...keys, id, version], queryFn: () => reportsApi.version(id, version), retry: false });
  const { refetch } = q;
  // 목록 쪽 상태가 바뀌면(대기 → 완료) 본문도 새로 읽는다
  useEffect(() => void (q.data && q.data.status !== status && refetch()), [q.data, status, refetch]);
  const reload = () => void qc.invalidateQueries({ queryKey: [...keys, id] });
  return (
    <QueryState query={q} loadingLabel="리포트 내용을 불러오는 중">
      {(v) => (
        <>
          <Actions key={`${v.status}${v.contentHash}`} id={id} v={v} published={report.publishedVersion === version} publishing={publishing} onPublish={onPublish} onChanged={reload} />
          <Panel title="내용" description="PDF에 들어가는 내용과 같습니다." action={v.status === "READY" ? undefined : <Badge tone="warning">{v.approvedAt ? "승인됨" : "검토 전 초안"}</Badge>}>
            <ReportDocument content={v.content} />
          </Panel>
          {v.reviews.length ? (
            <Panel title="검토 기록"><ul className="flex flex-col gap-2 text-sm">{v.reviews.map((x, i) => <li key={i}><span className="tabular">{formatDateTime(x.createdAt)}</span> · <b>{DECISION[x.decision]}</b> · {x.reviewerName}{x.comment ? <p className="whitespace-pre-line text-ink-2">{x.comment}</p> : null}</li>)}</ul></Panel>
          ) : null}
        </>
      )}
    </QueryState>
  );
}

function Actions({ id, v, published, publishing, onPublish, onChanged }: { id: string; v: ReportVersionDetail; published: boolean; publishing: boolean; onPublish: (version: number | null) => void; onChanged: () => void }) {
  const [comment, setComment] = useState(v.comment ?? "");
  const [reason, setReason] = useState("");
  const [checked, setChecked] = useState(false);
  const act = useMutation({ mutationFn: (run: () => Promise<unknown>) => run(), onSettled: onChanged });
  const review = (decision: ReportReviewDecision) => act.mutate(() => reportsApi.review(id, v.version, { decision, contentHash: v.contentHash, snapshotHash: v.snapshotHash, ...(reason.trim() ? { comment: reason.trim() } : {}) }));
  const dirty = comment.trim() !== (v.comment ?? "");
  const changed = v.changedReferences.length > 0;
  return (
    <Panel title="상태" action={<Status status={v.status} />}>
      <div className="flex flex-col gap-4" aria-live="polite" data-testid="report-actions" data-status={v.status}>
        {changed && !v.approvedAt ? <Alert tone="warning" title="만든 뒤 근거 기록이 바뀌었습니다">출처 {v.changedReferences.join(", ")}번이 달라져 승인할 수 없습니다. 반려한 뒤 최신 기록으로 새 버전을 만들어 주세요.</Alert> : null}
        {changed && v.approvedAt ? <Alert tone="info" title="승인한 뒤 근거 기록이 바뀌었습니다">이 버전은 승인 당시의 기록입니다. 최신 기록이 필요하면 새 버전을 만들어 주세요.</Alert> : null}
        {v.status === "DRAFT" ? (
          <>
            <Field id="rp-edit" label="치료사 의견" hint="숫자와 기록은 고칠 수 없습니다. 원래 기록을 고친 뒤 새 버전을 만들어 주세요."><Textarea id="rp-edit" maxLength={2000} value={comment} onChange={(e) => setComment(e.target.value)} /></Field>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" disabled={!dirty} loading={act.isPending} onClick={() => act.mutate(() => reportsApi.saveComment(id, v.version, { comment: comment.trim(), contentHash: v.contentHash }))}>의견 저장</Button>
              <Button disabled={dirty || changed} loading={act.isPending} onClick={() => act.mutate(() => reportsApi.submit(id, v.version, v.contentHash))}>검토 요청</Button>
            </div>
          </>
        ) : null}
        {v.status === "WAITING_FOR_REVIEW" ? (
          <>
            <Checkbox id="rp-checked" label="아래 내용을 모두 확인했습니다" description="승인하면 이 내용 그대로 PDF를 만듭니다. 환자에게 자동으로 공개되지는 않습니다." checked={checked} onChange={(e) => setChecked(e.target.checked)} />
            <Field id="rp-reason" label="검토 의견" hint="수정 요청과 반려에는 이유가 필요합니다. PDF에는 들어가지 않습니다."><Textarea id="rp-reason" rows={2} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
            <div className="flex flex-wrap gap-2">
              <Button disabled={!checked || changed} loading={act.isPending} onClick={() => review("APPROVE")}>승인하고 PDF 만들기</Button>
              <Button variant="secondary" disabled={!reason.trim()} loading={act.isPending} onClick={() => review("REQUEST_CHANGES")}>수정 요청</Button>
              <Button variant="ghost" disabled={!reason.trim()} loading={act.isPending} onClick={() => review("REJECT")}>반려</Button>
            </div>
          </>
        ) : null}
        {working(v.status) ? <p className="text-sm text-ink-2">PDF를 만들고 있습니다. 끝나면 화면이 바뀝니다. 다른 화면으로 가도 계속됩니다.</p> : null}
        {v.status === "FAILED" ? <Alert tone="danger" title="PDF를 만들지 못했습니다" action={<Button size="sm" variant="secondary" loading={act.isPending} onClick={() => act.mutate(() => reportsApi.retry(id, v.version))}>다시 시도</Button>}>{v.errorMessage}</Alert> : null}
        {v.status === "READY" && v.artifact ? (
          <>
            <p className="tabular text-sm text-ink-2">{v.artifact.pageCount}쪽 · {kb(v.artifact.sizeBytes)} · {formatDateTime(v.artifact.createdAt)}에 만듦</p>
            <div className="flex flex-wrap gap-2">
              <DownloadButton path={`/reports/${id}/versions/${v.version}/download`} name={fileName(v.reportNumber, v.version)} />
              {published ? <Button variant="ghost" loading={publishing} onClick={() => onPublish(null)}>공개 거두기</Button> : <Button loading={publishing} onClick={() => onPublish(v.version)}>환자에게 공개</Button>}
            </div>
          </>
        ) : null}
        <MutationError error={act.error} />
      </div>
    </Panel>
  );
}

// ── 환자 ─────────────────────────────────────────────────────

/** /patient/reports — 치료사가 공개한 리포트만 */
export function MyReports() {
  const keys = useKeys();
  const q = useQuery({ queryKey: [...keys, "mine"], queryFn: reportsApi.mine });
  return (
    <div className="flex flex-col gap-4" data-testid="my-reports">
      <QueryState query={q} isEmpty={(d) => d.length === 0} empty={{ title: "공개된 리포트가 없습니다", description: "치료사가 리포트를 공개하면 여기에서 받을 수 있습니다." }}>
        {(d) => (
          <ul className="flex flex-col gap-3">
            {d.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-surface p-5">
                <div className="min-w-0 flex-1">
                  <p className="text-[17px] font-bold text-navy">{r.title}</p>
                  <p className="tabular text-sm text-ink-2">{periodOf(r)} · {r.pageCount}쪽 · {kb(r.sizeBytes)}</p>
                  <p className="tabular text-[13px] text-ink-3">{formatDateTime(r.publishedAt)} 공개 · {r.reportNumber}</p>
                </div>
                <DownloadButton path={`/patients/me/reports/${r.id}/download`} name={fileName(r.reportNumber)} />
              </li>
            ))}
          </ul>
        )}
      </QueryState>
      <ClinicalDisclaimer>기록을 정리한 문서이며 진단서나 공식 의무기록이 아닙니다. PDF에는 건강 정보가 들어 있으니 함께 쓰는 기기에서는 받은 파일을 지워 주세요.</ClinicalDisclaimer>
    </div>
  );
}

// ── 관리자 ───────────────────────────────────────────────────

/** /admin/reports */
export function AdminReports() {
  const [f, setF] = useState<PeriodFilter>({ period: "LAST_30_DAYS" });
  const q = useAnalytics("admin", "report-operations", f, () => reportsApi.operations(f));
  return (
    <div className="flex flex-col gap-5" data-testid="admin-reports">
      <PeriodPicker value={f} onChange={setF} />
      <QueryState query={q}>
        {(d) => (
          <div className={q.isPlaceholderData ? "flex flex-col gap-5 opacity-60" : "flex flex-col gap-5"} aria-busy={q.isPlaceholderData}>
            <Panel title="PDF 작업" description={`${d.from ? day(d.from) : "처음"} ~ ${day(d.to)}`}>
              <Stats rows={[["성공", d.jobs.succeeded], ["실패", d.jobs.failed], ["진행 중", d.jobs.open], ["공개된 리포트", d.published, "현재 기준"], ["렌더링 중앙값", msText(d.render.p50Ms), `표본 ${d.render.samples}건`], ["렌더링 95%", msText(d.render.p95Ms)], ["요청부터 완료 중앙값", msText(d.endToEnd.p50Ms)], ["요청부터 완료 95%", msText(d.endToEnd.p95Ms)]]} />
            </Panel>
            <Panel title="파일"><Stats rows={[["PDF 수", d.files.count], ["전체 크기", kb(d.files.totalBytes)], ["크기 중앙값", d.files.medianBytes === null ? "없음" : kb(d.files.medianBytes)], ["쪽수 중앙값", d.files.medianPages ?? "없음", d.files.maxPages ? `가장 긴 문서 ${d.files.maxPages}쪽` : undefined]]} /></Panel>
            <div className="grid gap-5 lg:grid-cols-2">
              <Counts title="버전 상태" rows={d.byStatus.map((x) => [REPORT_STATUS_LABELS[x.status], x.count])} />
              <Counts title="종류" rows={d.byKind.map((x) => [REPORT_KIND_DEFINITIONS[x.kind].label, x.count])} />
              <Counts title="실패 원인" rows={d.failures.map((x) => [x.code, x.count])} />
            </div>
          </div>
        )}
      </QueryState>
      <ClinicalDisclaimer>환자와 치료사, 리포트 번호와 내용은 표시하지 않습니다.</ClinicalDisclaimer>
    </div>
  );
}
function Counts({ title, rows }: { title: string; rows: [string, number][] }) {
  return (
    <Panel title={title}>
      {rows.length === 0 ? <p className="text-sm text-ink-2">해당하는 기록이 없습니다.</p> : <TableContainer label={title}><Table><THead><TR><TH>구분</TH><TH numeric>건수</TH></TR></THead><TBody>{rows.map(([k, n]) => <TR key={k}><TD>{k}</TD><TD numeric>{n}</TD></TR>)}</TBody></Table></TableContainer>}
    </Panel>
  );
}
