"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { FileText, Search } from "lucide-react";
import { useState } from "react";
import {
  KNOWLEDGE_QUESTION_MAX_LENGTH,
  KNOWLEDGE_QUESTION_MIN_LENGTH,
  type KnowledgeAnswerView,
  type KnowledgeCategory,
  type KnowledgeCitationSummary,
  type KnowledgeRetrievalStrategy,
  type KnowledgeSearchResponse,
} from "@remove/shared-types";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { Panel } from "@/components/ui/panel";
import { Select } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { newRequestId, useOrg } from "@/features/rehab/use-org";
import { ApiError } from "@/lib/api-client";
import { formatDateTime } from "@/utils/format";
import { knowledgeApi, knowledgeKeys } from "./api";
import { CitationDialog } from "./citation-dialog";
import { RetrievalDebugPanel } from "./debug-panel";
import { ANSWER_EXPLANATION, ANSWER_STATUS, answerErrorMessage, AVAILABILITY, CATEGORY_LABEL, categoryOptions, isJobActive, pageLabel, REVIEW_FLAG_LABEL, STRATEGY_LABEL, versionLabel, WARNING_LABEL } from "./labels";

const EXAMPLES = ["정면 촬영은 카메라를 어디에 두나요?", "유효 프레임 비율은 어떻게 계산하나요?", "NRS 점수는 어떻게 기록하나요?"];
const errorText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

type Submitted = { question: string; category?: KnowledgeCategory; withAnswer: boolean };

/**
 * 등록 문서 검색과 근거 기반 답변.
 * 검색 결과를 먼저 보여 주고, 답변은 서버 검증이 끝난 뒤에만 표시한다(생성 중인 글자를 보여 주지 않는다).
 * 답변 모델을 쓸 수 없어도 검색 결과는 남는다.
 */
export function KnowledgeSearch() {
  const { orgId } = useOrg();
  const [question, setQuestion] = useState("");
  const [category, setCategory] = useState<KnowledgeCategory | "">("");
  const [mode, setMode] = useState<"ANSWER" | "SEARCH">("ANSWER");
  const [strategy, setStrategy] = useState<KnowledgeRetrievalStrategy | "">("");
  const [submitted, setSubmitted] = useState<Submitted | null>(null);
  const [citation, setCitation] = useState<string | null>(null);

  const access = useQuery({ queryKey: knowledgeKeys.access(orgId), queryFn: knowledgeApi.access });
  const search = useMutation({ mutationFn: knowledgeApi.search });
  const ask = useMutation({ mutationFn: (s: Submitted) => knowledgeApi.ask({ question: s.question, ...(s.category ? { category: s.category } : {}) }, newRequestId()) });
  const questionId = ask.data?.questionId ?? null;
  const status = useQuery({
    queryKey: knowledgeKeys.question(orgId, questionId ?? "none"),
    queryFn: () => knowledgeApi.questionStatus(questionId!),
    enabled: Boolean(questionId),
    refetchInterval: (q) => (q.state.data && !isJobActive(q.state.data.jobStatus) ? false : 2000),
  });
  const done = status.data?.jobStatus === "SUCCEEDED";
  const answer = useQuery({ queryKey: knowledgeKeys.answer(orgId, questionId ?? "none"), queryFn: () => knowledgeApi.questionResult(questionId!), enabled: Boolean(questionId) && done, gcTime: 0 });

  const text = question.trim();
  const tooShort = text.length < KNOWLEDGE_QUESTION_MIN_LENGTH;
  const run = (value: string) => {
    if (value.trim().length < KNOWLEDGE_QUESTION_MIN_LENGTH || search.isPending || ask.isPending) return;
    const s: Submitted = { question: value.trim(), category: category || undefined, withAnswer: mode === "ANSWER" };
    setSubmitted(s);
    ask.reset();
    search.mutate(
      { query: s.question, ...(s.category ? { category: s.category } : {}), ...(strategy ? { strategy } : {}) },
      { onSuccess: () => s.withAnswer && ask.mutate(s) },
    );
  };

  if (access.data && !access.data.enabled) return <Alert tone="info" title="이 서버에서는 지식 검색이 꺼져 있습니다.">시스템 관리자가 켜면 사용할 수 있습니다.</Alert>;
  if (access.isError) return <Alert tone="danger" title="지식 검색을 사용할 수 없습니다.">{errorText(access.error, "잠시 후 다시 시도해 주세요.")}</Alert>;

  const generating = submitted?.withAnswer && (ask.isPending || (questionId && !answer.data && !answer.isError && status.data?.jobStatus !== "FAILED" && status.data?.jobStatus !== "CANCELLED"));
  const failed = status.data && ["FAILED", "CANCELLED"].includes(status.data.jobStatus) ? status.data : null;

  return (
    <div className="flex flex-col gap-5" data-testid="knowledge-search">
      <Panel
        title="문서에서 찾기"
        description="기관이 공개한 문서와 공용 문서에서 찾습니다. 진단이나 치료 결정에는 답하지 않습니다."
        action={
          <ButtonLink href="/therapist/knowledge/documents" variant="secondary" size="sm">
            <FileText aria-hidden className="size-4" /> 문서 목록
          </ButtonLink>
        }
      >
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(question);
          }}
        >
          <Field id="kq" label="질문" hint="환자 이름, 연락처, 등록번호 등 개인정보를 입력하지 마세요.">
            <Textarea
              id="kq"
              rows={2}
              value={question}
              maxLength={KNOWLEDGE_QUESTION_MAX_LENGTH}
              aria-describedby="kq-hint"
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  run(question);
                }
              }}
            />
          </Field>
          <div className="flex flex-wrap gap-2" aria-label="질문 예시">
            {EXAMPLES.map((x) => (
              <button key={x} type="button" onClick={() => setQuestion(x)} className="rounded-md border border-line-strong bg-surface px-3 py-1.5 text-left text-[13.5px] text-ink hover:border-primary">
                {x}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <Field id="kq-mode" label="검색 모드" className="w-44">
              <Select id="kq-mode" value={mode} onChange={(e) => setMode(e.target.value as typeof mode)} options={[{ value: "ANSWER", label: "검색 + 답변" }, { value: "SEARCH", label: "문서 검색만" }]} />
            </Field>
            <Field id="kq-cat" label="문서 유형" className="w-44">
              <Select id="kq-cat" value={category} placeholder="전체" onChange={(e) => setCategory(e.target.value as KnowledgeCategory | "")} options={categoryOptions} />
            </Field>
            {access.data?.debugEnabled ? (
              <Field id="kq-strategy" label="검색 방식(평가용)" className="w-52">
                <Select
                  id="kq-strategy"
                  value={strategy}
                  placeholder="기본 설정"
                  onChange={(e) => setStrategy(e.target.value as KnowledgeRetrievalStrategy | "")}
                  options={(Object.keys(STRATEGY_LABEL) as KnowledgeRetrievalStrategy[]).map((value) => ({ value, label: STRATEGY_LABEL[value] }))}
                />
              </Field>
            ) : null}
            <Button type="submit" className="ml-auto" disabled={tooShort} loading={search.isPending} leadingIcon={<Search aria-hidden className="size-4" />}>
              찾기
            </Button>
          </div>
        </form>
      </Panel>

      {search.isError ? <Alert live tone="danger" title="검색하지 못했습니다.">{errorText(search.error, "잠시 후 다시 시도해 주세요.")}</Alert> : null}

      {submitted?.withAnswer && search.data ? (
        <Panel title="답변" description={submitted.question}>
          <div className="flex flex-col gap-3" aria-live="polite" data-testid="knowledge-answer" data-status={answer.data?.answerStatus ?? (failed ? "FAILED" : generating ? "GENERATING" : "NONE")}>
            {generating ? (
              <p role="status" className="flex items-center gap-2 text-sm text-ink-2">
                <Spinner size="sm" label="" /> 검색 완료 · 답변 생성 중입니다. 로컬 모델이라 1분 이상 걸릴 수 있습니다.
              </p>
            ) : null}
            {ask.isError ? <Alert live tone="danger" title="답변을 요청하지 못했습니다.">{errorText(ask.error, "잠시 후 다시 시도해 주세요.")}</Alert> : null}
            {failed ? (
              <Alert live tone="danger" title="답변을 만들지 못했습니다.">
                {answerErrorMessage(failed.errorCode, failed.errorMessage)}
              </Alert>
            ) : null}
            {answer.isError ? <Alert live tone="danger" title="답변을 불러오지 못했습니다.">{errorText(answer.error, "잠시 후 다시 시도해 주세요.")}</Alert> : null}
            {answer.data ? <AnswerView answer={answer.data} onCitation={setCitation} /> : null}
          </div>
        </Panel>
      ) : null}

      {search.data ? <SearchResults result={search.data} /> : null}
      <CitationDialog citationId={citation} onClose={() => setCitation(null)} />
    </div>
  );
}

function CitationButton({ c, onOpen }: { c: KnowledgeCitationSummary; onOpen: (id: string) => void }) {
  const gone = c.availability === "UNAVAILABLE";
  return (
    <button
      type="button"
      onClick={() => onOpen(c.id)}
      data-testid={`citation-${c.ordinal}`}
      aria-label={gone ? `출처 ${c.ordinal}, 사용할 수 없음` : `출처 ${c.ordinal}, ${c.title}`}
      className="tabular mx-0.5 rounded-sm bg-primary-50 px-1.5 text-[13px] font-semibold text-primary hover:underline"
    >
      [{c.ordinal}]
    </button>
  );
}

export function AnswerView({ answer, onCitation }: { answer: KnowledgeAnswerView; onCitation: (id: string) => void }) {
  const meta = ANSWER_STATUS[answer.answerStatus];
  const cites = [...answer.claims, ...answer.conflicts].flatMap((c) => c.citations);
  const unique = [...new Map(cites.map((c) => [c.id, c])).values()].sort((a, b) => a.ordinal - b.ordinal);
  const count = (i: string) => cites.filter((c) => c.integrity === i).length;
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="ai">AI 답변</Badge>
        <Badge tone={meta.tone}>{meta.label}</Badge>
        {answer.isMock ? <Badge tone="demo">테스트용 모의 출력</Badge> : null}
      </div>
      {ANSWER_EXPLANATION[answer.answerStatus] ? <p className="text-sm text-ink-2">{ANSWER_EXPLANATION[answer.answerStatus]}</p> : null}
      {answer.claims.length ? (
        <ul className="flex flex-col gap-2.5">
          {answer.claims.map((c) => (
            <li key={c.claimId} className="text-[15.5px] leading-relaxed text-ink" data-testid="answer-claim">
              {c.text ?? <span className="text-ink-2">근거 문서를 지금 사용할 수 없어 내용을 표시하지 않습니다.</span>}
              {c.citations.map((x) => (
                <CitationButton key={x.id} c={x} onOpen={onCitation} />
              ))}
              {c.reviewFlags.filter((f) => REVIEW_FLAG_LABEL[f]).map((f) => (
                <span key={f} className="mt-0.5 block text-[13px] text-warning">확인 필요: {REVIEW_FLAG_LABEL[f]}</span>
              ))}
            </li>
          ))}
        </ul>
      ) : null}
      {answer.conflicts.map((c) => (
        <Alert key={c.conflictId} tone="warning" title="서로 다른 내용이 있는 출처">
          {c.citations.map((x) => (
            <span key={x.id} className="mr-3">
              {x.title ?? "사용할 수 없는 문서"}
              <CitationButton c={x} onOpen={onCitation} />
            </span>
          ))}
        </Alert>
      ))}
      {unique.length ? (
        <div className="border-t border-line pt-3">
          <h3 className="text-[13px] font-semibold text-ink-2">출처</h3>
          <ul className="mt-1.5 flex flex-col gap-1">
            {unique.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-1.5 text-sm">
                <CitationButton c={c} onOpen={onCitation} />
                {c.title ?? "사용할 수 없는 문서"}
                <span className="text-ink-2">{[c.versionLabel, c.page === null ? null : `${c.page}쪽`].filter(Boolean).join(" · ")}</span>
                {c.availability !== "AVAILABLE" ? <Badge tone={AVAILABILITY[c.availability].tone}>{AVAILABILITY[c.availability].label}</Badge> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {answer.limitations.length ? (
        <ul className="list-disc pl-5 text-sm text-ink-2">
          {answer.limitations.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      ) : null}
      {answer.rejectedClaimCount ? <p className="text-[13px] text-ink-2">원문에서 확인되지 않은 문장 {answer.rejectedClaimCount}개를 뺐습니다.</p> : null}
      <p className="text-[13px] text-ink-2">
        의료 판단이 아니라 등록 문서를 정리한 내용입니다. 원문을 확인해 주세요. 질문과 답변은 {formatDateTime(answer.expiresAt)}에 지워집니다.
      </p>
      {answer.debug ? <RetrievalDebugPanel debug={answer.debug} citations={{ verified: count("VERIFIED"), ambiguous: count("AMBIGUOUS"), rejectedClaims: answer.rejectedClaimCount }} /> : null}
    </>
  );
}

function SearchResults({ result }: { result: KnowledgeSearchResponse }) {
  return (
    <Panel title="검색 결과" description={`검색 완료 · ${result.hits.length}건`}>
      <div className="flex flex-col gap-3" data-testid="knowledge-hits">
        {result.warnings.filter((w) => WARNING_LABEL[w]).map((w) => (
          <Alert key={w} tone="warning">{WARNING_LABEL[w]}</Alert>
        ))}
        {result.evidenceWeak && result.hits.length ? <Alert tone="warning" title="질문과 관련이 약한 결과입니다.">비슷한 단어만 겹쳤을 수 있으니 내용을 확인해 주세요.</Alert> : null}
        {result.hits.length === 0 ? <EmptyState title="찾은 문서가 없습니다" description="다른 단어로 바꾸거나 문서 유형을 전체로 바꿔 보세요." /> : null}
        <ol className="flex flex-col divide-y divide-line">
          {result.hits.map((h) => (
            <li key={h.chunkId} className="flex flex-col gap-1.5 py-3.5 first:pt-0" data-testid="knowledge-hit">
              <div className="flex flex-wrap items-center gap-2">
                <span className="tabular text-sm font-semibold text-ink-2">{h.rank}</span>
                <p className="font-semibold text-navy">{h.title}</p>
                <Badge>{CATEGORY_LABEL[h.category]}</Badge>
                {h.visibility === "GLOBAL" ? <Badge tone="info">공용</Badge> : null}
              </div>
              <p className="text-[13px] text-ink-2">{[versionLabel(h), pageLabel(h.pageStart, h.pageEnd), h.sectionPath.join(" › ")].filter(Boolean).join(" · ")}</p>
              <p className="line-clamp-6 whitespace-pre-wrap break-words text-[14.5px] leading-relaxed text-ink">{h.content}</p>
            </li>
          ))}
        </ol>
        {result.debug ? <RetrievalDebugPanel debug={result.debug} titles={new Map(result.hits.map((h) => [h.chunkId, h.title]))} /> : null}
      </div>
    </Panel>
  );
}
