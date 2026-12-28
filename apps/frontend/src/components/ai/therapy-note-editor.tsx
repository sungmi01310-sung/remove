"use client";

import { Plus, Trash2 } from "lucide-react";
import type { SoapItem, SoapSection, TherapyNoteStatus } from "@remove/shared-types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { EvidenceChip } from "./evidence-citation";

export type SoapKey = "subjective" | "objective" | "assessment" | "plan";

export const SOAP_META: Record<SoapKey, { letter: string; title: string; hint: string }> = {
  subjective: { letter: "S", title: "Subjective · 주관적 호소", hint: "환자가 말한 내용" },
  objective: { letter: "O", title: "Objective · 객관적 기록", hint: "측정값·관찰 기록" },
  assessment: { letter: "A", title: "Assessment · 평가", hint: "치료사 판단 (AI는 근거 없는 평가를 작성하지 않음)" },
  plan: { letter: "P", title: "Plan · 계획", hint: "다음 조치" },
};

export interface TherapyNoteEditorProps {
  sections: Record<SoapKey, SoapSection | null>;
  status: TherapyNoteStatus;
  aiGenerated: boolean;
  readOnly?: boolean;
  /** 세그먼트 id → 표시 정보 */
  segmentIndex: Record<string, { index: number; startMs: number }>;
  activeEvidence: string[];
  onEvidenceSelect: (ids: string[]) => void;
  onChange: (key: SoapKey, section: SoapSection | null) => void;
}

/**
 * SOAP 편집기. AI 초안(보라 표식)과 치료사 승인 기록(녹색 표식)을 시각적으로 분리한다.
 * 치료사가 수정·추가한 항목은 근거가 비어 있어도 되며 '치료사 작성'으로 표시한다.
 */
export function TherapyNoteEditor({ sections, status, aiGenerated, readOnly, segmentIndex, activeEvidence, onEvidenceSelect, onChange }: TherapyNoteEditorProps) {
  const approved = status === "APPROVED";
  const isDraft = aiGenerated && (status === "DRAFT" || status === "PENDING_REVIEW");
  return (
    <div className={cn("flex flex-col gap-4 border-l-[3px] pl-4", approved ? "border-success" : isDraft ? "border-ai" : "border-line-strong")}>
      <p className={cn("text-[13px] font-semibold", approved ? "text-success" : isDraft ? "text-ai" : "text-ink-2")}>
        {approved ? "✓ 치료사 승인 기록" : isDraft ? "◇ AI 초안 · 치료사 검토 전 (시연 예시, 실제 LLM 출력 아님)" : "치료사 작성 기록"}
      </p>
      {(Object.keys(SOAP_META) as SoapKey[]).map((key) => {
        const meta = SOAP_META[key];
        const section = sections[key];
        const update = (items: SoapItem[]) => onChange(key, { items });
        return (
          <fieldset key={key} className="rounded-lg border border-line bg-surface">
            <legend className="sr-only">{meta.title}</legend>
            <div className="flex items-center gap-3 border-b border-line px-4 py-2.5">
              <span aria-hidden className="inline-flex size-7 items-center justify-center rounded-sm bg-navy text-sm font-bold text-white">{meta.letter}</span>
              <div className="min-w-0 flex-1">
                <p className="text-[14px] font-bold text-ink">{meta.title}</p>
                <p className="text-[12px] text-ink-2">{meta.hint}</p>
              </div>
              {!readOnly ? (
                <Button size="sm" variant="ghost" leadingIcon={<Plus aria-hidden className="size-4" />} onClick={() => update([...(section?.items ?? []), { text: "", evidenceSegmentIds: [] }])}>
                  항목 추가
                </Button>
              ) : null}
            </div>
            <div className="flex flex-col gap-2 px-4 py-3">
              {!section || section.items.length === 0 ? (
                <p className="text-[13px] text-ink-3">원문에 없음 (미기재)</p>
              ) : (
                section.items.map((item, i) => {
                  const manual = item.evidenceSegmentIds.length === 0;
                  return (
                    <div key={i} className="flex flex-col gap-1.5">
                      <div className="flex items-start gap-2">
                        <label htmlFor={`${key}-${i}`} className="sr-only">{meta.title} {i + 1}번 항목</label>
                        <textarea
                          id={`${key}-${i}`}
                          value={item.text}
                          readOnly={readOnly}
                          rows={2}
                          placeholder="내용을 입력하세요"
                          onChange={(e) => update(section.items.map((it, j) => (j === i ? { ...it, text: e.target.value } : it)))}
                          className={cn("min-h-16 w-full resize-y rounded-md border px-3 py-2 text-[14.5px] leading-relaxed text-ink focus:border-primary focus:outline-none", readOnly ? "border-transparent bg-canvas" : "border-line-strong")}
                        />
                        {!readOnly ? (
                          <button type="button" onClick={() => update(section.items.filter((_, j) => j !== i))} aria-label={`${meta.title} ${i + 1}번 항목 삭제`} className="inline-flex size-9 shrink-0 items-center justify-center rounded-md text-ink-2 hover:bg-danger-50 hover:text-danger">
                            <Trash2 aria-hidden className="size-4" />
                          </button>
                        ) : null}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {item.source === "MEASUREMENT" ? <Badge tone="info">측정 기록</Badge> : null}
                        {manual ? <Badge tone="neutral">치료사 작성</Badge> : null}
                        {item.evidenceSegmentIds.map((id) => {
                          const s = segmentIndex[id];
                          return (
                            <EvidenceChip
                              key={id}
                              index={s?.index ?? 0}
                              startMs={s?.startMs ?? null}
                              active={activeEvidence.includes(id)}
                              onSelect={() => onEvidenceSelect(activeEvidence.includes(id) ? [] : item.evidenceSegmentIds)}
                            />
                          );
                        })}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </fieldset>
        );
      })}
    </div>
  );
}
