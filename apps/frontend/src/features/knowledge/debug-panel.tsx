import type { KnowledgeRetrievalDebug } from "@remove/shared-types";
import { Table, TableContainer, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { STRATEGY_LABEL } from "./labels";

const n = (v: number | null | undefined, digits = 3) => (v === null || v === undefined ? "–" : v.toFixed(digits));
const ms = (v: number | null | undefined) => (v === null || v === undefined ? "–" : `${Math.round(v).toLocaleString()} ms`);

/** 검색 분석 정보. 서버가 개발·평가 환경에서만 값을 보내며, 내 권한으로 볼 수 있는 조각만 들어 있다. */
export function RetrievalDebugPanel({ debug, titles, citations }: { debug: KnowledgeRetrievalDebug; titles?: Map<string, string>; citations?: { verified: number; ambiguous: number; rejectedClaims: number } }) {
  const t = debug.timings;
  const facts: [string, string][] = [
    ["검색 방식", STRATEGY_LABEL[debug.strategy]],
    ["설정", debug.configVersion],
    ["임베딩 모델", debug.embeddingModel ? `${debug.embeddingModel} (${debug.embeddingDimension ?? "–"}차원)` : "사용 안 함"],
    ["재정렬 모델", debug.rerankerModel ?? "사용 안 함"],
    ["질문 임베딩", ms(t.queryEmbeddingMs)],
    ["DB 검색", ms(t.databaseMs)],
    ["순위 결합", ms(t.fusionMs)],
    ["재정렬", ms(t.rerankMs)],
    ["검색 전체", ms(t.totalMs)],
    ["답변 생성", ms(t.generationMs)],
    ["문맥 토큰(추정)", debug.contextTokenEstimate.toLocaleString()],
    ...(citations ? ([["인용 검증", `확인 ${citations.verified} · 위치 모호 ${citations.ambiguous} · 제외된 문장 ${citations.rejectedClaims}`]] as [string, string][]) : []),
  ];
  return (
    <details className="rounded-lg border border-line bg-surface" data-testid="retrieval-debug">
      <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-ink">검색 분석 (개발·평가용)</summary>
      <div className="flex flex-col gap-3 border-t border-line p-4">
        <dl className="grid gap-x-4 gap-y-1 text-[13px] sm:grid-cols-2">
          {facts.map(([k, v]) => (
            <div key={k} className="flex gap-2">
              <dt className="w-28 shrink-0 text-ink-2">{k}</dt>
              <dd className="tabular min-w-0 break-all">{v}</dd>
            </div>
          ))}
        </dl>
        <TableContainer label="후보 조각 점수">
          <Table className="text-[12.5px]">
            <THead>
              <TR>
                <TH numeric>최종</TH>
                <TH>조각</TH>
                <TH numeric>의미 순위</TH>
                <TH numeric>의미 점수</TH>
                <TH numeric>단어 순위</TH>
                <TH numeric>단어 점수</TH>
                <TH numeric>RRF</TH>
                <TH numeric>재정렬 점수</TH>
                <TH>문맥</TH>
              </TR>
            </THead>
            <TBody>
              {debug.items.map((i) => (
                <TR key={i.chunkId}>
                  <TD numeric>{i.rank}</TD>
                  <TD className="font-mono" title={i.chunkId}>{titles?.get(i.chunkId) ?? i.chunkId.slice(0, 8)}</TD>
                  <TD numeric>{i.denseRank ?? "–"}</TD>
                  <TD numeric>{n(i.denseScore)}</TD>
                  <TD numeric>{i.lexicalRank ?? "–"}</TD>
                  <TD numeric>{n(i.lexicalScore)}</TD>
                  <TD numeric>{n(i.rrfScore, 4)}</TD>
                  <TD numeric>{n(i.rerankerScore, 2)}</TD>
                  <TD className="whitespace-nowrap">{i.sourceId ?? i.excludedReason ?? "–"}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </TableContainer>
      </div>
    </details>
  );
}
