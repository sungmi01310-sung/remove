"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams } from "next/navigation";
import { useState } from "react";
import { KNOWLEDGE_PROCESSING_STATUSES, type KnowledgeDocumentDetail as Detail, type KnowledgeVersionDetail } from "@remove/shared-types";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Pagination } from "@/components/ui/pagination";
import { Panel } from "@/components/ui/panel";
import { ProgressBar } from "@/components/ui/progress-bar";
import { newRequestId, useOrg } from "@/features/rehab/use-org";
import { ApiError } from "@/lib/api-client";
import { toast } from "@/stores/toast-store";
import { formatDateTime } from "@/utils/format";
import { knowledgeApi, knowledgeKeys } from "./api";
import { safeHttpUrl } from "./citation-dialog";
import { CreateVersionDialog } from "./knowledge-documents";
import { CATEGORY_LABEL, pageLabel, VERSION_STATUS, versionLabel, WARNING_LABEL } from "./labels";

const ACTION_LABEL = { PUBLISH: "공개", SUPERSEDE: "새 버전으로 교체", REVOKE: "철회", DELETE: "삭제" } as const;
const onError = (e: Error) => toast.error(e instanceof ApiError ? e.message : "처리하지 못했습니다.");

function Info({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
      {rows.map(([k, v]) => (
        <div key={k} className="flex gap-3">
          <dt className="w-24 shrink-0 text-ink-2">{k}</dt>
          <dd className="min-w-0 break-words text-ink">{v ?? "-"}</dd>
        </div>
      ))}
    </dl>
  );
}

export function KnowledgeDocumentDetail() {
  const { id } = useParams<{ id: string }>();
  const { orgId } = useOrg();
  const [adding, setAdding] = useState(false);
  const q = useQuery({
    queryKey: knowledgeKeys.document(orgId, id),
    queryFn: () => knowledgeApi.document(id),
    retry: false,
    refetchInterval: (s) => (s.state.data?.versions.some((v) => KNOWLEDGE_PROCESSING_STATUSES.includes(v.status) || v.status === "DELETING" || v.activeJobId) ? 2000 : false),
  });
  if (q.isError) return <Alert tone="danger" title="문서를 볼 수 없습니다.">없는 문서이거나 볼 권한이 없습니다.</Alert>;
  const d = q.data;
  if (!d) return <p role="status" className="text-sm text-ink-2">문서를 불러오는 중…</p>;
  const url = safeHttpUrl(d.sourceUrl);
  return (
    <div className="flex flex-col gap-5" data-testid="knowledge-document">
      <Panel
        title={d.title}
        description={d.description}
        action={d.can.manage ? <Button size="sm" variant="secondary" onClick={() => setAdding(true)}>새 버전 등록</Button> : null}
      >
        <Info
          rows={[
            ["문서 유형", CATEGORY_LABEL[d.category]],
            ["접근 범위", d.visibility === "GLOBAL" ? "공용(모든 기관)" : "우리 기관"],
            ["공개 버전", d.activeVersion ? versionLabel(d.activeVersion) : "공개 전"],
            ["작성자", d.createdByName],
            ["발행 기관", d.publisher],
            ["사용 조건", d.license],
            ["출처 주소", url ? <a href={url} target="_blank" rel="noopener noreferrer nofollow" className="break-all text-primary underline">{url}</a> : null],
            ["최근 수정", formatDateTime(d.updatedAt)],
          ]}
        />
      </Panel>
      {d.versions.map((v) => (
        <VersionPanel key={v.id} doc={d} v={v} />
      ))}
      {d.history.length ? (
        <Panel title="공개 이력">
          <ol className="flex flex-col divide-y divide-line text-sm">
            {d.history.map((h) => (
              <li key={h.id} className="flex flex-wrap gap-x-3 gap-y-0.5 py-2">
                <span className="tabular text-ink-2">{formatDateTime(h.createdAt)}</span>
                <span className="font-semibold">v{h.versionNumber} {ACTION_LABEL[h.action]}</span>
                <span className="text-ink-2">{h.actorName}</span>
                {h.reason ? <span className="text-ink-2">사유: {h.reason}</span> : null}
              </li>
            ))}
          </ol>
        </Panel>
      ) : null}
      {adding ? <CreateVersionDialog open onClose={() => setAdding(false)} documentId={d.id} /> : null}
    </div>
  );
}

function VersionPanel({ doc, v }: { doc: Detail; v: KnowledgeVersionDetail }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const [dialog, setDialog] = useState<"publish" | "revoke" | "delete" | null>(null);
  const [preview, setPreview] = useState(false);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: knowledgeKeys.document(orgId, doc.id) });
    void qc.invalidateQueries({ queryKey: knowledgeKeys.allDocuments(orgId) });
  };
  const start = useMutation({ mutationFn: () => (v.status === "FAILED" ? knowledgeApi.retry : knowledgeApi.ingest)(v.id, newRequestId()), onSuccess: refresh, onError });
  const st = VERSION_STATUS[v.status];
  const processing = KNOWLEDGE_PROCESSING_STATUSES.includes(v.status);
  const active = v.embeddings.find((e) => e.active);
  const processed = v.chunkCount !== null;
  const reviewable = processed && ["READY_FOR_REVIEW", "PUBLISHED", "SUPERSEDED", "REVOKED"].includes(v.status) && (doc.can.manage || doc.can.publish);
  return (
    <Panel
      title={`버전 ${versionLabel(v)}`}
      headingLevel={3}
      meta={
        <span data-testid={`version-status-${v.versionNumber}`} data-status={v.status}>
          <Badge tone={st.tone}>{st.label}</Badge>
        </span>
      }
      action={
        <>
          {doc.can.manage && (v.status === "UPLOADED" || v.status === "FAILED") && !v.activeJobId ? (
            <Button size="sm" loading={start.isPending} onClick={() => start.mutate()}>{v.status === "FAILED" ? "다시 처리" : "처리 시작"}</Button>
          ) : null}
          {reviewable ? <Button size="sm" variant="secondary" aria-expanded={preview} onClick={() => setPreview((x) => !x)}>{preview ? "추출 내용 닫기" : "추출 내용 보기"}</Button> : null}
          {doc.can.publish && v.status === "READY_FOR_REVIEW" ? <Button size="sm" onClick={() => setDialog("publish")}>공개</Button> : null}
          {doc.can.publish && (v.status === "PUBLISHED" || v.status === "SUPERSEDED") ? <Button size="sm" variant="secondary" onClick={() => setDialog("revoke")}>철회</Button> : null}
          {doc.can.manage && !processing && !["PUBLISHED", "DELETING", "DELETED"].includes(v.status) ? <Button size="sm" variant="ghost" onClick={() => setDialog("delete")}>삭제</Button> : null}
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {processing ? <ProgressBar value={v.progress / 100} label={st.label} /> : null}
        {v.status === "FAILED" ? <Alert tone="danger" title="문서를 처리하지 못했습니다.">{v.errorMessage ?? v.errorCode}</Alert> : null}
        {v.warnings.map((w) => (
          <Alert key={w} tone="warning">{WARNING_LABEL[w] ?? w}</Alert>
        ))}
        <Info
          rows={[
            ["원본 파일", `${v.originalFileName} (${(v.sizeBytes / 1024).toLocaleString(undefined, { maximumFractionDigits: 1 })} KB)`],
            ["등록", `${v.createdByName} · ${formatDateTime(v.createdAt)}`],
            ["분량", processed ? [v.pageCount === null ? null : `${v.pageCount}쪽`, `${v.characterCount?.toLocaleString()}자`].filter(Boolean).join(" · ") : null],
            ["본문 조각", v.chunkCount === null ? null : `${v.chunkCount}개`],
            ["검색 색인", active ? `${active.count}/${v.chunkCount ?? 0}개 · ${active.modelKey.split("@")[0]}` : null],
            ["검토", v.reviewedAt ? `${v.reviewedByName ?? "-"} · ${formatDateTime(v.reviewedAt)}` : null],
          ]}
        />
        <details className="text-[13px] text-ink-2">
          <summary className="cursor-pointer">처리 정보</summary>
          <ul className="mt-1 break-all font-mono">
            <li>SHA-256 {v.fileSha256}</li>
            <li>parser {v.parserVersion ?? "-"} · normalizer {v.normalizerVersion ?? "-"} · chunker {v.chunkerVersion ?? "-"}</li>
            {v.chunking ? <li>chunking {v.chunking.strategy} {v.chunking.size}/{v.chunking.overlap}</li> : null}
          </ul>
        </details>
        {preview ? <ChunkPreview versionId={v.id} /> : null}
      </div>
      {dialog === "publish" ? <PublishDialog doc={doc} v={v} onClose={() => setDialog(null)} onDone={refresh} /> : null}
      {dialog === "revoke" || dialog === "delete" ? <ReasonDialog kind={dialog} v={v} onClose={() => setDialog(null)} onDone={refresh} /> : null}
    </Panel>
  );
}

function ChunkPreview({ versionId }: { versionId: string }) {
  const { orgId } = useOrg();
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: knowledgeKeys.chunks(orgId, versionId, page), queryFn: () => knowledgeApi.chunks(versionId, page), gcTime: 0 });
  if (q.isError) return <Alert tone="danger" title="추출 내용을 불러오지 못했습니다." />;
  return (
    <div className="flex flex-col gap-3 border-t border-line pt-3" data-testid="chunk-preview">
      <ol className="flex flex-col gap-2">
        {q.data?.items.map((c) => (
          <li key={c.chunkIndex} className="rounded-md border border-line bg-canvas p-3">
            <p className="text-[12.5px] text-ink-2">{[`조각 ${c.chunkIndex + 1}`, pageLabel(c.pageStart, c.pageEnd), c.sectionPath.join(" › "), `${c.tokenCount}토큰`].filter(Boolean).join(" · ")}</p>
            <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">{c.content}</p>
          </li>
        ))}
      </ol>
      {q.data ? <Pagination page={page} pageCount={Math.max(1, Math.ceil(q.data.total / q.data.pageSize))} totalItems={q.data.total} onPageChange={setPage} /> : null}
    </div>
  );
}

function PublishDialog({ doc, v, onClose, onDone }: { doc: Detail; v: KnowledgeVersionDetail; onClose: () => void; onDone: () => void }) {
  const [ok, setOk] = useState(false);
  const m = useMutation({ mutationFn: () => knowledgeApi.publish(v.id), onSuccess: () => (toast.success("문서를 공개했습니다."), onDone(), onClose()), onError });
  return (
    <Dialog
      open
      onClose={onClose}
      title={`버전 ${versionLabel(v)} 공개`}
      description={doc.visibility === "GLOBAL" ? "공개하면 모든 기관의 치료사가 검색할 수 있습니다." : "공개하면 우리 기관의 치료사가 검색할 수 있습니다."}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>취소</Button>
          <Button disabled={!ok} loading={m.isPending} onClick={() => m.mutate()}>공개</Button>
        </>
      }
    >
      {doc.activeVersion ? <Alert tone="info" className="mb-3">지금 공개된 버전 {versionLabel(doc.activeVersion)}은 이전 버전으로 바뀌고 검색에서 빠집니다.</Alert> : null}
      <Checkbox id="kp-ok" checked={ok} onChange={(e) => setOk(e.target.checked)} label="추출된 내용을 확인했고, 환자 정보가 없습니다." />
    </Dialog>
  );
}

function ReasonDialog({ kind, v, onClose, onDone }: { kind: "revoke" | "delete"; v: KnowledgeVersionDetail; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const word = kind === "revoke" ? "철회" : "삭제";
  const m = useMutation({
    mutationFn: () => (kind === "revoke" ? knowledgeApi.revoke : knowledgeApi.remove)(v.id, reason.trim()),
    onSuccess: () => (toast.success(kind === "revoke" ? "문서를 철회했습니다." : "문서 삭제를 시작했습니다."), onDone(), onClose()),
    onError,
  });
  return (
    <Dialog
      open
      onClose={onClose}
      title={`버전 ${versionLabel(v)} ${word}`}
      description={kind === "revoke" ? "바로 검색에서 빠지고, 이 버전을 인용한 답변도 원문을 볼 수 없게 됩니다." : "본문과 검색 색인, 원본 파일을 지웁니다. 되돌릴 수 없으며 백업 사본은 보관 기간이 끝나야 지워집니다."}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>취소</Button>
          <Button variant="danger" disabled={!reason.trim()} loading={m.isPending} onClick={() => m.mutate()}>{word}</Button>
        </>
      }
    >
      <Field id="kr-reason" label={`${word} 사유`} required>
        <Input id="kr-reason" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </Dialog>
  );
}
