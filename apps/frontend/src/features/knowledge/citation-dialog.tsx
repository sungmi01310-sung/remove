"use client";

import { useQuery } from "@tanstack/react-query";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Dialog } from "@/components/ui/dialog";
import { useOrg } from "@/features/rehab/use-org";
import { knowledgeApi, knowledgeKeys } from "./api";
import { AVAILABILITY, versionLabel } from "./labels";

/** http/https 주소만 링크로 만든다 */
export function safeHttpUrl(url: string | null): string | null {
  try {
    const u = new URL(url ?? "");
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

/**
 * 인용 원문 보기. 열 때마다 서버에서 권한과 공개 상태를 다시 확인한다(캐시를 쓰지 않는다).
 * 원문은 글자로만 표시한다. 위치를 하나로 정하지 못한 인용은 강조하지 않는다.
 */
export function CitationDialog({ citationId, onClose }: { citationId: string | null; onClose: () => void }) {
  const { orgId } = useOrg();
  const q = useQuery({
    queryKey: knowledgeKeys.citation(orgId, citationId ?? "none"),
    queryFn: () => knowledgeApi.citation(citationId!),
    enabled: Boolean(citationId),
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: "always",
    retry: false,
  });
  const c = q.isFetching ? undefined : q.data;
  const url = c ? safeHttpUrl(c.sourceUrl) : null;
  return (
    <Dialog open={Boolean(citationId)} onClose={onClose} title="인용 원문" size="lg">
      <div data-testid="citation-viewer" data-availability={c?.availability} className="flex flex-col gap-4">
        {q.isFetching ? <p className="text-sm text-ink-2" role="status">원문을 확인하는 중…</p> : null}
        {q.isError && !q.isFetching ? <Alert tone="danger" title="인용 원문을 열 수 없습니다.">권한이 없거나 보관 기간이 지났습니다.</Alert> : null}
        {c?.availability === "UNAVAILABLE" ? (
          <Alert tone="warning" title="이 문서는 지금 사용할 수 없습니다.">문서가 철회되거나 삭제되어 원문을 표시하지 않습니다.</Alert>
        ) : c ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-base font-bold text-navy">{c.title}</p>
              <Badge tone={AVAILABILITY[c.availability].tone}>{AVAILABILITY[c.availability].label}</Badge>
            </div>
            {c.availability === "SUPERSEDED" ? <Alert tone="warning" title="새 버전이 공개된 문서입니다.">답변을 만들 때 쓴 이전 버전의 원문을 표시합니다.</Alert> : null}
            <dl className="grid grid-cols-[88px_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-sm">
              <dt className="text-ink-2">버전</dt>
              <dd>{c.versionNumber === null ? "-" : versionLabel({ versionNumber: c.versionNumber, versionLabel: c.versionLabel })}</dd>
              <dt className="text-ink-2">위치</dt>
              <dd>{[c.page === null ? "쪽 번호 없음" : `${c.page}쪽`, c.sectionPath.join(" › ")].filter(Boolean).join(" · ")}</dd>
              {c.publisher ? (
                <>
                  <dt className="text-ink-2">발행</dt>
                  <dd>{c.publisher}</dd>
                </>
              ) : null}
              <dt className="text-ink-2">출처 주소</dt>
              <dd className="break-all">
                {url ? (
                  <a href={url} target="_blank" rel="noopener noreferrer nofollow" className="text-primary underline">
                    {url}
                  </a>
                ) : (
                  "등록되지 않음"
                )}
              </dd>
            </dl>
            {c.quote === null ? (
              <Alert tone="info" title="같은 문구가 여러 곳에 있어 정확한 위치를 표시하지 않습니다.">문서에서 직접 확인해 주세요.</Alert>
            ) : (
              <blockquote className="whitespace-pre-wrap break-words rounded-md border border-line bg-canvas px-4 py-3 text-[15px] leading-relaxed text-ink-2">
                {c.before}
                <mark className="bg-[#fff1b8] text-ink" data-testid="citation-quote">{c.quote}</mark>
                {c.after}
              </blockquote>
            )}
          </>
        ) : null}
      </div>
    </Dialog>
  );
}
