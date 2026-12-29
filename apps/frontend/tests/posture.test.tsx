/** STEP 09 자세 측정 화면 단위 테스트(표시 규칙). 측정값 계산은 서버(Python) — 여기서는 표시만 검증한다. */
import { render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { PostureAnalysisOutput } from "@remove/shared-types";
import { PostureEvidence } from "@/features/pose-estimation/components/posture-evidence";
import { METRIC_LABEL, flagLabel, formatMetric } from "@/features/pose-estimation/constants/posture-labels";

const FIXTURE = JSON.parse(readFileSync(path.resolve(import.meta.dirname, "../../../packages/shared-types/contracts/fixtures/valid/posture-analysis-output.json"), "utf8")).payload as PostureAnalysisOutput;

describe("자세 측정 표시", () => {
  it("측정 불가는 0이 아니라 '측정 불가'로 표시, 비율은 기준 길이 대비 %", () => {
    expect(formatMetric(null, "deg")).toBe("측정 불가");
    expect(formatMetric(0, "deg")).toBe("0.0°");
    expect(formatMetric(5.710593, "deg")).toBe("5.7°");
    expect(formatMetric(0.0644, "ratio")).toBe("6.4%");
  });

  it("모든 Metric 코드에 표시 이름·부호 설명이 있다", () => {
    for (const m of FIXTURE.metrics) expect(METRIC_LABEL[m.code]?.name).toBeTruthy();
    expect(flagLabel("CAMERA_ROLL_UNVERIFIED")).toContain("카메라");
    expect(flagLabel("UNKNOWN_FLAG")).toBe("UNKNOWN_FLAG");
  });

  it("근거 시각화: 대표 프레임 자체 값과 세션 대표값(중앙값)을 구분해 표시", () => {
    const frame = FIXTURE.representativeFrame!;
    const m = FIXTURE.metrics.find((x) => x.code === "SHOULDER_TILT_DEG")!;
    render(<PostureEvidence frame={frame} metric={m.code} sessionValue={m.value} unit="deg" />);
    const cap = screen.getByTestId("posture-evidence");
    expect(cap).toHaveTextContent(`대표 프레임 #${frame.frameIndex}`);
    expect(cap).toHaveTextContent(`이 프레임의 값 ${formatMetric(frame.metricValues[m.code] ?? null, "deg")}`);
    expect(cap).toHaveTextContent(`세션 대표값(중앙값) ${formatMetric(m.value, "deg")}`);
    expect(cap.querySelectorAll("circle").length).toBeGreaterThanOrEqual(33);
  });
});
