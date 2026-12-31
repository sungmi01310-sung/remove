"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { KnowledgeMemberPermissionView } from "@remove/shared-types";
import { Alert } from "@/components/ui/alert";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Pagination } from "@/components/ui/pagination";
import { Panel } from "@/components/ui/panel";
import { Select } from "@/components/ui/select";
import { Table, TableContainer, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { knowledgeAdminApi, knowledgeKeys } from "@/features/knowledge/api";
import { ANSWER_STATUS } from "@/features/knowledge/labels";
import { newRequestId, useOrg } from "@/features/rehab/use-org";
import { ApiError } from "@/lib/api-client";
import { toast } from "@/stores/toast-store";
import { formatDateTime } from "@/utils/format";

const JOB_LABEL: Record<string, string> = { KNOWLEDGE_INDEXING: "문서 처리", KNOWLEDGE_EMBEDDING_REBUILD: "다시 색인", KNOWLEDGE_ANSWER_GENERATION: "답변 생성" };
const INDEX_STATUS: Record<string, { label: string; tone: BadgeTone }> = {
  BUILDING: { label: "만드는 중", tone: "info" },
  READY: { label: "전환 가능", tone: "warning" },
  ACTIVE: { label: "사용 중", tone: "success" },
  FAILED: { label: "실패", tone: "danger" },
  RETIRED: { label: "이전 모델", tone: "neutral" },
};
const ms = (v: number | null) => (v === null ? "기록 없음" : v >= 10_000 ? `${(v / 1000).toFixed(1)}초` : `${v.toLocaleString()} ms`);
const mb = (v: number) => `${(v / 1024 / 1024).toLocaleString(undefined, { maximumFractionDigits: 1 })} MB`;
const onError = (e: Error) => toast.error(e instanceof ApiError ? e.message : "처리하지 못했습니다.");

function Stats({ rows }: { rows: [string, string | number][] }) {
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3 lg:grid-cols-5">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt className="text-[13px] text-ink-2">{k}</dt>
          <dd className="tabular text-lg font-bold text-navy">{typeof v === "number" ? v.toLocaleString() : v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** 지식 검색 운영 화면. 문서 제목·본문, 질문, 답변은 서버가 보내지 않는다. */
export function KnowledgeOps() {
  const { orgId } = useOrg();
  const m = useQuery({ queryKey: knowledgeKeys.admin(orgId, "metrics"), queryFn: knowledgeAdminApi.metrics, refetchInterval: 15_000, retry: false });
  const models = useQuery({ queryKey: knowledgeKeys.admin(orgId, "models"), queryFn: knowledgeAdminApi.models, enabled: m.isSuccess, retry: false });
  if (m.isError) return <Alert tone="info" title="지식 검색 운영 정보를 볼 수 없습니다.">{m.error instanceof ApiError ? m.error.message : "잠시 후 다시 시도해 주세요."}</Alert>;
  const d = m.data;
  if (!d) return <p role="status" className="text-sm text-ink-2">불러오는 중…</p>;
  return (
    <div className="flex flex-col gap-5" data-testid="knowledge-ops">
      <Panel title="문서" description="우리 기관 기준">
        <Stats
          rows={[
            ["전체", d.documents.total],
            ["공개", d.documents.published],
            ["검토 대기", d.documents.readyForReview],
            ["처리 중", d.documents.processing],
            ["처리 실패", d.documents.failed],
            ["본문 조각", d.chunks],
            ["임베딩", d.embeddings],
            ["원본 파일", mb(d.storage.documentBytes)],
            ["조각 테이블(전체 기관)", mb(d.storage.chunkTableBytes)],
            ["임베딩 테이블(전체 기관)", mb(d.storage.embeddingTableBytes)],
          ]}
        />
      </Panel>
      <Panel title="최근 24시간">
        <Stats
          rows={[
            ["검색", d.search24h.count],
            ["검색 평균", ms(d.search24h.meanMs)],
            ["검색 p95", ms(d.search24h.p95Ms)],
            ["답변 생성", d.answers24h.count],
            ["생성 평균", ms(d.answers24h.meanGenerationMs)],
            ["생성 p95", ms(d.answers24h.p95GenerationMs)],
            ...d.answers24h.byStatus.map((s) => [ANSWER_STATUS[s.status as keyof typeof ANSWER_STATUS]?.label ?? s.status, s.count] as [string, number]),
          ]}
        />
        {d.errors24h.length ? (
          <ul className="mt-4 flex flex-wrap gap-2 border-t border-line pt-3 text-sm">
            {d.errors24h.map((e) => (
              <li key={e.code}><Badge tone="danger">{e.code} {e.count}</Badge></li>
            ))}
          </ul>
        ) : null}
      </Panel>
      <JobsPanel summary={d.jobs} />
      <Panel title="모델">
        {models.isError ? <Alert tone="warning" title="AI 서버에서 모델 상태를 받지 못했습니다." /> : null}
        {models.isPending ? <p className="text-sm text-ink-2">모델 상태를 확인하고 있습니다.</p> : null}
        {models.data ? (
          <div className="flex flex-col gap-3">
            <p className="flex flex-wrap items-center gap-2 text-sm">
              답변 모델 {models.data.llmModelId}
              <Badge tone={models.data.llmAvailable ? "success" : "danger"}>{models.data.llmAvailable ? "사용 가능" : `사용 불가${models.data.llmUnavailableReason ? ` (${models.data.llmUnavailableReason})` : ""}`}</Badge>
            </p>
            <TableContainer label="검색 모델 상태">
              <Table>
                <THead><TR><TH>모델</TH><TH>용도</TH><TH numeric>차원</TH><TH>라이선스</TH><TH>설치</TH><TH>메모리</TH></TR></THead>
                <TBody>
                  {models.data.models.map((x) => (
                    <TR key={x.modelKey}>
                      <TD className="font-mono text-[13px]">{x.modelId}</TD>
                      <TD>{x.kind === "EMBEDDING" ? "임베딩" : "재정렬"}</TD>
                      <TD numeric>{x.dimension ?? "–"}</TD>
                      <TD>{x.license}</TD>
                      <TD>{x.installed ? "설치됨" : "없음"}</TD>
                      <TD>{x.loaded ? "올라가 있음" : "–"}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </TableContainer>
          </div>
        ) : null}
      </Panel>
      <IndexPanel indexes={d.indexes} installed={new Set(models.data?.models.filter((x) => x.kind === "EMBEDDING" && x.installed).map((x) => x.modelId))} />
      <PermissionPanel />
    </div>
  );
}

function JobsPanel({ summary }: { summary: { jobType: string; waiting: number; running: number; succeeded24h: number; failed24h: number }[] }) {
  const { orgId } = useOrg();
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: knowledgeKeys.admin(orgId, "jobs", page), queryFn: () => knowledgeAdminApi.jobs(page) });
  return (
    <Panel title="작업">
      <div className="flex flex-col gap-4">
        <TableContainer label="작업 종류별 현황">
          <Table>
            <THead><TR><TH>종류</TH><TH numeric>대기</TH><TH numeric>처리 중</TH><TH numeric>24시간 완료</TH><TH numeric>24시간 실패</TH></TR></THead>
            <TBody>
              {summary.map((j) => (
                <TR key={j.jobType}><TD>{JOB_LABEL[j.jobType] ?? j.jobType}</TD><TD numeric>{j.waiting}</TD><TD numeric>{j.running}</TD><TD numeric>{j.succeeded24h}</TD><TD numeric>{j.failed24h}</TD></TR>
              ))}
              {summary.length === 0 ? <TR><TD colSpan={5}>작업이 없습니다.</TD></TR> : null}
            </TBody>
          </Table>
        </TableContainer>
        {q.data?.items.length ? (
          <TableContainer label="최근 작업">
            <Table>
              <THead><TR><TH>요청</TH><TH>종류</TH><TH>상태</TH><TH numeric>시도</TH><TH>오류 코드</TH></TR></THead>
              <TBody>
                {q.data.items.map((j) => (
                  <TR key={j.id}><TD className="tabular whitespace-nowrap">{formatDateTime(j.createdAt)}</TD><TD>{JOB_LABEL[j.jobType] ?? j.jobType}</TD><TD>{j.status}</TD><TD numeric>{j.attempts}</TD><TD className="font-mono text-[13px]">{j.errorCode ?? "–"}</TD></TR>
                ))}
              </TBody>
            </Table>
          </TableContainer>
        ) : null}
        {q.data && q.data.total > q.data.pageSize ? <Pagination page={page} pageCount={Math.min(20, Math.ceil(q.data.total / q.data.pageSize))} totalItems={q.data.total} onPageChange={setPage} /> : null}
      </div>
    </Panel>
  );
}

function IndexPanel({ indexes, installed }: { indexes: Awaited<ReturnType<typeof knowledgeAdminApi.metrics>>["indexes"]; installed: Set<string> }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const [model, setModel] = useState("");
  const refresh = () => void qc.invalidateQueries({ queryKey: knowledgeKeys.admin(orgId, "metrics") });
  const rebuild = useMutation({ mutationFn: () => knowledgeAdminApi.rebuild(model, newRequestId()), onSuccess: () => (toast.success("새 색인을 만들기 시작했습니다. 지금 검색은 그대로 동작합니다."), setModel(""), refresh()), onError });
  const activate = useMutation({ mutationFn: knowledgeAdminApi.activate, onSuccess: () => (toast.success("검색 모델을 바꿨습니다."), refresh()), onError });
  return (
    <Panel title="검색 색인" description="다른 모델로 색인을 만드는 동안에도 지금 색인으로 검색합니다. 다 만든 뒤 전환하며, 이전 모델로 되돌릴 수 있습니다.">
      <div className="flex flex-col gap-4">
        <TableContainer label="색인 목록">
          <Table>
            <THead><TR><TH>모델</TH><TH>상태</TH><TH numeric>차원</TH><TH numeric>진행</TH><TH>오류 코드</TH><TH><span className="sr-only">동작</span></TH></TR></THead>
            <TBody>
              {indexes.map((i) => (
                <TR key={i.id}>
                  <TD className="font-mono text-[13px]">{i.modelId}</TD>
                  <TD><Badge tone={INDEX_STATUS[i.status]?.tone}>{INDEX_STATUS[i.status]?.label ?? i.status}</Badge></TD>
                  <TD numeric>{i.dimension}</TD>
                  <TD numeric>{i.embeddedChunks}/{i.targetChunks}</TD>
                  <TD className="font-mono text-[13px]">{i.errorCode ?? "–"}</TD>
                  <TD>{i.status === "READY" || i.status === "RETIRED" ? <Button size="sm" variant="secondary" loading={activate.isPending} onClick={() => activate.mutate(i.id)}>이 모델로 전환</Button> : null}</TD>
                </TR>
              ))}
              {indexes.length === 0 ? <TR><TD colSpan={6}>기본 모델을 쓰고 있습니다.</TD></TR> : null}
            </TBody>
          </Table>
        </TableContainer>
        <div className="flex flex-wrap items-end gap-3">
          <Field id="ki-model" label="새 색인 모델" className="w-64">
            <Select id="ki-model" value={model} placeholder="설치된 모델 선택" onChange={(e) => setModel(e.target.value)} options={[...installed].map((value) => ({ value, label: value }))} />
          </Field>
          <Button variant="secondary" disabled={!model} loading={rebuild.isPending} onClick={() => rebuild.mutate()}>색인 만들기</Button>
        </div>
      </div>
    </Panel>
  );
}

function PermissionPanel() {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const key = knowledgeKeys.admin(orgId, "permissions");
  const q = useQuery({ queryKey: key, queryFn: knowledgeAdminApi.permissions });
  const set = useMutation({
    mutationFn: (p: KnowledgeMemberPermissionView) => knowledgeAdminApi.setPermission(p.membershipId, { canManage: p.canManage, canPublish: p.canPublish }),
    onSuccess: () => (toast.success("권한을 바꿨습니다."), void qc.invalidateQueries({ queryKey: key })),
    onError,
  });
  const box = (p: KnowledgeMemberPermissionView, k: "canManage" | "canPublish", label: string) => (
    <input type="checkbox" className="size-5 accent-primary" aria-label={`${p.name} ${label}`} checked={p[k]} disabled={set.isPending} onChange={(e) => set.mutate({ ...p, [k]: e.target.checked })} />
  );
  return (
    <Panel title="문서 권한" description="등록과 공개 권한을 따로 줍니다. 공용 문서 공개 권한은 시스템 운영자만 줄 수 있습니다.">
      <TableContainer label="치료사별 문서 권한">
        <Table>
          <THead><TR><TH>치료사</TH><TH>등록·관리</TH><TH>공개·철회</TH><TH>공용 문서 공개</TH></TR></THead>
          <TBody>
            {q.data?.map((p) => (
              <TR key={p.membershipId}><TD>{p.name}</TD><TD>{box(p, "canManage", "등록·관리")}</TD><TD>{box(p, "canPublish", "공개·철회")}</TD><TD>{p.canPublishGlobal ? "있음" : "없음"}</TD></TR>
            ))}
          </TBody>
        </Table>
      </TableContainer>
    </Panel>
  );
}
