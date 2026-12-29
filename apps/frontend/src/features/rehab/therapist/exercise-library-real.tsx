"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useState } from "react";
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
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/stores/toast-store";
import { formatDate } from "@/utils/format";
import { rehabApi, rk } from "../api";
import { MutationError, QueryState } from "../common";
import { BODY_REGION, CATEGORY, EXERCISE_STATUS, StatusPill } from "../labels";
import { useOrg } from "../use-org";

const CATS = ["MOBILITY", "STRETCHING", "STRENGTHENING", "BALANCE", "GAIT", "POSTURE"];

/**
 * 운동 라이브러리(실제 API, 기관 범위). 정보 중심 테이블 + 상세 패널.
 * 미디어가 없는 콘텐츠는 '미디어 없음'으로 표시하고 외부 영상 URL을 수집하지 않는다.
 * 카테고리·부위는 콘텐츠 분류이며 질환-운동 자동 추천에 사용하지 않는다.
 */
export function ExerciseLibraryReal() {
  const { orgId } = useOrg();
  const [keyword, setKeyword] = useState("");
  const [q, setQ] = useState<{ keyword?: string; category?: string; bodyRegion?: string; status?: string; page: number }>({ page: 1 });
  const list = useQuery({ queryKey: rk.exercises(orgId, q), queryFn: () => rehabApi.exercises({ ...q, limit: 15 }), placeholderData: keepPreviousData });
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  return (
    <div className="flex flex-col gap-6">
      <Panel title="운동 콘텐츠" action={<Button size="sm" leadingIcon={<Plus aria-hidden className="size-4" />} onClick={() => setCreating(true)}>콘텐츠 등록</Button>} bodyClassName="flex flex-col gap-4">
        <form role="search" className="grid gap-3 md:grid-cols-[1fr_160px_160px_160px]" onSubmit={(e) => { e.preventDefault(); setQ((x) => ({ ...x, keyword: keyword.trim() || undefined, page: 1 })); }}>
          <SearchInput label="운동 검색" placeholder="운동명·코드 (Enter)" value={keyword} onChange={(e) => setKeyword(e.target.value)} onClear={() => { setKeyword(""); setQ((x) => ({ ...x, keyword: undefined, page: 1 })); }} />
          <Select aria-label="카테고리" value={q.category ?? ""} onChange={(e) => setQ((x) => ({ ...x, category: e.target.value || undefined, page: 1 }))} options={[{ value: "", label: "전체 카테고리" }, ...CATS.map((v) => ({ value: v, label: CATEGORY[v]! }))]} />
          <Select aria-label="신체 부위" value={q.bodyRegion ?? ""} onChange={(e) => setQ((x) => ({ ...x, bodyRegion: e.target.value || undefined, page: 1 }))} options={[{ value: "", label: "전체 부위" }, ...Object.entries(BODY_REGION).map(([value, label]) => ({ value, label }))]} />
          <Select aria-label="콘텐츠 상태" value={q.status ?? ""} onChange={(e) => setQ((x) => ({ ...x, status: e.target.value || undefined, page: 1 }))} options={[{ value: "", label: "보관 제외 전체" }, ...Object.entries(EXERCISE_STATUS).map(([value, e]) => ({ value, label: e.label }))]} />
        </form>
        <QueryState query={list} isEmpty={(d) => d.items.length === 0} empty={{ title: "조건에 맞는 운동이 없습니다" }}>
          {(d) => (
            <>
              <TableContainer label="운동 콘텐츠 목록">
                <Table data-testid="exercise-table">
                  <THead><TR><TH>운동명</TH><TH>카테고리</TH><TH>신체 부위</TH><TH>준비물</TH><TH>상태</TH><TH numeric>발행 버전</TH><TH className="text-right">상세</TH></TR></THead>
                  <TBody>
                    {d.items.map((e) => (
                      <TR key={e.id}>
                        <TD><span className="font-semibold text-navy">{e.title}</span><br /><span className="font-mono text-[12px] text-ink-3">{e.code}</span></TD>
                        <TD>{CATEGORY[e.category] ?? e.category}</TD>
                        <TD>{BODY_REGION[e.bodyRegion]}</TD>
                        <TD>{e.equipment ?? "-"}</TD>
                        <TD><StatusPill entry={EXERCISE_STATUS[e.status]} />{e.hasDraft ? <Badge className="ml-1">수정본 있음</Badge> : null}</TD>
                        <TD numeric>{e.latestPublishedVersion ? `v${e.latestPublishedVersion}` : "-"}</TD>
                        <TD className="text-right"><Button size="sm" variant="ghost" onClick={() => setSelected(e.id)}>상세<span className="sr-only"> {e.title}</span></Button></TD>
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
      {selected ? <ExerciseDrawer id={selected} onClose={() => setSelected(null)} /> : null}
      {creating ? <CreateExerciseDrawer onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); setSelected(id); }} /> : null}
    </div>
  );
}

function ExerciseDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const detail = useQuery({ queryKey: rk.exercise(orgId, id), queryFn: () => rehabApi.exercise(id) });
  const versions = useQuery({ queryKey: [...rk.exercise(orgId, id), "versions"], queryFn: () => rehabApi.exerciseVersions(id) });
  const [edit, setEdit] = useState<{ title: string; instructions: string; precautions: string; description: string } | null>(null);
  const refresh = () => { void qc.invalidateQueries({ queryKey: rk.exercise(orgId, id) }); void qc.invalidateQueries({ queryKey: rk.exercisesAll(orgId) }); };
  const save = useMutation({ mutationFn: () => rehabApi.updateExercise(id, edit!), onSuccess: () => { setEdit(null); refresh(); toast.success("수정본(DRAFT)에 저장했습니다", "발행 전에는 기존 프로그램에 영향이 없습니다."); } });
  const publish = useMutation({ mutationFn: () => rehabApi.publishExercise(id), onSuccess: () => { refresh(); toast.success("발행했습니다"); } });
  const archive = useMutation({ mutationFn: () => rehabApi.archiveExercise(id), onSuccess: () => { refresh(); toast.success("보관했습니다", "기존 프로그램과 수행 기록은 그대로 유지됩니다."); } });

  return (
    <Drawer open onClose={onClose} title="운동 콘텐츠 상세">
      <QueryState query={detail}>
        {(e) => {
          const v = e.draft ?? e.current;
          return (
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center gap-2"><h3 className="text-lg font-bold text-navy">{e.title}</h3><StatusPill entry={EXERCISE_STATUS[e.status]} /></div>
              <p className="text-[13px] text-ink-3">{CATEGORY[e.category]} · {BODY_REGION[e.bodyRegion]} · 준비물 {e.equipment ?? "없음"}</p>
              <div className="flex h-28 items-center justify-center rounded-lg border border-dashed border-line-strong bg-canvas text-[13px] text-ink-3" role="img" aria-label="안내 미디어 없음">
                {v?.mediaReference ? `미디어: ${v.mediaReference}` : "안내 미디어 없음(저작권 확인된 미디어 준비 전)"}
              </div>
              {edit ? (
                <form className="flex flex-col gap-3" onSubmit={(ev) => { ev.preventDefault(); save.mutate(); }}>
                  <Field id="ex-title" label="운동명"><Input id="ex-title" value={edit.title} onChange={(ev) => setEdit({ ...edit, title: ev.target.value })} maxLength={120} /></Field>
                  <Field id="ex-desc" label="설명"><Textarea id="ex-desc" rows={2} value={edit.description} onChange={(ev) => setEdit({ ...edit, description: ev.target.value })} maxLength={2000} /></Field>
                  <Field id="ex-inst" label="수행 방법"><Textarea id="ex-inst" rows={4} value={edit.instructions} onChange={(ev) => setEdit({ ...edit, instructions: ev.target.value })} maxLength={4000} /></Field>
                  <Field id="ex-prec" label="주의사항"><Textarea id="ex-prec" rows={3} value={edit.precautions} onChange={(ev) => setEdit({ ...edit, precautions: ev.target.value })} maxLength={2000} /></Field>
                  <MutationError error={save.error} />
                  <div className="flex gap-2"><Button type="submit" loading={save.isPending}>수정본 저장</Button><Button type="button" variant="ghost" onClick={() => setEdit(null)}>취소</Button></div>
                </form>
              ) : (
                <>
                  {e.draft ? <Badge tone="warning">편집 중 수정본 v{e.draft.version} — 발행 전</Badge> : null}
                  <section><h4 className="text-[13px] font-semibold text-ink-3">설명</h4><p className="whitespace-pre-wrap text-[14px]">{v?.description ?? "-"}</p></section>
                  <section><h4 className="text-[13px] font-semibold text-ink-3">수행 방법</h4><p className="whitespace-pre-wrap text-[14px]">{v?.instructions ?? "-"}</p></section>
                  <section><h4 className="text-[13px] font-semibold text-ink-3">주의사항</h4><p className="whitespace-pre-wrap text-[14px]">{v?.precautions ?? "-"}</p></section>
                  {e.status !== "ARCHIVED" ? (
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" variant="secondary" onClick={() => setEdit({ title: v?.title ?? e.title, description: v?.description ?? "", instructions: v?.instructions ?? "", precautions: v?.precautions ?? "" })}>수정</Button>
                      {e.draft ? <Button size="sm" loading={publish.isPending} onClick={() => publish.mutate()}>v{e.draft.version} 발행</Button> : null}
                      <Button size="sm" variant="danger" loading={archive.isPending} onClick={() => window.confirm("보관하면 새 프로그램에 배정할 수 없습니다. 계속할까요?") && archive.mutate()}>보관</Button>
                    </div>
                  ) : null}
                  <MutationError error={publish.error ?? archive.error} />
                </>
              )}
              <section>
                <h4 className="text-[13px] font-semibold text-ink-3">버전 이력</h4>
                <QueryState query={versions}>
                  {(vs) => (
                    <ol className="mt-1 flex flex-col gap-1 text-[13px]">
                      {vs.map((x) => <li key={x.id} className="flex justify-between rounded border border-line px-2 py-1"><span>v{x.version} · {x.status === "PUBLISHED" ? "발행" : "수정본"}</span><span className="text-ink-3">{x.publishedAt ? formatDate(x.publishedAt) : formatDate(x.createdAt)}</span></li>)}
                    </ol>
                  )}
                </QueryState>
              </section>
            </div>
          );
        }}
      </QueryState>
    </Drawer>
  );
}

function CreateExerciseDrawer({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const [f, setF] = useState({ code: "", title: "", category: "STRENGTHENING", bodyRegion: "KNEE", equipment: "", instructions: "", precautions: "" });
  const create = useMutation({ mutationFn: () => rehabApi.createExercise({ ...f, code: f.code.trim().toUpperCase(), equipment: f.equipment || null }), onSuccess: (e) => { void qc.invalidateQueries({ queryKey: rk.exercisesAll(orgId) }); toast.success("작성 중(DRAFT)으로 등록했습니다", "발행해야 프로그램에 배정할 수 있습니다."); onCreated(e.id); } });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  return (
    <Drawer open onClose={onClose} title="운동 콘텐츠 등록">
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
        <Field id="nx-code" label="코드" hint="대문자·숫자·밑줄(예: CLINIC_KNEE_01)" required><Input id="nx-code" value={f.code} onChange={set("code")} maxLength={64} /></Field>
        <Field id="nx-title" label="운동명" required><Input id="nx-title" value={f.title} onChange={set("title")} maxLength={120} /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id="nx-cat" label="카테고리"><Select id="nx-cat" value={f.category} onChange={set("category")} options={CATS.map((v) => ({ value: v, label: CATEGORY[v]! }))} /></Field>
          <Field id="nx-body" label="신체 부위"><Select id="nx-body" value={f.bodyRegion} onChange={set("bodyRegion")} options={Object.entries(BODY_REGION).map(([value, label]) => ({ value, label }))} /></Field>
        </div>
        <Field id="nx-eq" label="준비물"><Input id="nx-eq" value={f.equipment} onChange={set("equipment")} maxLength={120} /></Field>
        <Field id="nx-inst" label="수행 방법"><Textarea id="nx-inst" value={f.instructions} onChange={set("instructions")} maxLength={4000} /></Field>
        <Field id="nx-prec" label="주의사항"><Textarea id="nx-prec" rows={3} value={f.precautions} onChange={set("precautions")} maxLength={2000} /></Field>
        <MutationError error={create.error} />
        <Button type="submit" loading={create.isPending} disabled={!f.code.trim() || !f.title.trim()}>등록</Button>
      </form>
    </Drawer>
  );
}
