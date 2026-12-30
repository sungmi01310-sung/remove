/** STEP 12 보행 분석 화면 단위 테스트(표시 규칙·차트 변환·Timeline). 보행 계산은 서버 엔진 — 여기서는 표시만. */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { GAIT_QUALITY_STATUSES, type GaitAnalysisOutput, type GaitTimeSeries } from "@remove/shared-types";
import { EventTimeline, toFrameRows, toSignalRows, toWaveRows } from "@/features/gait-analysis/gait-charts";
import { isSupportedProtocol } from "@/features/gait-analysis/gait-setup";
import { CYCLE_LABEL, DIRECTION_LABEL, EVENT_LABEL, GAIT_FLAG_LABEL, GAIT_RECORDING_FPS, MODE_LABEL, QUALITY_LABEL, SEGMENT_LABEL, gaitFlag } from "@/features/gait-analysis/labels";

const FIXTURE = JSON.parse(readFileSync(path.resolve(import.meta.dirname, "../../../packages/shared-types/contracts/fixtures/valid/gait-analysis-output.json"), "utf8")).payload as GaitAnalysisOutput;

describe("보행 결과 표시 문구", () => {
  it("모든 품질 상태·플래그에 문구가 있고, 진단·정상 판정·낙상 위험·점수 표현이 없다", () => {
    for (const s of GAIT_QUALITY_STATUSES) expect(QUALITY_LABEL[s]).toBeTruthy();
    for (const f of FIXTURE.qualityFlags) expect(GAIT_FLAG_LABEL[f]).toBeTruthy();
    const all = [...Object.values(QUALITY_LABEL), ...Object.values(GAIT_FLAG_LABEL), ...Object.values(EVENT_LABEL), ...Object.values(CYCLE_LABEL), ...Object.values(SEGMENT_LABEL), ...Object.values(DIRECTION_LABEL), ...Object.values(MODE_LABEL)].join(" ");
    expect(all).not.toMatch(/정상 보행|비정상|진단합니다|파킨슨|뇌졸중|낙상 위험이|점수|장애 등급|처방/);
    expect(EVENT_LABEL.INITIAL_CONTACT_PROXY).toContain("추정");
    expect(gaitFlag("UNSEEN_CODE")).toBe("UNSEEN_CODE");
    expect(GAIT_RECORDING_FPS).toBeGreaterThanOrEqual(12); // 엔진 최소 관측 FPS 이상으로 기록
  });

  it("MVP 지원 프로토콜: 측면 · 영상 좌우 진행 · 바닥 보행만", () => {
    expect(isSupportedProtocol({ captureView: "LEFT_SIDE", walkingDirection: "IMAGE_RIGHT_TO_LEFT", walkingMode: "OVERGROUND" })).toBe(true);
    expect(isSupportedProtocol({ captureView: "FRONT", walkingDirection: "TOWARDS_CAMERA", walkingMode: "OVERGROUND" })).toBe(false);
    expect(isSupportedProtocol({ captureView: "RIGHT_SIDE", walkingDirection: "IMAGE_LEFT_TO_RIGHT", walkingMode: "TREADMILL" })).toBe(false);
  });
});

describe("차트 변환(측정하지 않은 값은 null — 화면에서 보간하지 않음)", () => {
  const ts: GaitTimeSeries = {
    frames: {
      frameIndex: [0, 1, 2],
      timestampMs: [0, 33.3, 66.7],
      leftHeelRelative: [0.1, null, 0.3],
      rightHeelRelative: [-0.1, -0.2, null],
      leftKneeFlexionDeg: [10, 12, null],
      rightKneeFlexionDeg: [null, 20, 22],
    },
    grids: [
      { segmentId: 0, startMs: 0, intervalMs: 10, length: 3, validWalking: [true, true, true], leftHeelRaw: [0.1, 0.2, 0.3], leftHeelSmoothed: [0.1, 0.2, 0.25], leftHeelSupport: [true, true, true], leftToeRaw: [0, 0, 0], leftToeSmoothed: [0, 0, 0], rightHeelRaw: [null, null, null], rightHeelSmoothed: [null, null, null], rightHeelSupport: [false, false, false], rightToeRaw: [0, 0, 0], rightToeSmoothed: [0, 0, 0] },
      { segmentId: 1, startMs: 1000, intervalMs: 10, length: 2, validWalking: [true, true], leftHeelRaw: [0.5, 0.6], leftHeelSmoothed: [0.5, 0.6], leftHeelSupport: [true, true], leftToeRaw: [0, 0], leftToeSmoothed: [0, 0], rightHeelRaw: [0, 0], rightHeelSmoothed: [0, 0], rightHeelSupport: [true, true], rightToeRaw: [0, 0], rightToeSmoothed: [0, 0] },
    ],
    acceptedEventIds: [],
    units: {},
  };

  it("프레임 행: null 유지", () => {
    const rows = toFrameRows(ts);
    expect(rows.map((r) => r.leftHeel)).toEqual([0.1, null, 0.3]);
    expect(rows[0]!.rightKnee).toBeNull();
  });

  it("격자 Signal: 구간 사이에 null 행을 넣어 선을 끊고, 확정·거부 Peak를 분리", () => {
    const events = [
      { ...FIXTURE.events[0]!, bodySide: "LEFT" as const, eventType: "INITIAL_CONTACT_PROXY" as const, timestampMs: 10, candidatePeakValue: 0.2, accepted: true },
      { ...FIXTURE.events[0]!, bodySide: "LEFT" as const, eventType: "INITIAL_CONTACT_PROXY" as const, timestampMs: 1010, candidatePeakValue: 0.6, accepted: false, eventId: null },
    ];
    const rows = toSignalRows(ts, events, "LEFT");
    const gap = rows.find((r) => r.t === 0.03 && r.raw === null && r.accepted === undefined);
    expect(gap).toBeTruthy();
    expect(rows.filter((r) => r.accepted !== undefined).length).toBe(1);
    expect(rows.filter((r) => r.rejected !== undefined).length).toBe(1);
  });

  it("정규화 Waveform: 101점, 유효 Cycle 수 보존", () => {
    const rows = toWaveRows(FIXTURE.waveformSummary);
    expect(rows.length).toBe(101);
    expect(rows[0]!.pct).toBe(0);
    expect(rows[100]!.pct).toBe(100);
    expect(rows[50]!.leftN).toBe(FIXTURE.waveformSummary.knee.LEFT!.validCycleCount[50]);
  });
});

describe("보행 이벤트 Timeline", () => {
  it("확정 이벤트만 표시하고, 누르면 근거 프레임·검출 방법·추정 안내를 보여 준다", async () => {
    render(<EventTimeline analysis={FIXTURE} />);
    const marks = screen.getAllByTestId("gait-timeline-event");
    expect(marks.length).toBe(FIXTURE.events.filter((e) => e.accepted).length);
    await userEvent.click(marks[0]!);
    const detail = screen.getByTestId("gait-event-detail");
    expect(detail.textContent).toContain("D_FULL");
    expect(detail.textContent).toContain("센서로 측정한 접촉·이탈 시각이 아닙니다");
  });

  it("이벤트·구간이 없으면 그리지 않는다(관찰하지 않은 구간을 잇지 않음)", () => {
    render(<EventTimeline analysis={{ ...FIXTURE, events: [], walkingSegments: [] }} />);
    expect(screen.queryByTestId("gait-timeline")).toBeNull();
    expect(screen.getByText(/표시할 이벤트가 없습니다/)).toBeTruthy();
  });
});
