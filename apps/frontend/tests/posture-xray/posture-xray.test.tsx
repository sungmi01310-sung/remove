import type { PostureAnalysisOutput, PostureComparisonView, PostureMetricResult } from "@remove/shared-types";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { measureLine, viewYaw } from "@/features/posture-xray/metric-overlay";
import { PostureXrayView, deltaOf } from "@/features/posture-xray/posture-xray-view";
import { buildSkeleton } from "@/features/posture-xray/skeleton-model";
import { createProjector } from "@/features/posture-xray/skeleton-renderer";

const metric = (o: Partial<PostureMetricResult>): PostureMetricResult => ({ code: "SHOULDER_TILT_DEG", displayName: "", unit: "deg", value: 2.34, qualityStatus: "AVAILABLE", qualityFlags: [], invalidReasons: {}, validSamples: 40, invalidSamples: 0, coverageRatio: 1, mean: 2.3, median: 2.34, min: 1, max: 4, std: 0.1, q1: 2, q3: 3, iqr: 1, mad: 0.1, meanMinusMedian: 0, outlierCount: 0, outlierCheckApplied: true, medianExcludingOutliers: 2.34, signDefinition: "", metricVersion: "1", ...o });
const analysis = (metrics: PostureMetricResult[]) => ({ captureView: "FRONT", metrics }) as unknown as PostureAnalysisOutput;
const compare = (delta: number | null, status: "COMPARABLE" | "NOT_COMPARABLE" | "COMPARISON_LIMITED") =>
  ({ metrics: [{ code: "SHOULDER_TILT_DEG", unit: "deg", previousValue: 1, currentValue: 2, delta, status, reasons: [] }] }) as unknown as PostureComparisonView;

beforeAll(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
});

describe("표준 골격 모형", () => {
  it("좌우가 대칭이고 좌표가 모두 유효하다", () => {
    const pts = buildSkeleton().flatMap((p) => (p.kind === "bone" ? [p.from, p.to] : p.kind === "ellipsoid" ? [p.center] : p.points));
    expect(pts.length).toBeGreaterThan(500);
    expect(pts.flat().every(Number.isFinite)).toBe(true);
    const key = (x: number, y: number, z: number) => [x, y, z].map((v) => (Math.round(v * 1e4) || 0).toString()).join();
    const set = new Set(pts.map(([x, y, z]) => key(x, y, z)));
    expect(pts.filter(([x, y, z]) => !set.has(key(-x, y, z)))).toEqual([]);
  });
  it("정면에서는 사람의 왼쪽이 화면 오른쪽, 왼쪽 측면에서는 앞이 화면 왼쪽이다", () => {
    const front = createProjector(400, 600, 0);
    expect(front.project([0.1, 1, 0]).x).toBeGreaterThan(200);
    const left = createProjector(400, 600, (viewYaw("LEFT_SIDE") * Math.PI) / 180);
    expect(left.project([0, 1, 0.1]).x).toBeLessThan(200);
    expect(left.project([0.1, 1, 0]).z).toBeGreaterThan(0); // 왼쪽 몸이 가까움
  });
});

describe("측정선", () => {
  it("각도를 그대로 그리고 + 는 왼쪽이 높다", () => {
    const l = measureLine("SHOULDER_TILT_DEG", 3)!;
    expect((Math.atan2(l.to[1] - l.from[1], l.to[0] - l.from[0]) * 180) / Math.PI).toBeCloseTo(3, 6);
    const s = measureLine("SIDE_TRUNK_LEAN_DEG", -5)!;
    expect((Math.atan2(s.to[2] - s.from[2], s.to[1] - s.from[1]) * 180) / Math.PI).toBeCloseTo(-5, 6);
  });
  it("측정 불가이거나 비율 항목이면 그리지 않는다", () => {
    expect(measureLine("SHOULDER_TILT_DEG", null)).toBeNull();
    expect(measureLine("SHOULDER_HEIGHT_OFFSET_RATIO", 0.02)).toBeNull();
  });
});

describe("직전 결과와의 차이", () => {
  it("비교할 수 없으면 숨기고, 비교할 수 있으면 방향만 알린다", () => {
    expect(deltaOf("SHOULDER_TILT_DEG", undefined)).toBeNull();
    expect(deltaOf("SHOULDER_TILT_DEG", compare(1.2, "NOT_COMPARABLE"))).toBeNull();
    expect(deltaOf("SHOULDER_TILT_DEG", compare(null, "COMPARABLE"))).toBeNull();
    expect(deltaOf("SHOULDER_TILT_DEG", compare(-1.24, "COMPARABLE"))).toMatchObject({ text: "1.2° ▼", spoken: "직전보다 1.2° 작음" });
    expect(deltaOf("SHOULDER_TILT_DEG", compare(0.01, "COMPARISON_LIMITED"))).toMatchObject({ text: "변화 없음", limited: true });
  });
});

describe("PostureXrayView", () => {
  it("실제 측정값만 보여 주고 측정 불가를 0으로 바꾸지 않는다", async () => {
    const onSelect = vi.fn();
    render(<PostureXrayView analysis={analysis([metric({}), metric({ code: "HIP_HEIGHT_OFFSET_RATIO", unit: "ratio", value: null, min: null, max: null, qualityStatus: "UNAVAILABLE" })])} selected="SHOULDER_TILT_DEG" onSelect={onSelect} />);
    expect(screen.getByTestId("xray-card-SHOULDER_TILT_DEG")).toHaveTextContent("2.3°");
    expect(screen.getByTestId("xray-card-SHOULDER_TILT_DEG")).toHaveAttribute("aria-pressed", "true");
    const none = screen.getByTestId("xray-card-HIP_HEIGHT_OFFSET_RATIO");
    expect(none).toHaveTextContent("측정 불가");
    expect(none).not.toHaveTextContent("0.0");
    expect(screen.getByTestId("posture-xray")).toHaveTextContent("표준 골격 모형입니다");
    expect(screen.getByTestId("posture-xray")).not.toHaveTextContent(/정상 범위|점수|체지방|cm/);
    await userEvent.click(none);
    expect(onSelect).toHaveBeenCalledWith("HIP_HEIGHT_OFFSET_RATIO");
  });
});
