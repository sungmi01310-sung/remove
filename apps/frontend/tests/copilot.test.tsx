/** STEP 17 Copilot 화면: API 응답은 테스트용 값이다(실제 실행은 브라우저 E2E에서 확인). */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_ATTRIBUTIONS, AGENT_EVIDENCE_TYPES, AGENT_INTENTS, AGENT_OUTCOMES, AGENT_RUN_STATUSES, AGENT_SECTION_TYPES, AGENT_TOOL_NAMES, AGENT_VERIFICATIONS,
  type AgentDraftView, type AgentEvidenceView, type AgentRunDetail, type AgentRunStatus, type AgentTraceView,
} from "@remove/shared-types";
import { copilotApi } from "@/features/copilot/api";
import { CopilotRequestForm } from "@/features/copilot/request-form";
import { CopilotRun } from "@/features/copilot/run-detail";
import { TraceTimeline } from "@/features/copilot/trace-timeline";
import { CopilotOps } from "@/features/admin/copilot-ops";
import { copilotAdminApi } from "@/features/copilot/api";
import { ATTRIBUTION, EVIDENCE_TYPE, INTENT_LABEL, isRunActive, limitationText, missingText, OUTCOME, RUN_STATUS, SECTION_LABEL, TOOL_LABEL, valueText, VERIFICATION, withPeriod } from "@/features/copilot/labels";
import { AUDIO_CONSENT_ITEMS } from "@/features/consultations/consultation-pages";
import { ApiError } from "@/lib/api-client";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }), useParams: () => ({ id: "r1" }) }));

const XSS = '<img src=x onerror="window.__x=1">';
const ev = (evidenceId: string, over: Partial<AgentEvidenceView> = {}): AgentEvidenceView => ({
  evidenceId, type: "POSTURE_MEASUREMENT", sourceId: "s", sourceVersion: "1", recordedAt: "2026-12-20T01:00:00Z", qualityStatus: null, reviewStatus: "REVIEWED", attribution: "MEASURED_RESULT", metricId: "SHOULDER_TILT_DEG",
  label: "어깨선 기울기", value: 3.4, unit: "deg", calculation: null, quote: null, speaker: null, segmentIndex: null, startMs: null, endMs: null, documentId: null, documentVersionId: null, chunkId: null, page: null, sectionPath: [],
  experimental: false, limitations: [], state: "CURRENT", ...over,
});
const calc = { calculationId: "c", previousValue: 5.2, latestValue: 3.4, delta: -1.8, relativeChange: null, previousRecordedAt: "2026-12-01T01:00:00Z", comparability: "COMPARABLE" as const, reasons: [] };
const draft = (over: Partial<AgentDraftView["content"]> = {}, evidence = [ev("E001", { calculation: calc }), ev("E002", { type: "REVIEWED_TRANSCRIPT", attribution: "PATIENT_REPORTED", label: "상담 전사", value: null, quote: `뻐근해요 ${XSS}`, startMs: 61_000, endMs: 65_000 })]): AgentDraftView => ({
  runId: "r1", draftId: "d1", version: 1, contentSha256: "a".repeat(64), evidenceSnapshotHash: "b".repeat(64), createdAt: "2026-12-31T00:00:00Z", isMock: false, evidence,
  content: {
    schemaVersion: "1.0", outputType: "CONSULTATION_BRIEF", title: "다음 상담 준비", period: { start: "2026-12-01", end: "2026-12-31" },
    sections: [{ type: "CONSULTATION_RECORD", claims: [
      { claimId: "C001", text: `환자는 어깨가 뻐근하다고 말함. ${XSS}`, evidenceIds: ["E002"], origin: "LLM", verification: "SUPPORTED_BY_REFERENCE", flags: [] },
      { claimId: "C002", text: "", evidenceIds: ["E001"], origin: "RULE", verification: "SOURCE_ACCESS_REVOKED", flags: [] },
    ] }],
    missingRecords: [{ kind: "GAIT", reason: "NOT_REVIEWED", detail: null }], measurementLimitations: ["CONSENT_NOT_GRANTED_AI_PROCESSING"], conflicts: [], toolFailures: [{ toolName: "get_gait_results", errorCode: "AGENT_TOOL_TIMEOUT" }],
    excluded: { NOT_REVIEWED: 2, DUPLICATE: 0 }, removedClaims: [{ reasons: ["NUMBER_NOT_IN_EVIDENCE"] }], notice: null, reviewRequired: true, ...over,
  },
});
const run = (status: AgentRunStatus, over: Partial<AgentRunDetail> = {}): AgentRunDetail => ({
  id: "r1", threadId: "t1", patientId: "p1", patientName: "가상 환자 01", status, outcome: "ANSWERED", intent: "PREPARE_CONSULTATION", request: "다음 상담 준비해 줘", errorCode: null, errorMessage: null, createdAt: "2026-12-31T00:00:00Z", completedAt: null,
  intentSource: "RULE", route: "FAST_PATH", includeExperimental: false, graphVersion: "1.0.0", jobStatus: "SUCCEEDED", llmModelId: "qwen3-4b-instruct-q4km", isMock: false, usage: null, reviewExpiresAt: null, currentDraftVersion: 1, reviews: [], ...over,
});
type Node = AgentTraceView["nodes"][number];
const node = (name: string, state: Node["state"], over: Partial<Node> = {}): Node => ({ name, state, kind: "RULE", executions: state === "SKIPPED" || state === "PENDING" ? [] : [{ startedAt: "2026-12-31T00:00:00Z", endedAt: "2026-12-31T00:00:01Z", durationMs: 1000, status: "COMPLETED", resultCount: 3, errorCode: null, retryCount: 0 }], tools: [], llmCalls: [], ...over });
const trace: AgentTraceView = { runId: "r1", traceId: "r1", graphVersion: "1.0.0", nodes: [
  node("classify_intent", "COMPLETED"),
  node("motion_analysis_agent", "FAILED", { kind: "TOOL_AGENT", tools: [{ toolName: "get_gait_results", status: "FAILED", durationMs: 1500, resultCount: null, errorCode: "AGENT_TOOL_TIMEOUT", startedAt: "2026-12-31T00:00:00Z" }] }),
  node("knowledge_rag_agent", "SKIPPED"), node("human_review", "WAITING_FOR_REVIEW", { kind: "HUMAN" }),
] };
const wrap = (ui: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
const fail = (code: string, status: number, message = "서버 안내") => new ApiError({ code: code as never, status, message, details: [], requestId: null } as never);

beforeEach(() => {
  vi.restoreAllMocks();
  push.mockReset();
  vi.spyOn(copilotApi, "trace").mockResolvedValue(trace);
  vi.spyOn(copilotApi, "reviewRequest").mockResolvedValue({ draft: draft(), reviewExpiresAt: null, approvable: true, blockedReason: null });
  vi.spyOn(copilotApi, "result").mockResolvedValue(draft());
  vi.spyOn(copilotApi, "run").mockResolvedValue(run("WAITING_FOR_REVIEW"));
});

describe("표시 문구", () => {
  it("모든 상태와 종류에 문구가 있다", () => {
    const has = (keys: readonly string[], map: object) => expect(keys.filter((k) => !(k in map))).toEqual([]);
    has(AGENT_RUN_STATUSES, RUN_STATUS);
    has(AGENT_INTENTS, INTENT_LABEL);
    has(AGENT_OUTCOMES, OUTCOME);
    has(AGENT_SECTION_TYPES, SECTION_LABEL);
    has(AGENT_EVIDENCE_TYPES, EVIDENCE_TYPE);
    has(AGENT_ATTRIBUTIONS, ATTRIBUTION);
    has(AGENT_VERIFICATIONS, VERIFICATION);
    has(AGENT_TOOL_NAMES, TOOL_LABEL);
  });
  it("기간·값·상태", () => {
    expect(withPeriod(" 보행 기록을 정리해 줘. ", "90")).toBe("최근 90일 기간으로 보행 기록을 정리해 줘.");
    expect(withPeriod("보행", "")).toBe("보행");
    expect([valueText(null, "deg"), valueText(-1.8, "deg"), valueText(104, "steps_per_min"), valueText(0, "records")]).toEqual(["–", "-1.8°", "104걸음/분", "0건"]);
    expect([isRunActive("QUEUED"), isRunActive("APPROVED"), isRunActive("WAITING_FOR_REVIEW"), isRunActive("FAILED")]).toEqual([true, true, false, false]);
    expect(missingText({ kind: "GAIT", reason: "NOT_REVIEWED", detail: null })).toContain("보행");
    expect(limitationText("CONSENT_NOT_GRANTED_SOMETHING")).toContain("동의");
  });
  it("환자 동의 화면에 Copilot 항목이 있다", () => {
    expect(AUDIO_CONSENT_ITEMS.map((i) => i.type)).toContain("AI_COPILOT_RECORD_SYNTHESIS");
  });
});

describe("요청", () => {
  const fill = (v: string) => fireEvent.change(screen.getByLabelText("요청 내용"), { target: { value: v } });
  const submit = () => fireEvent.click(screen.getByRole("button", { name: "요청" }));

  it("고른 기간을 문장에 적어 보내고, 전송 실패 뒤 같은 대화와 같은 키로 다시 보낸다", async () => {
    const thread = vi.spyOn(copilotApi, "createThread").mockResolvedValue({ id: "t9" } as never);
    const create = vi.spyOn(copilotApi, "createRun").mockRejectedValueOnce(fail("NETWORK_ERROR", 0)).mockResolvedValue({ runId: "r9", jobId: "j", status: "QUEUED", replayed: true });
    wrap(<CopilotRequestForm patientId="p1" />);
    expect(screen.getByRole("button", { name: "요청" })).toBeDisabled();
    fill("보행 기록 이력을 정리해 줘.");
    fireEvent.change(screen.getByLabelText("조회 기간"), { target: { value: "90" } });
    submit();
    await screen.findByText("요청하지 못했습니다.");
    submit();
    await waitFor(() => expect(push).toHaveBeenCalledWith("/therapist/copilot/runs/r9"));
    expect(thread).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0]![0]).toEqual({ threadId: "t9", request: "최근 90일 기간으로 보행 기록 이력을 정리해 줘.", includeExperimental: false });
    expect(create.mock.calls[1]).toEqual(create.mock.calls[0]);
  });
  it("동의 필요, 권한 없음, 그 밖의 오류를 구분한다", async () => {
    const thread = vi.spyOn(copilotApi, "createThread");
    wrap(<CopilotRequestForm patientId="p1" />);
    fill("전체 기록 정리");
    for (const [error, text] of [[fail("CONSENT_REQUIRED", 403), /환자 동의가 필요합니다/], [fail("RESOURCE_NOT_FOUND", 404), /볼 수 없는 정보/], [fail("AGENT_BUSY", 429, "진행 중인 작업이 많습니다."), /진행 중인 작업이 많습니다/]] as const) {
      thread.mockRejectedValueOnce(error);
      submit();
      expect(await screen.findByText(text)).toBeInTheDocument();
    }
  });
  it("환자를 고르지 않으면 문서 검색 예시만 보여 준다", () => {
    wrap(<CopilotRequestForm patientId={null} />);
    expect(screen.queryByLabelText("조회 기간")).toBeNull();
    expect(screen.queryByText(/이전 상담 기록을 요약/)).toBeNull();
  });
});

describe("실행과 검토", () => {
  it("진행 중에는 초안을 요청하지 않고, 끝나면 검토 화면을 보여 준다", async () => {
    vi.mocked(copilotApi.run).mockResolvedValueOnce(run("GENERATING", { outcome: null })).mockResolvedValue(run("WAITING_FOR_REVIEW"));
    wrap(<CopilotRun id="r1" />);
    expect(await screen.findByText("문장 작성 중")).toBeInTheDocument();
    expect(copilotApi.reviewRequest).not.toHaveBeenCalled();
    expect(await screen.findByTestId("copilot-review", {}, { timeout: 5000 })).toBeInTheDocument();
  });
  it("초안: 근거 확인, 계산값, 한계 표시. 기록의 글자를 HTML로 해석하지 않는다", async () => {
    const { container } = wrap(<CopilotRun id="r1" />);
    const box = await screen.findByTestId("copilot-draft");
    expect(container.querySelector("img")).toBeNull();
    expect(within(box).getByText("5.2°")).toBeInTheDocument();
    expect(within(box).getByText("-1.8°")).toBeInTheDocument();
    expect(within(box).getByText(/내용을 표시하지 않습니다/)).toBeInTheDocument();
    expect(within(box).getByText(/검토 전 기록 2건/)).toBeInTheDocument();
    expect(within(box).queryByText(/중복 기록/)).toBeNull();
    expect(within(box).getByText(/일부 기록을 조회하지 못했습니다/)).toBeInTheDocument();
    expect(within(box).getByText(/확인되지 않은 문장 1개/)).toBeInTheDocument();
    fireEvent.click(within(box).getAllByTestId("evidence-E002")[0]!);
    const detail = await screen.findByTestId("evidence-detail");
    expect(detail).toHaveTextContent("환자 진술");
    expect(detail).toHaveTextContent("1:01~1:05");
    expect(detail.querySelector("img")).toBeNull();
  });
  it("승인: 화면에서 본 초안과 근거의 해시를 보낸다", async () => {
    const approve = vi.spyOn(copilotApi, "approve").mockResolvedValue(run("APPROVED"));
    wrap(<CopilotRun id="r1" />);
    fireEvent.click(await screen.findByTestId("review-APPROVE"));
    await waitFor(() => expect(approve).toHaveBeenCalledWith("r1", { draftVersion: 1, draftContentHash: "a".repeat(64), evidenceSnapshotHash: "b".repeat(64) }, expect.any(String)));
  });
  it("수정 요청은 의견이 있어야 하고, 근거가 바뀌면 승인할 수 없다", async () => {
    vi.mocked(copilotApi.reviewRequest).mockResolvedValue({ draft: draft(), reviewExpiresAt: null, approvable: false, blockedReason: "AGENT_EVIDENCE_STALE" });
    const change = vi.spyOn(copilotApi, "requestChanges").mockResolvedValue(run("QUEUED"));
    wrap(<CopilotRun id="r1" />);
    expect(await screen.findByTestId("review-APPROVE")).toBeDisabled();
    expect(screen.getByTestId("review-REQUEST_CHANGES")).toBeDisabled();
    fireEvent.change(screen.getByLabelText("검토 의견"), { target: { value: "보행 기록은 빼 주세요" } });
    fireEvent.click(screen.getByTestId("review-REQUEST_CHANGES"));
    await waitFor(() => expect(change).toHaveBeenCalledWith("r1", expect.objectContaining({ comment: "보행 기록은 빼 주세요" }), expect.any(String)));
  });
  it("실패 이유를 구분하고, 기록이 없는 결과를 실패로 보이지 않는다", async () => {
    for (const [r, text] of [
      [run("FAILED", { errorCode: "AGENT_MODEL_UNAVAILABLE", errorMessage: "m" }), "언어 모델을 사용할 수 없습니다."],
      [run("CANCELLED", { errorCode: "AGENT_CONSENT_REVOKED", errorMessage: "m" }), "환자 동의가 없어 중단했습니다."],
      [run("FAILED", { errorCode: "AGENT_TOOL_FAILED", errorMessage: "m" }), "작업을 끝내지 못했습니다."],
      [run("COMPLETED", { outcome: "INSUFFICIENT_EVIDENCE" }), "맞는 기록 없음"],
      [run("PARTIAL", { outcome: "PARTIAL" }), "일부만 확인"],
    ] as const) {
      vi.mocked(copilotApi.run).mockResolvedValue(r);
      const view = wrap(<CopilotRun id="r1" />);
      expect(await screen.findByText(text)).toBeInTheDocument();
      view.unmount();
    }
  });
  it("모의 출력은 표시한다", async () => {
    vi.mocked(copilotApi.run).mockResolvedValue(run("COMPLETED", { isMock: true }));
    wrap(<CopilotRun id="r1" />);
    expect(await screen.findByText("테스트용 모의 출력")).toBeInTheDocument();
  });
});

describe("실행 과정", () => {
  it("실행하지 않은 단계를 실행한 것처럼 그리지 않는다", () => {
    render(<TraceTimeline trace={trace} />);
    expect(screen.queryByTestId("trace-knowledge_rag_agent")).toBeNull();
    expect(screen.getByTestId("copilot-trace-skipped")).toHaveTextContent("지식 문서 담당");
    expect(screen.getByTestId("trace-motion_analysis_agent")).toHaveTextContent("AGENT_TOOL_TIMEOUT");
    expect(screen.getByTestId("trace-human_review")).toHaveAttribute("data-state", "WAITING_FOR_REVIEW");
  });
});

it("관리자 화면: 운영 수치만 보여 준다", async () => {
  vi.spyOn(copilotAdminApi, "metrics").mockResolvedValue({
    runs: { total24h: 7, byStatus: [{ status: "COMPLETED", count: 5 }, { status: "FAILED", count: 2 }], byIntent: [{ intent: "GAIT_COMPARISON", count: 4 }], fastPath24h: 6 }, waitingForReview: 1,
    tools24h: [{ toolName: "get_gait_results", count: 4, failed: 1, p50Ms: 12, p95Ms: 40 }], nodes24h: [], duration24h: { p50Ms: 900, p95Ms: 61_000 }, llm24h: { calls: 1, p50Ms: null, p95Ms: null }, timeouts24h: 0, errors24h: [], queue: { waiting: 0, running: 0 },
  });
  vi.spyOn(copilotAdminApi, "health").mockResolvedValue({ enabled: true, aiServer: "UP", graphVersion: "1.0.0", checkpointer: "UNAVAILABLE", checkpointCount: null, llmAvailable: false, llmModelId: null, reason: null });
  vi.spyOn(copilotAdminApi, "jobs").mockResolvedValue({ items: [], page: 1, pageSize: 10, total: 0 });
  wrap(<CopilotOps />);
  expect(await screen.findByTestId("copilot-ops")).toHaveTextContent("61.0초");
  expect(await screen.findByText("보행 측정값")).toBeInTheDocument();
  expect(await screen.findAllByText("사용 불가")).toHaveLength(2);
});

describe("표시 문구", () => {
  it("반올림한 -0은 0으로, 소수는 둘째 자리까지 적는다", () => {
    expect(valueText(-0.0004, "ratio")).toBe("0");
    expect(valueText(1.23456, "deg")).toBe("1.23°");
    expect([valueText(1.8, "percent"), valueText(3, "times"), valueText(4, "score"), valueText(20, "minutes")]).toEqual(["1.8%", "3회", "4점", "20분"]);
    expect(valueText(null, "deg")).toBe("–");
  });
  it("코드를 그대로 보여 주지 않는다", () => {
    for (const code of ["CAMERA_POSITION_UNVERIFIED", "UNCALIBRATED_DISTANCE", "DIFFERENT_POSE_MODEL", "SOME_NEW_CODE", "CONSENT_NOT_GRANTED_X"]) expect(limitationText(code)).not.toContain(code);
  });
});
