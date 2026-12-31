"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import {
  NOTE_SECTION_OF,
  THERAPY_NOTE_SECTIONS,
  validateNoteSections,
  type ExtractedFact,
  type TherapyNoteDetail,
  type TherapyNoteItem,
  type TherapyNoteSectionKey,
  type TherapyNoteSections,
} from "@remove/shared-types";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { useOrg } from "@/features/rehab/use-org";
import { toast } from "@/stores/toast-store";
import { formatDateTime } from "@/utils/format";
import { consultationApi, consultationKeys, therapyNoteApi } from "./api";
import { NOTE_JOB_ERROR_LABEL, NOTE_REJECT_REASON_LABEL, NOTE_SECTION_LABEL, NOTE_STATUS_LABEL, NOTE_VALIDATION_FLAG_LABEL } from "./labels";

/** 근거 세그먼트로 이동: 전사 검토 화면의 해당 세그먼트를 보여 주고(가능하면) 그 시점부터 재생 */
function goToSegment(index: number) {
  const row = document.querySelector<HTMLElement>(`[data-testid="segment-${index}"]`);
  row?.scrollIntoView({ behavior: "smooth", block: "center" });
  row?.classList.add("ring-2", "ring-primary");
  window.setTimeout(() => row?.classList.remove("ring-2", "ring-primary"), 1600);
  const seek = document.querySelector<HTMLButtonElement>(`[data-testid="segment-seek-${index}"]`);
  if (seek && !seek.disabled) seek.click();
}

/**
 * STEP 15 AI 치료 일지 초안(SOAP). 확정된 전사 검토본만 입력으로 쓰고, 로컬 LLM이 추출한 사실을 서버가 검증·조립한다.
 * - 각 문장은 근거 세그먼트(원문 인용)와 연결된다. 근거 없는 문장은 AI가 만들 수 없고, 치료사가 쓴 문장은 "치료사 작성"으로 구분한다.
 * - 원문에 없는 섹션은 "기록 없음(확인 필요)"으로 둔다(빈칸을 추측으로 채우지 않음).
 * - 진단·예후·처방·치료 계획 변경을 만들지 않으며, 치료사가 근거를 검토하고 확정해야 기록이 된다.
 */
export function TherapyNotePanel({ consultationId, transcriptId, consentOk }: { consultationId: string; transcriptId: string | null; consentOk: boolean }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const tq = useQuery({
    queryKey: consultationKeys.transcript(orgId, transcriptId ?? "none"),
    queryFn: () => consultationApi.transcript(transcriptId!),
    enabled: Boolean(transcriptId),
  });
  const lq = useQuery({
    queryKey: consultationKeys.notes(orgId, consultationId),
    queryFn: () => therapyNoteApi.list(consultationId),
    refetchInterval: (q) => (q.state.data?.activeJob ? 5000 : false),
  });
  const [selected, setSelected] = useState<string | null>(null);
  const notes = lq.data?.notes ?? [];
  const noteId = selected ?? notes[0]?.id ?? null;
  const finalized = tq.data?.reviewStatus === "FINALIZED";

  const generate = useMutation({
    mutationFn: (regenerate: boolean) => therapyNoteApi.generate(consultationId, transcriptId!, regenerate),
    onSuccess: (r) => {
      if (r.noteId) setSelected(r.noteId);
      toast.success(r.replayed ? "같은 검토본으로 만든 초안이 이미 있습니다." : "일지 초안 생성을 요청했습니다. 로컬 모델 처리에 수 분 이상 걸릴 수 있습니다.");
      void qc.invalidateQueries({ queryKey: consultationKeys.notes(orgId, consultationId) });
    },
    onError: (e: Error & { code?: string }) =>
      toast.error(
        e.code === "NOTE_GENERATION_DISABLED"
          ? "이 서버에서는 일지 초안 생성이 비활성화되어 있습니다."
          : e.code === "NOTE_GENERATION_IN_PROGRESS"
            ? "이미 진행 중인 생성 작업이 있습니다."
            : "생성을 요청하지 못했습니다(검토 확정·동의를 확인해주세요).",
      ),
  });

  const job = lq.data?.activeJob ?? null;
  const failed = lq.data?.lastFailedJob ?? null;
  const available = lq.data?.generationAvailable ?? false;
  const canGenerate = Boolean(transcriptId) && finalized && consentOk && available && !job;

  return (
    <Panel
      title="AI 치료 일지 초안 (SOAP)"
      description="확정된 전사 검토본에서 로컬 언어 모델이 사실을 뽑고, 서버가 원문 근거를 검증해 초안을 만듭니다. 진단·처방·치료 계획을 만들지 않으며, 치료사가 근거를 확인하고 확정해야 기록이 됩니다."
      meta={notes.length ? <Badge tone="neutral">초안 {notes.length}개</Badge> : null}
    >
      <div className="flex flex-col gap-4 p-5" data-testid="therapy-note-panel">
        {!available && lq.data ? <Alert tone="info" title="이 서버에서는 AI 일지 초안 생성이 꺼져 있습니다(관리자 설정)." /> : null}
        {!consentOk ? <Alert tone="warning" title="환자의 (D) 전사 텍스트 저장 · (E) AI 치료 일지 초안 작성 동의가 있어야 생성할 수 있습니다." /> : null}
        {transcriptId && tq.data && !finalized ? <Alert tone="warning" title="전사 검토를 확정한 뒤에만 일지 초안을 만들 수 있습니다(미검토 자동 전사는 입력으로 쓰지 않음)." /> : null}
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="primary" disabled={!canGenerate || generate.isPending} onClick={() => generate.mutate(false)} data-testid="note-generate">
            일지 초안 생성
          </Button>
          {notes.length ? (
            <Button size="sm" variant="secondary" disabled={!canGenerate || generate.isPending} onClick={() => generate.mutate(true)} data-testid="note-regenerate">
              새 버전으로 다시 생성
            </Button>
          ) : null}
          {job ? (
            <span className="text-[13px] text-ink-2" data-testid="note-job-status" data-status={job.status}>
              생성 중({job.status}) · 요청 {formatDateTime(job.createdAt)} — CPU 로컬 추론은 수 분~수십 분 걸릴 수 있습니다.
            </span>
          ) : null}
        </div>
        {failed && !job ? (
          <Alert tone="danger" title="최근 생성 작업이 실패했습니다.">
            <span data-testid="note-job-error">{NOTE_JOB_ERROR_LABEL[failed.errorCode ?? ""] ?? failed.errorMessage ?? failed.errorCode ?? "알 수 없는 오류"}</span>
          </Alert>
        ) : null}
        {notes.length > 1 ? (
          <label className="flex items-center gap-2 text-[13px] text-ink-2">
            버전
            <select value={noteId ?? ""} onChange={(e) => setSelected(e.target.value)} className="rounded border border-line px-1 py-0.5" data-testid="note-version-select">
              {notes.map((n) => (
                <option key={n.id} value={n.id}>
                  v{n.version} · {NOTE_STATUS_LABEL[n.status]} · {formatDateTime(n.createdAt)}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {noteId ? <NoteView key={noteId} id={noteId} consultationId={consultationId} /> : lq.data ? <p className="text-sm text-ink-3">아직 일지 초안이 없습니다.</p> : null}
      </div>
    </Panel>
  );
}

function NoteView({ id, consultationId }: { id: string; consultationId: string }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const nq = useQuery({ queryKey: consultationKeys.note(orgId, id), queryFn: () => therapyNoteApi.get(id) });
  const rq = useQuery({ queryKey: consultationKeys.noteRevisions(orgId, id), queryFn: () => therapyNoteApi.revisions(id) });
  const [draft, setDraft] = useState<TherapyNoteSections | null>(null);
  const [reviewed, setReviewed] = useState(false);
  const [comment, setComment] = useState("");

  const apply = (n: TherapyNoteDetail) => {
    qc.setQueryData(consultationKeys.note(orgId, id), n);
    void qc.invalidateQueries({ queryKey: consultationKeys.noteRevisions(orgId, id) });
    void qc.invalidateQueries({ queryKey: consultationKeys.notes(orgId, consultationId) });
    setDraft(null);
  };
  const onErr = (e: Error & { code?: string }) =>
    toast.error(
      e.code === "NOTE_REVISION_CONFLICT"
        ? "다른 사용자가 먼저 수정했습니다. 새로고침 후 다시 시도해주세요."
        : e.code === "NOTE_MOCK_NOT_APPROVABLE"
          ? "Mock(테스트) 출력은 확정할 수 없습니다."
          : e.code === "NOTE_ALREADY_FINALIZED"
            ? "이미 확정되었거나 반려된 일지입니다."
            : "처리하지 못했습니다.",
    );
  const n = nq.data;
  const save = useMutation({ mutationFn: () => therapyNoteApi.edit(id, n!.currentRevision, draft!), onSuccess: (v) => (apply(v), toast.success("수정 내용을 새 Revision으로 저장했습니다.")), onError: onErr });
  const approve = useMutation({ mutationFn: () => therapyNoteApi.approve(id, n!.currentRevision, comment || undefined), onSuccess: (v) => (apply(v), toast.success("일지를 확정했습니다.")), onError: onErr });
  const reject = useMutation({ mutationFn: (reason: string) => therapyNoteApi.reject(id, n!.currentRevision, reason), onSuccess: (v) => (apply(v), toast.success("초안을 반려했습니다.")), onError: onErr });

  const facts = useMemo(() => new Map((n?.facts ?? []).map((f) => [f.factId, f])), [n]);
  const draftErrors = useMemo(() => (draft ? validateNoteSections(draft, new Set(facts.keys())) : []), [draft, facts]);

  if (nq.isError) return <Alert tone="danger" title="일지를 불러오지 못했습니다(동의·권한을 확인해주세요)." />;
  if (!n) return <p className="text-sm text-ink-3">일지 불러오는 중…</p>;
  const editable = n.status === "PENDING_REVIEW" || n.status === "DRAFT";
  const sections = draft ?? n.sections;
  const g = n.generation;

  /** 빈 섹션의 이유를 구분한다. AI가 찾지 못했거나 검증에서 빠진 것을 "원문에 없다"고 말하지 않는다. */
  const emptyReason = (key: TherapyNoteSectionKey) => {
    const rejected = n.rejectedFacts.filter((r) => r.category && NOTE_SECTION_OF[r.category] === key).length;
    if (rejected) return `기록 없음 — AI가 찾은 후보 ${rejected}건이 검증에서 제외되었습니다. 원문에 있는 내용일 수 있으니 아래 제외된 후보와 원문을 확인해주세요.`;
    if (n.facts.some((f) => NOTE_SECTION_OF[f.category] === key)) return "기록 없음 — 이 섹션의 문장이 모두 삭제되었습니다.";
    return "기록 없음 — AI가 해당 내용을 찾지 못했습니다. 원문에 있는지 확인해주세요.";
  };

  const setItems = (key: TherapyNoteSectionKey, items: TherapyNoteItem[]) =>
    setDraft((d) => {
      const base = d ?? structuredClone(n.sections);
      return { ...base, [key]: { status: items.length ? "DOCUMENTED" : "NOT_DOCUMENTED", items } };
    });

  return (
    <div className="flex flex-col gap-4" data-testid="therapy-note" data-status={n.status} data-mock={n.isMock}>
      <div className="flex flex-wrap items-center gap-2">
        <span data-testid="note-status">
          <Badge tone={n.status === "APPROVED" ? "success" : n.status === "REJECTED" ? "danger" : "warning"}>{NOTE_STATUS_LABEL[n.status]}</Badge>
        </span>
        <Badge tone="ai">AI 초안</Badge>
        {n.isMock ? (
          <span data-testid="note-mock-badge">
            <Badge tone="demo">Mock(테스트) 출력 — AI 결과 아님 · 확정 불가</Badge>
          </span>
        ) : null}
        {n.needsReviewCount ? <Badge tone="warning">확인 필요 {n.needsReviewCount}건</Badge> : null}
        <span className="text-[12px] text-ink-3">
          v{n.version} · Revision {n.currentRevision} · 전사 Revision {n.transcriptRevision ?? "—"}
        </span>
      </div>
      {n.inputFlags.length ? (
        <Alert tone="warning" title="전사 원문에 시스템 지시처럼 보이는 문장이 있었습니다.">
          세그먼트 {[...new Set(n.inputFlags.map((f) => f.segmentIndex + 1))].join(", ")} — 모델에는 데이터로만 전달했고, 그 문장을 근거로 한 항목은 확인 필요로 표시했습니다.
        </Alert>
      ) : null}

      <div className="grid gap-3 md:grid-cols-2" data-testid="note-sections">
        {THERAPY_NOTE_SECTIONS.map((key) => {
          const sec = sections[key];
          return (
            <section key={key} className="flex flex-col gap-2 rounded-md border border-line p-3" data-testid={`note-section-${key}`} data-section-status={sec.status}>
              <h3 className="text-[14px] font-semibold text-ink">{NOTE_SECTION_LABEL[key]}</h3>
              {sec.status === "NOT_DOCUMENTED" ? (
                <p className="text-[13px] text-ink-3" data-testid={`note-section-empty-${key}`}>
                  {emptyReason(key)}
                </p>
              ) : null}
              <ul className="flex flex-col gap-2">
                {sec.items.map((item, i) => (
                  <li key={i} className="flex flex-col gap-1 text-[13.5px]" data-testid="note-item" data-origin={item.origin} data-needs-review={item.needsReview}>
                    {draft ? (
                      <span className="flex gap-1">
                        <textarea
                          value={item.text}
                          rows={2}
                          className="w-full rounded-md border border-line px-2 py-1 text-[13.5px]"
                          aria-label={`${NOTE_SECTION_LABEL[key]} ${i + 1}번 문장`}
                          onChange={(e) => {
                            const items = [...sec.items];
                            // 문장을 고치면 원문 근거와 더 이상 같지 않으므로 치료사 작성 문장으로 바꾸고 근거 연결을 해제한다
                            items[i] = { text: e.target.value, factIds: [], origin: "THERAPIST", needsReview: false };
                            setItems(key, items);
                          }}
                        />
                        <Button size="sm" variant="secondary" onClick={() => setItems(key, sec.items.filter((_, j) => j !== i))} aria-label="문장 삭제">
                          삭제
                        </Button>
                      </span>
                    ) : (
                      <span className="text-ink">{item.text}</span>
                    )}
                    <span className="flex flex-wrap items-center gap-1">
                      {item.origin === "THERAPIST" ? <Badge tone="info">치료사 작성</Badge> : null}
                      {item.needsReview ? <Badge tone="warning">확인 필요</Badge> : null}
                      {item.factIds.map((fid) => (
                        <FactEvidence key={fid} fact={facts.get(fid)} />
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
              {draft ? (
                <Button size="sm" variant="secondary" onClick={() => setItems(key, [...sec.items, { text: "", factIds: [], origin: "THERAPIST", needsReview: false }])} data-testid={`note-add-${key}`}>
                  문장 추가(치료사 작성)
                </Button>
              ) : null}
            </section>
          );
        })}
      </div>

      {n.rejectedFacts.length ? (
        <details className="text-[12.5px] text-ink-2" data-testid="note-rejected">
          <summary className="cursor-pointer">검증에서 제외된 후보 {n.rejectedFacts.length}건(일지에 넣지 않음 — 원문에 있는 내용도 제외될 수 있으니 확인 필요)</summary>
          <ul className="mt-2 flex flex-col gap-1">
            {n.rejectedFacts.map((r, i) => (
              <li key={i}>
                “{r.statement}” — {r.reasons.map((c) => NOTE_REJECT_REASON_LABEL[c] ?? c).join(", ")}
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {editable ? (
        <div className="flex flex-col gap-3 border-t border-line pt-3">
          {draft ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" onClick={() => save.mutate()} disabled={save.isPending || draftErrors.length > 0} data-testid="note-save">
                수정 저장(새 Revision)
              </Button>
              <Button size="sm" variant="secondary" onClick={() => setDraft(null)}>
                편집 취소
              </Button>
              {draftErrors.length ? <span className="text-[12px] text-danger">빈 문장이나 형식 오류가 있습니다.</span> : <span className="text-[12px] text-ink-3">AI 문장을 고치면 근거 연결이 해제되고 “치료사 작성”으로 표시됩니다.</span>}
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" onClick={() => setDraft(structuredClone(n.sections))} data-testid="note-edit">
                편집
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  const reason = window.prompt("반려 사유를 입력해주세요(일지에 넣지 않을 이유).");
                  if (reason?.trim()) reject.mutate(reason.trim().slice(0, 300));
                }}
                disabled={reject.isPending}
                data-testid="note-reject"
              >
                반려
              </Button>
            </div>
          )}
          {!draft ? (
            <>
              <label className="flex items-start gap-2 text-[13px]">
                <input type="checkbox" checked={reviewed} onChange={(e) => setReviewed(e.target.checked)} data-testid="note-evidence-reviewed" />
                <span>모든 문장의 근거(원문 인용)와 “확인 필요” 항목을 직접 확인했습니다. 확정하면 수정할 수 없습니다.</span>
              </label>
              <input value={comment} onChange={(e) => setComment(e.target.value.slice(0, 500))} placeholder="확정 메모(선택)" className="rounded-md border border-line px-2 py-1 text-[13px]" />
              <div>
                <Button size="sm" variant="primary" onClick={() => approve.mutate()} disabled={!reviewed || n.isMock || approve.isPending} data-testid="note-approve">
                  일지 확정
                </Button>
                {n.isMock ? <span className="ml-2 text-[12px] text-ink-3">Mock 출력은 확정할 수 없습니다.</span> : null}
              </div>
            </>
          ) : null}
        </div>
      ) : (
        <p className="text-[13px] text-ink-2" data-testid="note-final">
          {n.status === "APPROVED" ? `확정된 일지입니다(${n.approvedByName ?? "치료사"} · ${n.approvedAt ? formatDateTime(n.approvedAt) : ""}). 수정할 수 없습니다.` : n.status === "REJECTED" ? "반려된 초안입니다(이력 보존, 수정 불가)." : "이전 확정본으로 대체되었습니다."}
        </p>
      )}

      {g ? (
        <details className="text-[12px] text-ink-2" data-testid="note-generation-info">
          <summary className="cursor-pointer">생성 정보</summary>
          <ul className="mt-2 flex flex-col gap-0.5">
            <li>
              Provider {g.providerType} · 모델 {g.modelId}
              {g.upstreamModel ? ` (${g.upstreamModel})` : ""} · digest {g.modelDigest ? g.modelDigest.slice(0, 12) : "없음(Mock)"}
            </li>
            <li>
              Prompt {g.promptVersion} · 분할 {g.chunkCount} · LLM 호출 {g.llmCallCount}회
            </li>
            <li>
              Token: {g.tokenUsage.promptTokens === null ? "런타임이 보고하지 않음" : `입력 ${g.tokenUsage.promptTokens} / 출력 ${g.tokenUsage.completionTokens}`} · 입력 추정 {g.tokenUsage.estimatedInputTokens}(UTF-8 바이트 기준 추정)
            </li>
            <li>
              검증: 후보 {g.validationSummary.candidateFactCount} · 채택 {g.validationSummary.acceptedFactCount} · 확인 필요 {g.validationSummary.needsReviewFactCount} · 제외 {g.validationSummary.rejectedFactCount}
            </li>
          </ul>
        </details>
      ) : null}
      {rq.data?.length ? (
        <details className="text-[12px] text-ink-2" data-testid="note-revisions">
          <summary className="cursor-pointer">Revision 이력 {rq.data.length}건</summary>
          <ul className="mt-2 flex flex-col gap-1">
            {rq.data.map((r) => (
              <li key={r.version}>
                v{r.version} · {r.revisionType} · {r.editedByName ?? "AI 초안"} · {formatDateTime(r.createdAt)}
                {r.reason ? ` · ${r.reason}` : ""}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

function FactEvidence({ fact }: { fact: ExtractedFact | undefined }) {
  if (!fact) return null;
  return (
    <>
      {fact.evidence.map((e) => (
        <button
          key={`${fact.factId}-${e.segmentIndex}`}
          type="button"
          onClick={() => goToSegment(e.segmentIndex)}
          title={`원문 인용: “${e.quote}”${fact.validationFlags.length ? `\n확인: ${fact.validationFlags.map((f) => NOTE_VALIDATION_FLAG_LABEL[f] ?? f).join(", ")}` : ""}`}
          className="rounded-sm border border-line bg-canvas px-1.5 py-0.5 text-[11.5px] font-semibold text-primary hover:underline"
          data-testid="note-evidence-chip"
          data-segment={e.segmentIndex}
        >
          근거 #{e.segmentIndex + 1}
        </button>
      ))}
    </>
  );
}
