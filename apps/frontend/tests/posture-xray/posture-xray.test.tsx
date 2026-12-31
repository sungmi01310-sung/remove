import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import type { PostureAnalysisOutput, PostureComparisonView, PostureMetricResult } from "@remove/shared-types";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Vector3 } from "three";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { measureLine, viewYaw } from "@/features/posture-xray/metric-overlay";
import { PostureXrayView, deltaOf } from "@/features/posture-xray/posture-xray-view";
import { JOINT, parseModel } from "@/features/posture-xray/skeleton-model";
import { cameraDistance, modelRotation } from "@/features/posture-xray/skeleton-scene";

const metric = (o: Partial<PostureMetricResult>): PostureMetricResult => ({ code: "SHOULDER_TILT_DEG", displayName: "", unit: "deg", value: 2.34, qualityStatus: "AVAILABLE", qualityFlags: [], invalidReasons: {}, validSamples: 40, invalidSamples: 0, coverageRatio: 1, mean: 2.3, median: 2.34, min: 1, max: 4, std: 0.1, q1: 2, q3: 3, iqr: 1, mad: 0.1, meanMinusMedian: 0, outlierCount: 0, outlierCheckApplied: true, medianExcludingOutliers: 2.34, signDefinition: "", metricVersion: "1", ...o });
const analysis = (metrics: PostureMetricResult[]) => ({ captureView: "FRONT", metrics }) as unknown as PostureAnalysisOutput;
const compare = (delta: number | null, status: "COMPARABLE" | "NOT_COMPARABLE" | "COMPARISON_LIMITED") =>
  ({ metrics: [{ code: "SHOULDER_TILT_DEG", unit: "deg", previousValue: 1, currentValue: 2, delta, status, reasons: [] }] }) as unknown as PostureComparisonView;

beforeAll(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
});

describe("표준 골격 모형", () => {
  const gz = readFileSync(join(import.meta.dirname, "../../public/xray/skeleton.bin"));
  const raw = gunzipSync(gz);
  const parts = parseModel(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer);

  it("파일이 뼈·연골·몸 윤곽으로 나뉘고 좌표와 삼각형 번호가 유효하다", () => {
    expect(gz.length).toBeLessThan(1_000_000);
    expect(parts.map((p) => p.name)).toEqual(["bone", "cartilage", "skin"]);
    for (const p of parts) {
      expect(p.positions.every((v) => Number.isFinite(v) && Math.abs(v) < 1.8)).toBe(true);
      expect(p.indices.length % 3).toBe(0);
      expect(p.indices.every((v) => v < p.positions.length / 3)).toBe(true);
    }
  });
  it("노랗게 밝히는 관절 위치에 실제로 뼈가 있다", () => {
    const bone = parts[0]!.positions;
    for (const j of Object.values(JOINT)) {
      for (const side of [1, -1]) {
        let best = Infinity;
        for (let i = 0; i < bone.length; i += 3) best = Math.min(best, Math.hypot(bone[i]! - j[0] * side, bone[i + 1]! - j[1], bone[i + 2]! - j[2]));
        expect(best).toBeLessThan(0.035);
      }
    }
  });
  it("정면에서는 사람의 왼쪽이 화면 오른쪽, 왼쪽 측면에서는 앞이 화면 왼쪽이다", () => {
    const turn = (v: [number, number, number], deg: number) => new Vector3(...v).applyAxisAngle(new Vector3(0, 1, 0), modelRotation((deg * Math.PI) / 180));
    expect(turn([0.1, 1, 0], viewYaw("FRONT")).x).toBeGreaterThan(0);
    expect(turn([0, 1, 0.1], viewYaw("LEFT_SIDE")).x).toBeLessThan(0);
    expect(turn([0.1, 1, 0], viewYaw("LEFT_SIDE")).z).toBeGreaterThan(0); // 왼쪽 몸이 가까움
  });
  it("화면이 좁으면 팔이 잘리지 않게 더 멀리서 본다", () => {
    expect(cameraDistance(0.4)).toBeGreaterThan(cameraDistance(0.8));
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
    expect(screen.getByTestId("posture-xray")).toHaveTextContent("BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International");
    expect(screen.getByTestId("posture-xray")).not.toHaveTextContent(/정상 범위|점수|체지방|cm/);
    await userEvent.click(none);
    expect(onSelect).toHaveBeenCalledWith("HIP_HEIGHT_OFFSET_RATIO");
  });
});
