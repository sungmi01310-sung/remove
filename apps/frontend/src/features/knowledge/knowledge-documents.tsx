"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { KNOWLEDGE_PROCESSING_STATUSES, type KnowledgeCategory } from "@remove/shared-types";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Pagination } from "@/components/ui/pagination";
import { ProgressBar } from "@/components/ui/progress-bar";
import { Select } from "@/components/ui/select";
import { Table, TableContainer, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { newRequestId, useOrg } from "@/features/rehab/use-org";
import { ApiError } from "@/lib/api-client";
import { toast } from "@/stores/toast-store";
import { formatDate } from "@/utils/format";
import { knowledgeApi, knowledgeKeys, KNOWLEDGE_MAX_FILE_BYTES, knowledgeMimeType, uploadKnowledgeFile } from "./api";
import { CATEGORY_LABEL, categoryOptions, VERSION_STATUS, versionLabel } from "./labels";

/** 파일 선택·업로드 상태. 문서 등록과 새 버전 등록이 함께 쓴다. */
function useKnowledgeUpload() {
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const pick = (f: File | null) => {
    setError(f && !knowledgeMimeType(f.name) ? "PDF, Markdown, TXT 파일만 등록할 수 있습니다." : f && f.size > KNOWLEDGE_MAX_FILE_BYTES ? "20 MB 이하 파일만 등록할 수 있습니다." : f?.size === 0 ? "빈 파일입니다." : null);
    setFile(f);
  };
  /** 업로드가 끝나면 파일 ID로 등록하고 처리를 시작한다 */
  const submit = async (register: (fileId: string) => Promise<string>): Promise<void> => {
    abort.current = new AbortController();
    setError(null);
    setProgress(0);
    try {
      const versionId = await register(await uploadKnowledgeFile(file!, setProgress, abort.current.signal));
      try {
        await knowledgeApi.ingest(versionId, newRequestId());
      } catch (e) {
        toast.error(e instanceof ApiError ? `문서는 등록했지만 처리를 시작하지 못했습니다. ${e.message}` : "문서는 등록했지만 처리를 시작하지 못했습니다.");
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "파일을 올리지 못했습니다. 네트워크를 확인한 뒤 다시 시도해 주세요.");
      throw e;
    } finally {
      setProgress(null);
    }
  };
  return { file, pick, progress, error, submit, busy: progress !== null, ready: Boolean(file) && !error, cancel: () => abort.current?.abort() };
}

function FileField({ upload }: { upload: ReturnType<typeof useKnowledgeUpload> }) {
  return (
    <Field id="kd-file" label="파일" required hint="PDF(200쪽 이하), Markdown, TXT · 20 MB 이하. 스캔 이미지만 있는 PDF는 읽을 수 없습니다." error={upload.error ?? undefined}>
      <Input id="kd-file" type="file" accept=".pdf,.md,.markdown,.txt" className="py-2" disabled={upload.busy} onChange={(e) => upload.pick(e.target.files?.[0] ?? null)} />
      {upload.progress !== null ? <ProgressBar value={upload.progress} label="업로드" /> : null}
    </Field>
  );
}

const NO_PATIENT_DATA = "환자 이름, 상담 내용, 측정 결과 등 환자 정보가 없는 문서입니다.";

function CreateDocumentDialog({ open, onClose, canPublishGlobal }: { open: boolean; onClose: () => void; canPublishGlobal: boolean }) {
  const router = useRouter();
  const upload = useKnowledgeUpload();
  const [f, setF] = useState({ title: "", category: "" as KnowledgeCategory | "", description: "", versionLabel: "", publisher: "", license: "", sourceUrl: "", global: false });
  const [rights, setRights] = useState(false);
  const [noPatient, setNoPatient] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const urlBad = f.sourceUrl.trim() !== "" && !/^https?:\/\/\S+$/i.test(f.sourceUrl.trim());
  const ok = upload.ready && f.title.trim().length >= 2 && f.category && rights && noPatient && !urlBad && !upload.busy;
  const opt = (k: "description" | "versionLabel" | "publisher" | "license" | "sourceUrl") => (f[k].trim() ? { [k]: f[k].trim() } : {});
  const save = async () => {
    try {
      let id = "";
      await upload.submit(async (fileId) => {
        const d = await knowledgeApi.createDocument({
          title: f.title.trim(),
          category: f.category as KnowledgeCategory,
          visibility: f.global ? "GLOBAL" : "ORGANIZATION",
          usageRightsConfirmed: true,
          fileId,
          ...opt("description"),
          ...opt("versionLabel"),
          ...opt("publisher"),
          ...opt("license"),
          ...opt("sourceUrl"),
        });
        id = d.id;
        return d.versions[0]!.id;
      });
      onClose();
      router.push(`/therapist/knowledge/documents/${id}`);
    } catch {
      /* 오류는 파일 입력란에 표시한다 */
    }
  };
  return (
    <Dialog
      open={open}
      onClose={() => (upload.cancel(), onClose())}
      title="문서 등록"
      size="lg"
      description="등록한 문서는 내용을 검토하고 공개해야 검색됩니다."
      footer={
        <>
          <Button variant="secondary" onClick={() => (upload.cancel(), onClose())}>취소</Button>
          <Button disabled={!ok} loading={upload.busy} onClick={() => void save()}>등록</Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <FileField upload={upload} />
        <Field id="kd-title" label="제목" required>
          <Input id="kd-title" value={f.title} maxLength={200} onChange={set("title")} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="kd-cat" label="문서 유형" required>
            <Select id="kd-cat" value={f.category} placeholder="선택" options={categoryOptions} onChange={set("category")} />
          </Field>
          <Field id="kd-ver" label="버전 이름" hint="예: 2.1, 2026년 개정">
            <Input id="kd-ver" value={f.versionLabel} maxLength={40} onChange={set("versionLabel")} />
          </Field>
          <Field id="kd-pub" label="발행 기관">
            <Input id="kd-pub" value={f.publisher} maxLength={200} onChange={set("publisher")} />
          </Field>
          <Field id="kd-lic" label="사용 조건(라이선스)">
            <Input id="kd-lic" value={f.license} maxLength={200} onChange={set("license")} />
          </Field>
        </div>
        <Field id="kd-url" label="출처 주소" error={urlBad ? "http:// 또는 https://로 시작하는 주소를 입력해 주세요." : undefined}>
          <Input id="kd-url" type="url" value={f.sourceUrl} maxLength={2048} onChange={set("sourceUrl")} />
        </Field>
        <Field id="kd-desc" label="설명">
          <Textarea id="kd-desc" rows={2} value={f.description} maxLength={1000} onChange={set("description")} />
        </Field>
        <div>
          {canPublishGlobal ? (
            <Checkbox id="kd-global" checked={f.global} onChange={(e) => setF((x) => ({ ...x, global: e.target.checked }))} label="공용 문서로 등록" description="공개하면 모든 기관에서 검색됩니다." />
          ) : null}
          <Checkbox id="kd-rights" checked={rights} onChange={(e) => setRights(e.target.checked)} label="이 문서를 등록하고 사용할 권한이 있습니다." />
          <Checkbox id="kd-nopatient" checked={noPatient} onChange={(e) => setNoPatient(e.target.checked)} label={NO_PATIENT_DATA} />
        </div>
      </div>
    </Dialog>
  );
}

export function CreateVersionDialog({ open, onClose, documentId }: { open: boolean; onClose: () => void; documentId: string }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const upload = useKnowledgeUpload();
  const [label, setLabel] = useState("");
  const [ok, setOk] = useState(false);
  const save = async () => {
    try {
      await upload.submit(async (fileId) => {
        const d = await knowledgeApi.createVersion(documentId, { fileId, ...(label.trim() ? { versionLabel: label.trim() } : {}) });
        return d.versions.reduce((a, b) => (b.versionNumber > a.versionNumber ? b : a)).id;
      });
      void qc.invalidateQueries({ queryKey: knowledgeKeys.document(orgId, documentId) });
      onClose();
    } catch {
      /* 오류는 파일 입력란에 표시한다 */
    }
  };
  return (
    <Dialog
      open={open}
      onClose={() => (upload.cancel(), onClose())}
      title="새 버전 등록"
      description="새 버전을 공개하기 전까지 지금 공개된 버전이 계속 검색됩니다."
      footer={
        <>
          <Button variant="secondary" onClick={() => (upload.cancel(), onClose())}>취소</Button>
          <Button disabled={!upload.ready || !ok || upload.busy} loading={upload.busy} onClick={() => void save()}>등록</Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <FileField upload={upload} />
        <Field id="kv-label" label="버전 이름">
          <Input id="kv-label" value={label} maxLength={40} onChange={(e) => setLabel(e.target.value)} />
        </Field>
        <Checkbox id="kv-ok" checked={ok} onChange={(e) => setOk(e.target.checked)} label={`사용 권한이 있으며, ${NO_PATIENT_DATA}`} />
      </div>
    </Dialog>
  );
}

export function KnowledgeDocuments() {
  const { orgId } = useOrg();
  const [page, setPage] = useState(1);
  const [category, setCategory] = useState<KnowledgeCategory | "">("");
  const [creating, setCreating] = useState(false);
  const access = useQuery({ queryKey: knowledgeKeys.access(orgId), queryFn: knowledgeApi.access });
  const q = useQuery({
    queryKey: knowledgeKeys.documents(orgId, page, category),
    queryFn: () => knowledgeApi.documents(page, category || undefined),
    enabled: access.data?.enabled === true,
    refetchInterval: (s) => (s.state.data?.items.some((d) => d.latestVersion && KNOWLEDGE_PROCESSING_STATUSES.includes(d.latestVersion.status)) ? 3000 : false),
  });
  if (access.data && !access.data.enabled) return <Alert tone="info" title="이 서버에서는 지식 검색이 꺼져 있습니다." />;
  if (access.isError || q.isError) return <Alert tone="danger" title="문서 목록을 불러오지 못했습니다." />;
  const staff = access.data?.canManage || access.data?.canPublish;
  return (
    <div className="flex flex-col gap-4" data-testid="knowledge-documents">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Field id="kl-cat" label="문서 유형" className="w-48">
          <Select id="kl-cat" value={category} placeholder="전체" options={categoryOptions} onChange={(e) => (setCategory(e.target.value as KnowledgeCategory | ""), setPage(1))} />
        </Field>
        {access.data?.canManage ? (
          <Button leadingIcon={<Plus aria-hidden className="size-4" />} onClick={() => setCreating(true)}>문서 등록</Button>
        ) : null}
      </div>
      {access.data && !staff ? <p className="text-sm text-ink-2">공개된 문서만 표시합니다. 문서를 등록하려면 기관 관리자에게 권한을 요청해 주세요.</p> : null}
      {q.data?.total === 0 ? (
        <EmptyState title="표시할 문서가 없습니다" description={access.data?.canManage ? "문서를 등록하고 검토한 뒤 공개해 주세요." : undefined} />
      ) : (
        <TableContainer label="지식 문서 목록">
          <Table>
            <THead>
              <TR>
                <TH>제목</TH>
                <TH>유형</TH>
                <TH>공개 버전</TH>
                {staff ? <TH>최근 버전 상태</TH> : null}
                <TH>범위</TH>
                <TH>작성자</TH>
                <TH>최근 수정일</TH>
              </TR>
            </THead>
            <TBody>
              {q.data?.items.map((d) => (
                <TR key={d.id}>
                  <TD className="min-w-56">
                    <Link href={`/therapist/knowledge/documents/${d.id}`} className="font-semibold text-primary hover:underline">{d.title}</Link>
                  </TD>
                  <TD className="whitespace-nowrap">{CATEGORY_LABEL[d.category]}</TD>
                  <TD className="whitespace-nowrap">{d.activeVersion ? versionLabel(d.activeVersion) : "공개 전"}</TD>
                  {staff ? (
                    <TD>
                      {d.latestVersion ? (
                        <span className="flex items-center gap-1.5 whitespace-nowrap">
                          <Badge tone={VERSION_STATUS[d.latestVersion.status].tone}>{VERSION_STATUS[d.latestVersion.status].label}</Badge>
                          <span className="text-[13px] text-ink-2">{versionLabel(d.latestVersion)}</span>
                        </span>
                      ) : (
                        "-"
                      )}
                    </TD>
                  ) : null}
                  <TD className="whitespace-nowrap">{d.visibility === "GLOBAL" ? "공용" : "우리 기관"}</TD>
                  <TD className="whitespace-nowrap">{d.createdByName ?? "-"}</TD>
                  <TD className="tabular whitespace-nowrap">{formatDate(d.updatedAt)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </TableContainer>
      )}
      {q.data && q.data.total > q.data.pageSize ? <Pagination page={page} pageCount={Math.ceil(q.data.total / q.data.pageSize)} totalItems={q.data.total} onPageChange={setPage} /> : null}
      {creating ? <CreateDocumentDialog open onClose={() => setCreating(false)} canPublishGlobal={access.data?.canPublishGlobal ?? false} /> : null}
    </div>
  );
}
