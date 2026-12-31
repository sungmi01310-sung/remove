/** STEP 16 지식 검색 화면: API 응답은 테스트용 값이다(실제 검색·LLM은 브라우저 E2E에서 확인). */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { KNOWLEDGE_ANSWER_STATUSES, KNOWLEDGE_CATEGORIES, KNOWLEDGE_VERSION_STATUSES, type KnowledgeAnswerView, type KnowledgeCitationView, type KnowledgeSearchResponse } from "@remove/shared-types";
import { knowledgeApi, knowledgeMimeType } from "@/features/knowledge/api";
import { CitationDialog, safeHttpUrl } from "@/features/knowledge/citation-dialog";
import { KnowledgeSearch } from "@/features/knowledge/knowledge-search";
import { ANSWER_STATUS, answerErrorMessage, CATEGORY_LABEL, pageLabel, VERSION_STATUS, versionLabel } from "@/features/knowledge/labels";
import { isActive, navConfig } from "@/components/layout/nav-config";
import { ApiError } from "@/lib/api-client";

const XSS = '<img src=x onerror="window.__x=1"><script>window.__x=1</script>';
const access = { enabled: true, canManage: false, canPublish: false, canPublishGlobal: false, debugEnabled: false };
const result: KnowledgeSearchResponse = {
  hits: [{ rank: 1, chunkId: "c1", documentId: "d1", documentVersionId: "v1", title: "촬영 안내", versionLabel: "2.1", versionNumber: 2, category: "CAPTURE", visibility: "GLOBAL", pageStart: 3, pageEnd: 4, sectionPath: ["정면"], content: `거리 2.5 m ${XSS}` }],
  corpusVersion: "1.1.1", strategy: "HYBRID_RRF_RERANK", evidenceWeak: false, warnings: [], debug: null,
};
const cite = { id: "k1", ordinal: 1, integrity: "VERIFIED" as const, availability: "AVAILABLE" as const, title: "촬영 안내", versionLabel: "2.1", page: 3 };
const answer: KnowledgeAnswerView = {
  questionId: "q1", question: "거리", answerStatus: "ANSWERED", statusReason: null, claims: [{ claimId: "a", text: `카메라는 2.5 m 떨어진 곳에 둡니다. ${XSS}`, reviewFlags: [], citations: [cite] }],
  conflicts: [], limitations: [], rejectedClaimCount: 1, isMock: false, llmModelId: "m", createdAt: "2026-12-31T00:00:00Z", completedAt: null, expiresAt: "2027-01-01T00:00:00Z", debug: null,
};
const citation: KnowledgeCitationView = {
  id: "k1", ordinal: 1, availability: "AVAILABLE", integrity: "VERIFIED", documentId: "d1", title: "촬영 안내", versionNumber: 2, versionLabel: "2.1", versionStatus: "PUBLISHED",
  sourceUrl: "https://example.test/a", publisher: null, sectionPath: ["정면"], page: 3, quote: XSS, before: "앞 ", after: " 뒤",
};
const wrap = (ui: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
const askQuestion = () => {
  fireEvent.change(screen.getByLabelText("질문"), { target: { value: "카메라 거리" } });
  fireEvent.click(screen.getByRole("button", { name: "찾기" }));
};
const status = (jobStatus: "SUCCEEDED" | "RUNNING" | "FAILED", errorCode: string | null = null) => ({ questionId: "q1", jobId: "j", jobStatus, progress: 0, answerStatus: null, errorCode, errorMessage: null });

beforeEach(() => {
  vi.restoreAllMocks();
  // jsdom에는 showModal이 없어 Dialog가 open 속성으로 연다
  vi.spyOn(knowledgeApi, "access").mockResolvedValue(access);
  vi.spyOn(knowledgeApi, "search").mockResolvedValue(result);
  vi.spyOn(knowledgeApi, "ask").mockResolvedValue({ questionId: "q1", jobId: "j", status: "QUEUED" });
  vi.spyOn(knowledgeApi, "questionResult").mockResolvedValue(answer);
  vi.spyOn(knowledgeApi, "citation").mockResolvedValue(citation);
});

describe("표시 문구", () => {
  it("모든 상태와 유형에 문구가 있다", () => {
    for (const s of KNOWLEDGE_VERSION_STATUSES) expect(VERSION_STATUS[s].label).toBeTruthy();
    for (const s of KNOWLEDGE_ANSWER_STATUSES) expect(ANSWER_STATUS[s].label).toBeTruthy();
    for (const c of KNOWLEDGE_CATEGORIES) expect(CATEGORY_LABEL[c]).toBeTruthy();
  });
  it("쪽·버전·파일 형식·주소", () => {
    expect([pageLabel(null, null), pageLabel(3, 3), pageLabel(3, 4)]).toEqual([null, "3쪽", "3–4쪽"]);
    expect(versionLabel({ versionNumber: 2, versionLabel: "2.1" })).toBe("2.1 (v2)");
    expect([knowledgeMimeType("a.MD"), knowledgeMimeType("a.pdf"), knowledgeMimeType("a.exe"), knowledgeMimeType("pdf")]).toEqual(["text/markdown", "application/pdf", null, "application/pdf"]);
    expect(safeHttpUrl("javascript:alert(1)")).toBeNull();
    expect(safeHttpUrl("data:text/html,x")).toBeNull();
    expect(safeHttpUrl("https://example.test/a")).toBe("https://example.test/a");
  });
  it("모델 사용 불가와 형식 오류를 구분한다", () => {
    expect(answerErrorMessage("LLM_UNAVAILABLE", null)).toContain("모델을 사용할 수 없습니다");
    expect(answerErrorMessage("LLM_OUTPUT_INVALID", null)).toContain("형식");
  });
  it("메뉴: 문서 관리 화면에서 검색 메뉴가 함께 활성화되지 않는다", () => {
    const on = navConfig.therapist.flatMap((g) => g.items).filter((i) => isActive("/therapist/knowledge/documents/x", i));
    expect(on.map((i) => i.label)).toEqual(["지식 문서 관리"]);
  });
});

describe("검색과 답변", () => {
  it("검색 결과를 먼저 보여 주고 답변은 완료된 뒤 표시, 문서 글자를 HTML로 해석하지 않는다", async () => {
    const poll = vi.spyOn(knowledgeApi, "questionStatus").mockResolvedValue(status("RUNNING"));
    const { container } = wrap(<KnowledgeSearch />);
    askQuestion();
    expect(await screen.findByTestId("knowledge-hit")).toBeInTheDocument();
    expect(await screen.findByText(/답변 생성 중/)).toBeInTheDocument();
    expect(screen.queryByTestId("answer-claim")).toBeNull();
    poll.mockResolvedValue(status("SUCCEEDED"));
    expect(await screen.findByTestId("answer-claim", {}, { timeout: 4000 })).toHaveTextContent("<script>");
    expect(container.querySelector("img, script")).toBeNull();
    expect(screen.getByText(/문장 1개를 뺐습니다/)).toBeInTheDocument();
    expect(vi.mocked(knowledgeApi.search).mock.calls[0]![0]).toEqual({ query: "카메라 거리" });
  });
  it("모델을 쓸 수 없으면 실패로 알리고 검색 결과는 유지한다", async () => {
    vi.spyOn(knowledgeApi, "questionStatus").mockResolvedValue(status("FAILED", "LLM_UNAVAILABLE"));
    wrap(<KnowledgeSearch />);
    askQuestion();
    expect(await screen.findByText(/답변 모델을 사용할 수 없습니다/)).toBeInTheDocument();
    expect(screen.getByTestId("knowledge-hit")).toBeInTheDocument();
    expect(screen.getByTestId("knowledge-answer")).toHaveAttribute("data-status", "FAILED");
  });
  it("문서 검색만 고르면 답변을 요청하지 않는다", async () => {
    wrap(<KnowledgeSearch />);
    fireEvent.change(screen.getByLabelText("검색 모드"), { target: { value: "SEARCH" } });
    askQuestion();
    await screen.findByTestId("knowledge-hit");
    expect(knowledgeApi.ask).not.toHaveBeenCalled();
    expect(screen.queryByTestId("knowledge-answer")).toBeNull();
  });
  it("개인정보가 든 질문 거절 메시지를 표시한다", async () => {
    vi.spyOn(knowledgeApi, "search").mockRejectedValue(new ApiError({ message: "질문에 개인을 식별할 수 있는 정보가 있습니다.", code: "KNOWLEDGE_QUESTION_REJECTED", status: 422, requestId: null }));
    wrap(<KnowledgeSearch />);
    askQuestion();
    expect(await screen.findByText(/개인을 식별할 수 있는 정보/)).toBeInTheDocument();
  });
  it("근거 문서가 철회된 문장은 내용을 보여 주지 않고, 근거 부족은 답변처럼 보이지 않는다", async () => {
    vi.spyOn(knowledgeApi, "questionStatus").mockResolvedValue(status("SUCCEEDED"));
    vi.spyOn(knowledgeApi, "questionResult").mockResolvedValue({ ...answer, claims: [{ claimId: "a", text: null, reviewFlags: [], citations: [{ ...cite, availability: "UNAVAILABLE", title: null, versionLabel: null, page: null }] }] });
    wrap(<KnowledgeSearch />);
    askQuestion();
    expect(await screen.findByText(/근거 문서를 지금 사용할 수 없어/)).toBeInTheDocument();
  });
  it("기능이 꺼져 있으면 입력란 대신 안내한다", async () => {
    vi.spyOn(knowledgeApi, "access").mockResolvedValue({ ...access, enabled: false });
    wrap(<KnowledgeSearch />);
    expect(await screen.findByText(/지식 검색이 꺼져 있습니다/)).toBeInTheDocument();
    expect(screen.queryByLabelText("질문")).toBeNull();
  });
});

describe("인용 원문", () => {
  it("인용문을 글자로만 표시한다", async () => {
    const { container } = wrap(<CitationDialog citationId="k1" onClose={() => {}} />);
    expect(await screen.findByTestId("citation-quote")).toHaveTextContent("<script>");
    expect(container.querySelector("img, script")).toBeNull();
    expect(screen.getByText(/3쪽 · 정면/)).toBeInTheDocument();
  });
  it("위치가 모호하면 강조하지 않고, 철회되면 원문을 보여 주지 않는다", async () => {
    vi.spyOn(knowledgeApi, "citation").mockResolvedValue({ ...citation, integrity: "AMBIGUOUS", quote: null, before: null, after: null });
    const { unmount } = wrap(<CitationDialog citationId="k1" onClose={() => {}} />);
    expect(await screen.findByText(/정확한 위치를 표시하지 않습니다/)).toBeInTheDocument();
    expect(screen.queryByTestId("citation-quote")).toBeNull();
    unmount();
    vi.spyOn(knowledgeApi, "citation").mockResolvedValue({ ...citation, availability: "UNAVAILABLE", title: null, quote: null });
    wrap(<CitationDialog citationId="k1" onClose={() => {}} />);
    await waitFor(() => expect(screen.getByTestId("citation-viewer")).toHaveAttribute("data-availability", "UNAVAILABLE"));
    expect(screen.queryByTestId("citation-quote")).toBeNull();
  });
});
