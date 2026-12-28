"use client";

import { Pencil, Save, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SearchInput } from "@/components/ui/search-input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/cn";
import type { TranscriptSegmentView } from "@/types/domain";
import { formatDuration } from "@/utils/format";

export interface TranscriptViewerProps {
  segments: TranscriptSegmentView[];
  /** 근거로 강조할 세그먼트 */
  highlightIds?: string[];
  /** 재생 위치 */
  playheadMs?: number;
  onSeek?: (ms: number) => void;
  onEdit?: (id: string, text: string) => void;
  className?: string;
}

function highlight(text: string, q: string) {
  if (!q) return text;
  const parts = text.split(new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "gi"));
  return parts.map((p, i) => (p.toLowerCase() === q.toLowerCase() ? <mark key={i} className="rounded-sm bg-[#fde68a] px-0.5 text-ink">{p}</mark> : p));
}

/** 상담 원문: 타임스탬프 이동, 검색(강조), 구간별 수정. 화자 라벨은 확인된 구간에만 표시한다. */
export function TranscriptViewer({ segments, highlightIds = [], playheadMs, onSeek, onEdit, className }: TranscriptViewerProps) {
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const refs = useRef<Record<string, HTMLLIElement | null>>({});

  const matches = useMemo(() => (q ? segments.filter((s) => s.text.toLowerCase().includes(q.toLowerCase())).length : null), [q, segments]);
  const activeId = playheadMs == null ? null : segments.find((s) => playheadMs >= s.startOffsetMs && playheadMs < s.endOffsetMs)?.id ?? null;

  useEffect(() => {
    const first = highlightIds[0];
    if (first) refs.current[first]?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [highlightIds]);

  if (segments.length === 0) {
    return <p className={cn("rounded-lg border border-dashed border-line-strong px-4 py-8 text-center text-sm text-ink-2", className)}>표시할 원문이 없습니다.</p>;
  }

  return (
    <div className={cn("flex min-h-0 flex-col gap-3", className)}>
      <SearchInput label="원문 검색" placeholder="원문에서 검색" value={q} onChange={(e) => setQ(e.target.value)} onClear={() => setQ("")} />
      {matches !== null ? (
        <p className="text-[12.5px] text-ink-2" aria-live="polite">
          “{q}” {matches}개 구간
        </p>
      ) : null}
      <ol className="flex flex-col gap-1 overflow-y-auto pr-1">
        {segments.map((s) => {
          const isHi = highlightIds.includes(s.id);
          const isActive = s.id === activeId;
          const dimmed = q && !s.text.toLowerCase().includes(q.toLowerCase());
          return (
            <li
              key={s.id}
              ref={(el) => {
                refs.current[s.id] = el;
              }}
              className={cn(
                "group rounded-md border px-3 py-2.5 transition-colors",
                isHi ? "border-ai bg-ai-50" : isActive ? "border-primary-200 bg-primary-50" : "border-transparent hover:bg-canvas",
                dimmed && "opacity-45",
              )}
            >
              <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
                <button type="button" onClick={() => onSeek?.(s.startOffsetMs)} className="tabular rounded-sm font-semibold text-primary hover:underline" aria-label={`${formatDuration(s.startOffsetMs)} 위치로 이동`}>
                  {formatDuration(s.startOffsetMs)}
                </button>
                {s.speakerLabel ? <span className="font-semibold text-ink">{s.speakerLabel}</span> : <span className="text-ink-3">화자 미확인</span>}
                <span className="font-mono text-[11px] text-ink-3">#{s.segmentIndex + 1}</span>
                {s.origin === "MANUAL_EDIT" ? <Badge tone="info">수정됨</Badge> : null}
                {isHi ? <Badge tone="ai">근거 구간</Badge> : null}
                {onEdit && editing !== s.id ? (
                  <button type="button" onClick={() => (setEditing(s.id), setDraft(s.text))} className="ml-auto inline-flex size-8 items-center justify-center rounded-md text-ink-2 opacity-70 hover:bg-surface hover:opacity-100 focus:opacity-100" aria-label={`${s.segmentIndex + 1}번 구간 수정`}>
                    <Pencil aria-hidden className="size-3.5" />
                  </button>
                ) : null}
              </div>
              {editing === s.id ? (
                <div className="mt-2 flex flex-col gap-2">
                  <label className="sr-only" htmlFor={`seg-${s.id}`}>{s.segmentIndex + 1}번 구간 원문</label>
                  <Textarea id={`seg-${s.id}`} value={draft} onChange={(e) => setDraft(e.target.value)} rows={3} />
                  <div className="flex gap-2">
                    <Button size="sm" leadingIcon={<Save aria-hidden className="size-4" />} onClick={() => (onEdit?.(s.id, draft.trim()), setEditing(null))} disabled={!draft.trim()}>
                      저장(시연)
                    </Button>
                    <Button size="sm" variant="ghost" leadingIcon={<X aria-hidden className="size-4" />} onClick={() => setEditing(null)}>
                      취소
                    </Button>
                  </div>
                </div>
              ) : (
                <p className="mt-1 text-[14.5px] leading-relaxed text-ink">{highlight(s.text, q)}</p>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
