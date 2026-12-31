/** STEP 15 AI 치료 일지 초안 화면: 표시 규칙(근거·확인 필요·기록 없음·Mock 확정 불가)과 문구 안전성. LLM 호출 없음(API 대체). */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { ConsultationTherapyNotesView, TherapyNoteDetail, TherapyNoteGenerationOutput } from "@remove/shared-types";

const NOTE = JSON.parse(
  readFileSync(path.resolve(import.meta.dirname, "../../../packages/shared-types/contracts/fixtures/valid/therapy-note-generation-output.json"), "utf8"),
).payload as TherapyNoteGenerationOutput;

const detail: TherapyNoteDetail = {
  id: "n1",
  consultationId: "c1",
  transcriptId: "t1",
  transcriptRevision: 2,
  version: 1,
  status: "PENDING_REVIEW",
  isMock: true,
  needsReviewCount: 0,
  createdAt: "2026-12-30T00:00:00.000Z",
  approvedAt: null,
  patientId: "p1",
  currentRevision: 0,
  sections: Object.fromEntries(
    (Object.entries(NOTE.soap) as [string, TherapyNoteGenerationOutput["soap"]["subjective"]][]).map(([k, s]) => [k, { status: s.status, items: s.items.map((i) => ({ text: i.text, factIds: i.factIds, origin: "AI" as const, needsReview: i.needsReview })) }]),
  ) as TherapyNoteDetail["sections"],
  facts: NOTE.facts,
  rejectedFacts: [{ category: "PAIN", statement: "오른쪽 무릎 통증 8점", evidence: [], reasons: ["PAIN_SCORE_NOT_IN_EVIDENCE"] }],
  inputFlags: [],
  generation: null,
  approvedByName: null,
  rejectedAt: null,
  updatedAt: "2026-12-30T00:00:00.000Z",
};
const list: ConsultationTherapyNotesView = {
  notes: [{ id: "n1", consultationId: "c1", transcriptId: "t1", transcriptRevision: 2, version: 1, status: "PENDING_REVIEW", isMock: true, needsReviewCount: 0, createdAt: detail.createdAt, approvedAt: null }],
  activeJob: null,
  lastFailedJob: null,
  generationAvailable: true,
  generationUnavailableReason: null,
};

const noteApi = vi.hoisted(() => ({ list: vi.fn(), get: vi.fn(), revisions: vi.fn(), generate: vi.fn(), edit: vi.fn(), approve: vi.fn(), reject: vi.fn() }));
vi.mock("@/features/rehab/use-org", () => ({ useOrg: () => ({ orgId: "o1" }) }));
vi.mock("@/features/consultations/api", async (orig) => ({
  ...(await orig<typeof import("@/features/consultations/api")>()),
  therapyNoteApi: noteApi,
  consultationApi: { transcript: vi.fn(async () => ({ reviewStatus: "FINALIZED" })) },
}));

import { TherapyNotePanel } from "@/features/consultations/therapy-note-panel";
import { NOTE_JOB_ERROR_LABEL, NOTE_REJECT_REASON_LABEL, NOTE_SECTION_LABEL, NOTE_VALIDATION_FLAG_LABEL } from "@/features/consultations/labels";

const wrap = (ui: ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

describe("AI 치료 일지 초안 화면", () => {
  it("Mock 표시·근거 칩·기록 없음 섹션·제외 후보를 보여 주고, Mock은 근거 확인 후에도 확정 버튼이 꺼져 있다", async () => {
    noteApi.list.mockResolvedValue(list);
    noteApi.get.mockResolvedValue(detail);
    noteApi.revisions.mockResolvedValue([]);
    wrap(<TherapyNotePanel consultationId="c1" transcriptId="t1" consentOk />);
    expect(await screen.findByTestId("note-mock-badge")).toHaveTextContent("확정 불가");
    expect(screen.getAllByTestId("note-evidence-chip").length).toBeGreaterThan(0);
    const assessment = screen.getByTestId("note-section-assessment");
    expect(assessment).toHaveAttribute("data-section-status", NOTE.soap.assessment.status);
    if (NOTE.soap.assessment.status === "NOT_DOCUMENTED") expect(assessment).toHaveTextContent("AI가 해당 내용을 찾지 못했습니다");
    expect(screen.getByTestId("note-sections")).not.toHaveTextContent("원문에서 확인되지 않았습니다");
    expect(screen.getByTestId("note-rejected")).toHaveTextContent("원문에 없는 통증 점수");
    await userEvent.click(screen.getByTestId("note-evidence-reviewed"));
    expect(screen.getByTestId("note-approve")).toBeDisabled();
  });

  it("검증에서 제외된 후보가 있는 빈 섹션은 원문에 없다고 말하지 않고 제외 건수를 안내한다", async () => {
    const empty = { status: "NOT_DOCUMENTED" as const, items: [] };
    noteApi.list.mockResolvedValue(list);
    noteApi.get.mockResolvedValue({
      ...detail,
      sections: { ...detail.sections, objective: empty, plan: empty },
      rejectedFacts: [{ category: "EXERCISE_PERFORMED", statement: "스쿼트를 수행", evidence: [], reasons: ["INSTRUCTION_AS_PERFORMED"] }],
    });
    noteApi.revisions.mockResolvedValue([]);
    wrap(<TherapyNotePanel consultationId="c1" transcriptId="t1" consentOk />);
    expect(await screen.findByTestId("note-section-empty-objective")).toHaveTextContent("후보 1건이 검증에서 제외되었습니다");
    expect(screen.getByTestId("note-section-empty-plan")).toHaveTextContent("문장이 모두 삭제되었습니다"); // 사실은 있으나 치료사가 문장을 지운 경우
    expect(screen.getByTestId("note-rejected")).toHaveTextContent("앞으로 하라는 지시를 이미 한 것으로 기록");
  });

  it("동의가 없으면 생성 버튼이 꺼져 있고 안내가 보인다", async () => {
    noteApi.list.mockResolvedValue({ ...list, notes: [] });
    wrap(<TherapyNotePanel consultationId="c1" transcriptId="t1" consentOk={false} />);
    expect(await screen.findByText(/AI 치료 일지 초안 작성 동의/)).toBeInTheDocument();
    expect(screen.getByTestId("note-generate")).toBeDisabled();
  });

  it("문구에 진단·처방·예후 단정 표현이 없고, 평가 섹션은 치료사 발언만이라고 안내한다", () => {
    const all = [...Object.values(NOTE_SECTION_LABEL), ...Object.values(NOTE_JOB_ERROR_LABEL), ...Object.values(NOTE_REJECT_REASON_LABEL), ...Object.values(NOTE_VALIDATION_FLAG_LABEL)].join(" ");
    expect(all).not.toMatch(/진단합니다|처방합니다|예후가|정상입니다|위험도/);
    expect(NOTE_SECTION_LABEL.assessment).toContain("치료사가 말한");
  });
});
