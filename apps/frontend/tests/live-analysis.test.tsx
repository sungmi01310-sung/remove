import { render, screen } from "@testing-library/react";
import type { LiveMetricsEvent, LiveSessionSummary } from "@remove/shared-types";
import { FEEDBACK_TEXT } from "@/features/live-analysis/labels";
import { LiveSummaryCard } from "@/features/live-analysis/live-analysis-panel";
import { LIVE_WINDOW_SEC, useLiveStore } from "@/features/live-analysis/live-store";
import { liveSocketOrigin } from "@/features/live-analysis/use-live-socket";
import { LIVE_CONSENT_ITEMS, PoseConsentPanel } from "@/features/pose-estimation/components/pose-consent-panel";

const metrics = (gen: number, t0: number, n: number, count = 0): LiveMetricsEvent => ({
  liveSessionId: "s",
  stateVersion: 1,
  sessionGeneration: gen,
  points: Array.from({ length: n }, (_, i) => ({ t: t0 + i * 100, segmentId: 0, raw: 10 + i, smoothed: 10 + i, velocity: 1, quality: 1 })),
  motionState: "READY",
  provisionalRepetitionCount: count,
  latestQuality: { status: "GOOD", validRatio: 1, observedFps: 10, windowMs: 3000, dominantReason: null, flags: [] },
  droppedFrameCount: 0,
  serverProcessingMs: 0.1,
});

describe("실시간 분석 화면 상태(STEP 13)", () => {
  beforeEach(() => useLiveStore.getState().reset("s", "MONITOR"));

  it("그래프 창은 최근 60초·점 수 상한으로 제한된다(메모리 무한 증가 없음)", () => {
    for (let k = 0; k < 30; k++) useLiveStore.getState().pushMetrics(metrics(1, k * 10_000, 100));
    const s = useLiveStore.getState().series;
    expect(s.length).toBeLessThanOrEqual(900);
    expect(s[s.length - 1]!.t - s[0]!.t).toBeLessThanOrEqual(LIVE_WINDOW_SEC);
  });

  it("품질은 Metric마다 갱신된다(구독 시점 Snapshot에 고정되지 않음)", () => {
    const m = metrics(1, 0, 3);
    useLiveStore.getState().pushMetrics({ ...m, latestQuality: { ...m.latestQuality, status: "INSUFFICIENT" } });
    useLiveStore.getState().pushMetrics(metrics(1, 1000, 3));
    expect(useLiveStore.getState().quality?.status).toBe("GOOD");
  });

  it("이전 세대 Metric은 무시한다(Writer 교체 후 늦게 온 결과)", () => {
    useLiveStore.getState().pushMetrics(metrics(2, 0, 5, 3));
    useLiveStore.getState().pushMetrics(metrics(1, 1000, 5, 9));
    expect(useLiveStore.getState().count).toBe(3);
    expect(useLiveStore.getState().generation).toBe(2);
  });

  it("피드백은 최근 5개만 보관", () => {
    for (let i = 0; i < 9; i++) useLiveStore.getState().pushFeedback({ feedbackId: `f${i}`, feedbackType: "MEASURING", severity: "INFO", messageCode: "LIVE_FB_MEASURING", occurredAt: i, expiresAt: i + 1, source: "STREAMING_ENGINE", supportingMetric: null, qualityFlags: [] });
    expect(useLiveStore.getState().feedback).toHaveLength(5);
  });

  it("Socket 주소는 API Origin(경로 제외)", () => {
    expect(liveSocketOrigin()).toEqual({ origin: "http://api.test", insecure: false });
  });

  it("상태는 localStorage에 저장하지 않는다", () => {
    useLiveStore.getState().pushMetrics(metrics(1, 0, 5, 1));
    expect(JSON.stringify({ ...localStorage })).not.toContain("smoothed");
  });

  it("피드백 문구에 진단·처방 표현이 없다", () => {
    const all = Object.values(FEEDBACK_TEXT).join(" ");
    for (const banned of ["진단", "처방", "부상", "낙상", "정확도", "점수", "강도를 높"]) expect(all).not.toContain(banned);
  });
});

describe("동의 항목 E·F", () => {
  it("운동 동작 분석 화면에서만 실시간 동의(E·F)를 표시", () => {
    const { rerender } = render(<PoseConsentPanel status={{}} editable />);
    expect(screen.queryByTestId("consent-LIVE_REMOTE_ANALYSIS")).toBeNull();
    rerender(<PoseConsentPanel status={{ LIVE_REMOTE_ANALYSIS: true }} editable liveItems />);
    expect(screen.getByTestId("consent-LIVE_REMOTE_ANALYSIS").dataset.granted).toBe("true");
    expect(screen.getByTestId("consent-LIVE_THERAPIST_MONITORING").dataset.granted).toBe("false");
    expect(LIVE_CONSENT_ITEMS.map((i) => i.key)).toEqual(["E", "F"]);
  });
});

describe("잠정·확정 결과 분리 표시", () => {
  const base: LiveSessionSummary = {
    id: "s", motionSessionId: "m", patientId: "p", status: "COMPLETED", exerciseType: "ELBOW_FLEXION_EXTENSION", analyzedBodySide: "LEFT", captureView: "LEFT_SIDE", definitionVersion: "1.0.0", engineVersion: "1.0.0", sessionGeneration: 1, therapistMonitoringAllowed: false, startedAt: null, endedAt: null, createdAt: "2026-12-30T00:00:00Z",
    provisional: { repetitionCount: 5, minAngle: 10, maxAngle: 116, observedFrameCount: 100, acceptedFrameCount: 100, droppedFrameCount: 0, duplicateBatchCount: 0, missingSequenceCount: 0 },
    final: { stage: "PROVISIONAL", aiJobId: null, aiJobStatus: null, analysisResultId: null, repetitionCount: null, minAngle: null, maxAngle: null, qualityStatus: null, algorithmVersion: null },
    differenceNotes: [],
  };
  it("확정 결과가 없으면 잠정 결과만 보여 주고 확정 값은 비워 둔다", () => {
    render(<LiveSummaryCard s={base} />);
    expect(screen.getByTestId("live-provisional-count").textContent).toContain("잠정 반복 5회");
    expect(screen.getByTestId("live-result-summary").textContent).toContain("담당 치료사가 확정 분석을 요청");
  });
  it("값이 다르면 차이를 안내(덮어쓰지 않음)", () => {
    render(<LiveSummaryCard s={{ ...base, final: { ...base.final, stage: "PUBLISHED", analysisResultId: "r1", aiJobId: "j1", repetitionCount: 4, minAngle: 11, maxAngle: 110, algorithmVersion: "1.0.0" }, differenceNotes: ["PROVISIONAL_AND_FINAL_COUNT_DIFFER"] }} />);
    const t = screen.getByTestId("live-result-summary").textContent!;
    expect(t).toContain("잠정 반복 5회");
    expect(t).toContain("반복 4회");
    expect(t).toContain("확정 결과를 기준으로");
  });
  it("동의가 없으면 0회·기다리는 중이 아니라 동의가 없다고 표시", () => {
    render(<LiveSummaryCard s={{ ...base, provisional: { ...base.provisional, repetitionCount: null, minAngle: null, maxAngle: null }, final: { ...base.final, stage: "PUBLISHED", aiJobId: "j1" }, differenceNotes: ["FINAL_CONSENT_REQUIRED"] }} />);
    const t = screen.getByTestId("live-result-summary").textContent!;
    expect(t.match(/환자 동의가 없어/g)).toHaveLength(2);
    expect(t).not.toMatch(/잠정 반복|기다리는 중/);
  });
  it("확정 분석이 끝났지만 반복 수가 판정 불가이면 '기다리는 중'이 아니라 판정 불가로 표시", () => {
    render(<LiveSummaryCard s={{ ...base, final: { ...base.final, stage: "FINAL_ANALYSIS_COMPLETED", analysisResultId: "r1", aiJobId: "j1", qualityStatus: "NOT_ANALYZABLE", algorithmVersion: "1.0.0" } }} />);
    const t = screen.getByTestId("live-final-values").textContent!;
    expect(t).toContain("반복 수 판정 불가");
    expect(screen.getByTestId("live-result-summary").textContent).not.toContain("기다리는 중");
  });
});
