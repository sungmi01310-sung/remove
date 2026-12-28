import { FileText, Quote } from "lucide-react";
import { cn } from "@/lib/cn";
import type { KnowledgeCitation } from "@/types/domain";
import { formatDuration } from "@/utils/format";

/** SOAP 문장의 원문 근거(세그먼트) 칩. 누르면 원문 위치로 이동·강조한다. */
export function EvidenceChip({ index, startMs, active, onSelect }: { index: number; startMs: number | null; active?: boolean; onSelect?: () => void }) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={active}
      className={cn(
        "inline-flex h-7 items-center gap-1 rounded-sm border px-1.5 text-[12px] font-semibold transition-colors",
        active ? "border-ai bg-ai text-white" : "border-[#ddd8f4] bg-ai-50 text-ai hover:border-ai",
      )}
      aria-label={`원문 근거 ${index + 1}번 구간${startMs != null ? ` (${formatDuration(startMs)})` : ""} 보기`}
    >
      <Quote aria-hidden className="size-3" />
      <span className="tabular">#{index + 1}</span>
      {startMs != null ? <span className="tabular font-medium">{formatDuration(startMs)}</span> : null}
    </button>
  );
}

/** 지식 검색 출처 카드: 문서 제목·버전·페이지·발췌 */
export function CitationCard({ citation, index, active, onSelect }: { citation: KnowledgeCitation; index: number; active?: boolean; onSelect?: () => void }) {
  return (
    <article className={cn("rounded-lg border bg-surface p-4 transition-colors", active ? "border-primary shadow-[inset_3px_0_0_#1664E8]" : "border-line")}>
      <header className="flex items-start gap-2">
        <span className="tabular inline-flex size-6 shrink-0 items-center justify-center rounded-sm bg-navy text-[12px] font-bold text-white">{index + 1}</span>
        <div className="min-w-0">
          <h3 className="text-[14px] font-semibold leading-snug text-ink">{citation.documentTitle}</h3>
          <p className="mt-0.5 flex flex-wrap gap-x-2 text-[12.5px] text-ink-2">
            <span>{citation.documentVersion}</span>
            <span>p.{citation.page}</span>
            <span>검색 점수 {citation.score.toFixed(2)} (시연 고정값)</span>
          </p>
        </div>
      </header>
      <blockquote className="mt-3 border-l-2 border-line-strong pl-3 text-[13.5px] leading-relaxed text-ink">{citation.excerpt}</blockquote>
      {onSelect ? (
        <button type="button" onClick={onSelect} className="mt-3 inline-flex min-h-9 items-center gap-1.5 text-[13px] font-semibold text-primary">
          <FileText aria-hidden className="size-4" />
          문서 정보 보기
        </button>
      ) : null}
    </article>
  );
}
