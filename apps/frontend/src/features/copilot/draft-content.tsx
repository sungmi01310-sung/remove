"use client";

import { useState } from "react";
import type { AgentClaim, AgentDraftView, AgentEvidenceView } from "@remove/shared-types";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Dialog } from "@/components/ui/dialog";
import { Panel } from "@/components/ui/panel";
import { Table, TableContainer, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDate, formatDateTime } from "@/utils/format";
import { ATTRIBUTION, EVIDENCE_TYPE, EXCLUDED_LABEL, FLAG_LABEL, limitationTexts, missingText, roundValue, SECTION_LABEL, toolLabel, valueText, VERIFICATION } from "./labels";

/** 검증을 마친 초안·결과. 문장마다 근거를 열어 볼 수 있다. */
export function DraftContent({ draft }: { draft: AgentDraftView }) {
  const [open, setOpen] = useState<AgentEvidenceView | null>(null);
  const c = draft.content;
  const by = new Map(draft.evidence.map((e) => [e.evidenceId, e]));
  const changed = draft.evidence.filter((e) => e.state !== "CURRENT").length;
  const compared = draft.evidence.filter((e) => e.calculation && e.state !== "REVOKED");
  // 확인할 항목 구역이 있으면 없는 기록은 거기에 이미 적혀 있다
  // 위 비교표에 이미 있는 값만 다시 적은 문장은 되풀이하지 않는다(경고가 붙은 문장은 그대로 보인다)
  const inTable = new Set(compared.map((e) => e.evidenceId));
  const repeated = (x: AgentClaim) => x.origin === "RULE" && x.verification === "SUPPORTED_BY_REFERENCE" && !x.flags.some((f) => f !== "COMPARISON_LIMITED" && FLAG_LABEL[f]) && x.evidenceIds.length > 0 && x.evidenceIds.every((id) => inTable.has(id));
  const sections = c.sections.map((s) => (s.type === "MEASUREMENT_COMPARISON" ? { ...s, claims: s.claims.filter((x) => !repeated(x)) } : s)).filter((s) => s.claims.length);
  const missing = c.sections.some((s) => s.type === "CHECKLIST") ? [] : c.missingRecords;
  const excluded = Object.entries(c.excluded).filter(([, n]) => n > 0);
  return (
    <div className="flex flex-col gap-5" data-testid="copilot-draft" data-version={draft.version}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-bold text-navy">{c.title}</h2>
        <Badge tone="ai">AI 정리</Badge>
        {draft.isMock ? <Badge tone="demo">테스트용 모의 출력</Badge> : null}
        <span className="text-[13px] text-ink-2">
          {[c.period ? `${formatDate(c.period.start)} ~ ${formatDate(c.period.end)}` : null, `초안 ${draft.version}`].filter(Boolean).join(" · ")}
        </span>
      </div>
      {c.notice ? <Alert tone="info" title={c.notice} /> : null}
      {changed ? <Alert tone="warning" title={`근거 ${changed}개가 초안을 만든 뒤 바뀌었거나 볼 수 없게 됐습니다.`}>해당 문장에 표시했습니다.</Alert> : null}
      {c.toolFailures.length ? (
        <Alert tone="warning" title="일부 기록을 조회하지 못했습니다.">{c.toolFailures.map((f) => toolLabel(f.toolName)).join(", ")} 결과가 빠져 있습니다.</Alert>
      ) : null}
      {c.conflicts.length ? (
        <Alert tone="warning" title="서로 다른 내용의 기록이 있습니다.">
          {c.conflicts.map((x, i) => (
            <span key={i} className="mr-3 inline-block">
              <EvidenceRefs ids={x.evidenceIds} by={by} onOpen={setOpen} />
            </span>
          ))}
        </Alert>
      ) : null}

      {compared.length ? (
        <Panel title="측정값 비교" headingLevel={3} description="두 기록의 차이만 계산합니다. 좋아졌는지 나빠졌는지는 판단하지 않습니다.">
          <TableContainer label="측정값 비교">
            <Table>
              <THead><TR><TH>항목</TH><TH numeric>이전</TH><TH numeric>최근</TH><TH numeric>차이</TH><TH>비교 조건</TH><TH>근거</TH></TR></THead>
              <TBody>
                {compared.map((e) => {
                  const k = e.calculation!;
                  return (
                    <TR key={e.evidenceId}>
                      <TD className="font-semibold text-navy">{e.label}</TD>
                      <TD numeric>{valueText(k.previousValue, e.unit)}<span className="block text-[12px] text-ink-2">{formatDate(k.previousRecordedAt)}</span></TD>
                      <TD numeric>{valueText(k.latestValue, e.unit)}<span className="block text-[12px] text-ink-2">{e.recordedAt ? formatDate(e.recordedAt) : ""}</span></TD>
                      <TD numeric>{roundValue(k.delta) > 0 ? "+" : ""}{valueText(k.delta, e.unit)}</TD>
                      <TD>{k.comparability === "COMPARABLE" ? "같음" : <Badge tone="warning">조건이 다름</Badge>}</TD>
                      <TD><EvidenceRefs ids={[e.evidenceId]} by={by} onOpen={setOpen} /></TD>
                    </TR>
                  );
                })}
              </TBody>
            </Table>
          </TableContainer>
        </Panel>
      ) : null}

      {sections.map((s) => (
        <section key={s.type} aria-labelledby={`sec-${s.type}`} data-testid={`section-${s.type}`}>
          <h3 id={`sec-${s.type}`} className="mb-2 text-[15px] font-bold text-navy">{SECTION_LABEL[s.type]}</h3>
          <ul className="flex flex-col gap-2.5">
            {s.claims.map((x) => (
              <ClaimItem key={x.claimId} claim={x} by={by} onOpen={setOpen} />
            ))}
          </ul>
        </section>
      ))}

      {missing.length || excluded.length || c.measurementLimitations.length || c.removedClaims.length ? (
        <section aria-labelledby="sec-limits" className="border-t border-line pt-4" data-testid="copilot-limits">
          <h3 id="sec-limits" className="mb-2 text-[15px] font-bold text-navy">확인이 필요한 내용</h3>
          <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-ink">
            {missing.map((m, i) => <li key={`m${i}`}>{missingText(m)}</li>)}
            {excluded.map(([k, n]) => <li key={k}>{EXCLUDED_LABEL[k] ?? "기타 기록"} {n}건을 뺐습니다.</li>)}
            {limitationTexts(c.measurementLimitations).map((l) => <li key={l}>{l}</li>)}
            {c.removedClaims.length ? <li>근거에서 확인되지 않은 문장 {c.removedClaims.length}개를 뺐습니다.</li> : null}
          </ul>
        </section>
      ) : null}

      {draft.evidence.length ? (
        <details className="rounded-lg border border-line p-4" data-testid="copilot-evidence">
          <summary className="cursor-pointer font-semibold text-navy">근거 목록 {draft.evidence.length}개</summary>
          <ul className="mt-3 flex flex-col divide-y divide-line">
            {draft.evidence.map((e) => (
              <li key={e.evidenceId} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                <EvidenceRefs ids={[e.evidenceId]} by={by} onOpen={setOpen} />
                <span>{e.label || "볼 수 없는 기록"}</span>
                <span className="text-[13px] text-ink-2">{[EVIDENCE_TYPE[e.type], e.recordedAt ? formatDate(e.recordedAt) : null].filter(Boolean).join(" · ")}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      <p className="text-[13px] text-ink-2">저장된 기록을 모아 정리한 내용이며 진단이나 처방이 아닙니다. ‘근거 일치’는 출처와 숫자를 대조했다는 뜻이고 의학적 정확성을 보장하지 않습니다.</p>
      <EvidenceDialog evidence={open} onClose={() => setOpen(null)} />
    </div>
  );
}

function EvidenceRefs({ ids, by, onOpen }: { ids: string[]; by: Map<string, AgentEvidenceView>; onOpen: (e: AgentEvidenceView) => void }) {
  return (
    <>
      {ids.map((id) => {
        const e = by.get(id);
        const gone = !e || e.state === "REVOKED";
        return (
          <button
            key={id}
            type="button"
            disabled={!e}
            onClick={() => e && onOpen(e)}
            aria-label={gone ? `근거 ${id}, 볼 수 없음` : `근거 ${id}, ${e.label}`}
            data-testid={`evidence-${id}`}
            className="tabular mx-0.5 rounded-sm bg-primary-50 px-1.5 text-[13px] font-semibold text-primary hover:underline"
          >
            {id}
          </button>
        );
      })}
    </>
  );
}

function ClaimItem({ claim: c, by, onOpen }: { claim: AgentClaim; by: Map<string, AgentEvidenceView>; onOpen: (e: AgentEvidenceView) => void }) {
  const v = VERIFICATION[c.verification];
  const notes = [...new Set(c.flags.map((f) => FLAG_LABEL[f]).filter(Boolean))];
  return (
    <li className="text-[15px] leading-relaxed text-ink" data-testid="copilot-claim" data-verification={c.verification}>
      {c.text || <span className="text-ink-2">근거 기록을 볼 수 없어 내용을 표시하지 않습니다.</span>}
      <EvidenceRefs ids={c.evidenceIds} by={by} onOpen={onOpen} />
      {c.verification !== "SUPPORTED_BY_REFERENCE" ? <Badge tone={v.tone} className="ml-1">{v.label}</Badge> : null}
      {notes.length ? <span className="block text-[13px] text-warning">{notes.join(" ")}</span> : null}
    </li>
  );
}

const clock = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, "0")}`;

function EvidenceDialog({ evidence: e, onClose }: { evidence: AgentEvidenceView | null; onClose: () => void }) {
  const rows: [string, string | null][] = e
    ? [
        ["종류", EVIDENCE_TYPE[e.type]],
        ["기록일", e.recordedAt ? formatDateTime(e.recordedAt) : null],
        ["값", e.value === null ? null : valueText(e.value, e.unit)],
        ["구분", ATTRIBUTION[e.attribution]],
        ["위치", [e.startMs === null ? null : `${clock(e.startMs)}${e.endMs === null ? "" : `~${clock(e.endMs)}`}`, e.page === null ? null : `${e.page}쪽`, e.sectionPath.join(" › ")].filter(Boolean).join(" · ") || null],
      ]
    : [];
  return (
    <Dialog open={e !== null} onClose={onClose} title={e ? `근거 ${e.evidenceId}` : "근거"} size="lg">
      {e ? (
        <div className="flex flex-col gap-4" data-testid="evidence-detail" data-state={e.state}>
          {e.state === "REVOKED" ? (
            <Alert tone="warning" title="지금은 볼 수 없는 기록입니다.">동의가 철회되었거나 기록이 삭제되어 내용을 표시하지 않습니다.</Alert>
          ) : (
            <>
              <p className="font-bold text-navy">{e.label}</p>
              {e.state === "STALE" ? <Alert tone="warning" title="초안을 만든 뒤 원본이 바뀌었습니다.">아래는 초안을 만들 때의 내용입니다.</Alert> : null}
              <dl className="grid grid-cols-[72px_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-sm">
                {rows.filter(([, v]) => v).map(([k, v]) => (
                  <div key={k} className="contents">
                    <dt className="text-ink-2">{k}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
              </dl>
              {e.quote ? <blockquote className="whitespace-pre-wrap break-words rounded-md border border-line bg-canvas px-4 py-3 text-[15px] leading-relaxed">{e.quote}</blockquote> : null}
              {e.limitations.length ? <ul className="list-disc pl-5 text-sm text-ink-2">{limitationTexts(e.limitations).map((l) => <li key={l}>{l}</li>)}</ul> : null}
            </>
          )}
        </div>
      ) : null}
    </Dialog>
  );
}
