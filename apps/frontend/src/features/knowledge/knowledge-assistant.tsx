"use client";

import { Ban, MessageSquarePlus, SearchX, Send } from "lucide-react";
import { useId, useRef, useState } from "react";
import { CitationCard } from "@/components/ai/evidence-citation";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DemoNotice } from "@/components/ui/demo-notice";
import { ErrorState } from "@/components/ui/error-state";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/cn";
import { answerDemoQuestion } from "@/repositories/demo";
import type { KnowledgeAnswer, KnowledgeDocumentView, KnowledgeThread } from "@/types/domain";
import { formatDate } from "@/utils/format";

const typeMeta: Record<KnowledgeAnswer["type"], { label: string; tone: "info" | "success" | "neutral" | "danger"; icon?: React.ReactNode }> = {
  GROUNDED: { label: "승인 자료 근거", tone: "success" },
  DATA: { label: "내 계획·기록 데이터", tone: "info" },
  NO_ANSWER: { label: "근거 없음", tone: "neutral", icon: <SearchX aria-hidden className="size-3.5" /> },
  BLOCKED: { label: "답변 제한", tone: "danger", icon: <Ban aria-hidden className="size-3.5" /> },
};

const suggestionsByAudience = {
  PATIENT: ["카메라를 어디에 두고 촬영해야 하나요?", "오늘 할 운동이 뭐예요?", "세트 사이에 얼마나 쉬어야 하나요?", "제 어깨가 무슨 병인가요?"],
  THERAPIST: ["유효 프레임 비율은 어떻게 해석하나요?", "보행 촬영 시 카메라 위치는?", "세트 간 휴식 기록 방법", "이 환자에게 맞는 약을 추천해 줘"],
} as const;

/**
 * 승인 자료 기반 지식 검색 UI. 데모 응답은 미리 작성된 예시이며 LLM·RAG를 호출하지 않는다.
 * 실제 연결(STEP 16~17) 시 KnowledgeRepository.ask만 교체하면 되도록 데이터 타입을 분리했다.
 */
export function KnowledgeAssistant({ audience, threads: initialThreads, documents }: { audience: "PATIENT" | "THERAPIST"; threads: KnowledgeThread[]; documents: KnowledgeDocumentView[] }) {
  const [threads, setThreads] = useState(initialThreads);
  const [activeId, setActiveId] = useState(initialThreads[0]?.id ?? "new");
  const [question, setQuestion] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedCitation, setSelectedCitation] = useState<number | null>(null);
  const inputId = useId();
  const listRef = useRef<HTMLOListElement>(null);

  const thread = threads.find((t) => t.id === activeId);
  const messages = thread?.messages ?? [];
  const last = messages.at(-1);
  const visibleDocs = documents.filter((d) => d.status === "APPROVED" && (d.audience === "ALL" || d.audience === audience));

  const ask = (q: string) => {
    const text = q.trim();
    if (!text || pending) return;
    setPending(true);
    setError(null);
    setQuestion("");
    // 응답 생성 중 상태 시연(지연). 실제 요청을 보내지 않는다.
    setTimeout(() => {
      setPending(false);
      if (text.includes("(오류)")) {
        setError("RAG_UNAVAILABLE");
        return;
      }
      const answer = answerDemoQuestion(text);
      setSelectedCitation(null);
      setThreads((ts) => {
        if (thread) return ts.map((t) => (t.id === thread.id ? { ...t, messages: [...t.messages, answer] } : t));
        const nt: KnowledgeThread = { id: `thread-${answer.id}`, title: text.slice(0, 20), updatedAt: answer.createdAt, messages: [answer] };
        setActiveId(nt.id);
        return [nt, ...ts];
      });
      requestAnimationFrame(() => listRef.current?.lastElementChild?.scrollIntoView({ block: "nearest" }));
    }, 900);
  };

  return (
    <div className="flex flex-col gap-4">
      <DemoNotice>미리 작성된 예시 응답입니다. 실제 LLM·RAG를 호출하지 않으며, 출처는 이 프로젝트에서 만든 [시연 자료]로 실제 의료 문헌이 아닙니다.</DemoNotice>
      <div className="grid gap-5 lg:grid-cols-[240px_minmax(0,1fr)] xl:grid-cols-[240px_minmax(0,1fr)_340px]">
        {/* 좌: 대화 기록 */}
        <nav aria-label="대화 기록" className="flex flex-col gap-2 lg:sticky lg:top-20 lg:self-start">
          <Button variant="secondary" size="sm" leadingIcon={<MessageSquarePlus aria-hidden className="size-4" />} onClick={() => (setActiveId("new"), setError(null))}>
            새 질문
          </Button>
          <ul className="flex gap-2 overflow-x-auto lg:flex-col lg:overflow-visible">
            {threads.map((t) => (
              <li key={t.id} className="shrink-0">
                <button
                  type="button"
                  onClick={() => (setActiveId(t.id), setError(null), setSelectedCitation(null))}
                  aria-current={t.id === activeId ? "true" : undefined}
                  className={cn("w-full rounded-md px-3 py-2.5 text-left text-sm", t.id === activeId ? "bg-primary-50 font-semibold text-primary" : "text-ink hover:bg-canvas")}
                >
                  <span className="block truncate">{t.title}</span>
                  <span className="tabular block text-[12px] font-normal text-ink-2">{formatDate(t.updatedAt)} · {t.messages.length}개 질문</span>
                </button>
              </li>
            ))}
          </ul>
        </nav>

        {/* 중앙: 질문·응답 */}
        <section aria-labelledby="qa-title" className="flex min-w-0 flex-col gap-4 rounded-lg border border-line bg-surface p-5">
          <h2 id="qa-title" className="sr-only">질문과 응답</h2>
          <Alert tone="info">질병 진단, 치료법 선택, 약물·처방에 관한 질문에는 답하지 않습니다. 승인된 운동 안내 자료와 내 계획 정보 안에서만 답합니다.</Alert>
          {messages.length === 0 && !pending ? (
            <div className="flex flex-col gap-3 py-4">
              <p className="text-[15px] font-semibold text-ink">무엇을 확인하고 싶으신가요?</p>
              <div className="flex flex-wrap gap-2">
                {[...suggestionsByAudience[audience], "검색 서버 연결 확인 (오류)"].map((s) => (
                  <button key={s} type="button" onClick={() => ask(s)} className="rounded-md border border-line-strong bg-surface px-3 py-2 text-left text-[14px] text-ink hover:border-primary">
                    {s}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          <ol ref={listRef} className="flex flex-col gap-6" aria-live="polite">
            {messages.map((m) => {
              const meta = typeMeta[m.type];
              return (
                <li key={m.id} className="flex flex-col gap-3">
                  <p className="self-end rounded-lg bg-navy px-4 py-2.5 text-[15px] text-white sm:max-w-[80%]">{m.question}</p>
                  <article className={cn("flex flex-col gap-2 rounded-lg border p-4", m.type === "BLOCKED" ? "border-[#f7caca] bg-danger-50" : m.type === "NO_ANSWER" ? "border-line bg-canvas" : "border-line bg-surface")}>
                    <Badge tone={meta.tone} icon={meta.icon} className="self-start">{meta.label}</Badge>
                    <p className="text-[15.5px] leading-relaxed text-ink">{m.answer}</p>
                    {m.citations.length ? (
                      <p className="flex flex-wrap gap-1.5 text-[13px] text-ink-2">
                        출처:
                        {m.citations.map((c, i) => (
                          <button key={`${c.documentId}-${c.page}`} type="button" onClick={() => setSelectedCitation(i)} className="tabular rounded-sm bg-canvas px-1.5 font-semibold text-primary hover:underline">
                            [{i + 1}] p.{c.page}
                          </button>
                        ))}
                      </p>
                    ) : null}
                  </article>
                </li>
              );
            })}
          </ol>
          {pending ? (
            <div role="status" className="flex items-center gap-2 text-sm text-ink-2"><Spinner size="sm" label="" /> 승인 자료에서 근거를 찾고 응답을 생성하는 중… (시연)</div>
          ) : null}
          {error ? <ErrorState title="응답을 생성하지 못했습니다" description="검색 서버에 연결할 수 없습니다. 오류를 정상 응답으로 대체하지 않습니다." code={error} action={<Button size="sm" variant="secondary" onClick={() => setError(null)}>닫기</Button>} /> : null}
          <form
            className="mt-auto flex flex-col gap-2 border-t border-line pt-4"
            onSubmit={(e) => {
              e.preventDefault();
              ask(question);
            }}
          >
            <label htmlFor={inputId} className="text-sm font-semibold text-ink">질문 입력</label>
            <Textarea
              id={inputId}
              rows={2}
              value={question}
              maxLength={300}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  ask(question);
                }
              }}
              placeholder="예: 카메라를 어디에 두고 촬영해야 하나요?"
            />
            <div className="flex items-center justify-between">
              <span className="tabular text-[12px] text-ink-3">{question.length}/300 · Enter 전송, Shift+Enter 줄바꿈</span>
              <Button type="submit" size="sm" loading={pending} disabled={!question.trim()} leadingIcon={<Send aria-hidden className="size-4" />}>보내기</Button>
            </div>
          </form>
        </section>

        {/* 우: 검색 문서와 출처 */}
        <aside aria-labelledby="sources-title" className="flex flex-col gap-3 lg:col-span-2 xl:col-span-1">
          <h2 id="sources-title" className="text-[15px] font-bold text-navy">검색 문서와 출처</h2>
          {last?.citations.length ? (
            last.citations.map((c, i) => <CitationCard key={`${c.documentId}-${c.page}`} citation={c} index={i} active={selectedCitation === i} />)
          ) : (
            <p className="rounded-lg border border-dashed border-line-strong px-4 py-6 text-center text-sm text-ink-2">
              {last?.type === "NO_ANSWER" ? "관련 근거를 찾지 못해 표시할 출처가 없습니다." : last?.type === "DATA" ? "내 계획 데이터에서 답했으므로 문서 출처가 없습니다." : "응답의 출처가 여기에 표시됩니다."}
            </p>
          )}
          <details className="rounded-lg border border-line bg-surface p-4 text-sm">
            <summary className="cursor-pointer font-semibold text-ink">검색 대상 문서 ({visibleDocs.length})</summary>
            <ul className="mt-3 flex flex-col gap-2">
              {visibleDocs.map((d) => (
                <li key={d.id} className="text-[13px]">
                  <p className="font-medium text-ink">{d.title}</p>
                  <p className="text-ink-2">{d.version} · {d.pageCount}쪽 · 승인 {d.approvedBy}</p>
                </li>
              ))}
            </ul>
          </details>
        </aside>
      </div>
    </div>
  );
}
