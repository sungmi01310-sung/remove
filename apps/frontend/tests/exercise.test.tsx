/** STEP 10 운동 동작 분석 화면 단위 테스트(각도 미리보기 parity·표시 규칙). 분석 값 계산은 서버(Python). */
import { render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { ExerciseAnalysisCatalogItem, ExerciseMotionAnalysisOutput, ExerciseResultDetail, PoseLandmarkTuple } from "@remove/shared-types";
import { toAngleRows, toDtwRows } from "@/features/pose-estimation/components/exercise-charts";
import { countText, RepetitionTable } from "@/features/pose-estimation/components/exercise-results-panel";
import { resolveSelection } from "@/features/pose-estimation/components/exercise-setup";
import { flagText, fmtDeg } from "@/features/pose-estimation/constants/exercise-labels";
import { interiorAngleDeg, measureJointAngle } from "@/features/pose-estimation/utils/joint-angle";

const CONTRACTS = path.resolve(import.meta.dirname, "../../../packages/shared-types/contracts");
const PARITY = JSON.parse(readFileSync(path.join(CONTRACTS, "fixtures/exercise-angle-parity.json"), "utf8")) as {
  tolerance: number;
  fillerLandmark: PoseLandmarkTuple;
  groups: Array<{
    exerciseType: string;
    side: string;
    requiredLandmarks: [number, number, number];
    minVisibility: number;
    minPresence: number;
    minVectorLengthRatio: number;
    primaryMetric: string;
    cases: Array<{ label: string; frameWidth: number; frameHeight: number; joints: PoseLandmarkTuple[] | null; expectedInteriorAngle: number | null; expectedPrimaryAngle: number | null; expectedReason: string }>;
  }>;
};
const OUTPUT = JSON.parse(readFileSync(path.join(CONTRACTS, "fixtures/valid/exercise-motion-analysis-output.json"), "utf8")).payload as ExerciseMotionAnalysisOutput;

const CONVENTION: Record<string, string> = {
  ELBOW_FLEXION_PROXY_DEG: "FLEXION_PROXY_180_MINUS_INTERIOR",
  KNEE_FLEXION_PROXY_DEG: "FLEXION_PROXY_180_MINUS_INTERIOR",
  SHOULDER_ELEVATION_PROXY_DEG: "INTERIOR_ANGLE",
};

describe("실시간 각도 미리보기 — TS/Python parity", () => {
  it("Python compute_joint_angles와 같은 각도·같은 무효 사유(6개 운동·측면 × 15개 사례)", () => {
    let n = 0;
    for (const g of PARITY.groups) {
      for (const c of g.cases) {
        let normalized: PoseLandmarkTuple[] | null = null;
        if (c.joints) {
          normalized = Array.from({ length: 33 }, () => [...PARITY.fillerLandmark] as PoseLandmarkTuple);
          g.requiredLandmarks.forEach((idx, k) => (normalized![idx] = c.joints![k]!));
        }
        const r = measureJointAngle(normalized, c.frameWidth, c.frameHeight, g.requiredLandmarks, CONVENTION[g.primaryMetric]!, g);
        expect(r.reason, `${g.exerciseType}/${g.side}/${c.label}`).toBe(c.expectedReason);
        if (c.expectedInteriorAngle === null) {
          expect(r.interiorAngle).toBeNull();
        } else {
          expect(Math.abs(r.interiorAngle! - c.expectedInteriorAngle)).toBeLessThanOrEqual(PARITY.tolerance);
          expect(Math.abs(r.primaryAngle! - c.expectedPrimaryAngle!)).toBeLessThanOrEqual(PARITY.tolerance);
        }
        n++;
      }
    }
    expect(n).toBe(6 * 15);
  });

  it("내부각 정의: 직각 90°, 일직선 180°, 접힘 0°, 짧은 벡터·비유한 좌표는 null", () => {
    expect(interiorAngleDeg([1, 0], [0, 0], [0, 1])).toBeCloseTo(90, 12);
    expect(interiorAngleDeg([-1, 0], [0, 0], [1, 0])).toBeCloseTo(180, 12);
    expect(interiorAngleDeg([1, 0], [0, 0], [2, 0])).toBeCloseTo(0, 12);
    expect(interiorAngleDeg([1, 0], [0, 0], [0, 0.001], 0.01)).toBeNull();
    expect(interiorAngleDeg([Number.NaN, 0], [0, 0], [0, 1])).toBeNull();
  });

  it("종횡비 보정: 같은 normalized 좌표라도 W·H가 다르면 각도가 다르다(정사각 픽셀 기준)", () => {
    const lm = Array.from({ length: 33 }, () => [0.5, 0.5, 0, 0.9, 0.9] as PoseLandmarkTuple);
    lm[11] = [0.4, 0.4, 0, 0.9, 0.9];
    lm[13] = [0.5, 0.5, 0, 0.9, 0.9];
    lm[15] = [0.6, 0.4, 0, 0.9, 0.9];
    const square = measureJointAngle(lm, 1000, 1000, [11, 13, 15], "INTERIOR_ANGLE");
    const wide = measureJointAngle(lm, 1600, 900, [11, 13, 15], "INTERIOR_ANGLE");
    expect(square.interiorAngle).toBeCloseTo(90, 9);
    expect(wide.interiorAngle).not.toBeCloseTo(90, 3);
  });
});

describe("운동 선택", () => {
  const catalog: ExerciseAnalysisCatalogItem[] = [
    {
      exerciseTemplateId: "t-elbow",
      exerciseName: "팔꿈치 굽히기",
      exerciseVersion: 1,
      exerciseType: "ELBOW_FLEXION_EXTENSION",
      definitionId: "d1",
      definitionVersion: "1.0.0",
      thresholdSource: "DEMO_ENGINEERING_CONFIG",
      supportedSides: ["LEFT", "RIGHT"],
      supportedCaptureViews: { LEFT: ["LEFT_SIDE"], RIGHT: ["RIGHT_SIDE"] },
      primaryMetric: "ELBOW_FLEXION_PROXY_DEG",
      angleConvention: "FLEXION_PROXY_180_MINUS_INTERIOR",
      requiredLandmarks: { LEFT: [11, 13, 15], RIGHT: [12, 14, 16] },
    },
  ];
  it("측면을 고르면 정의가 허용한 유일한 촬영 방향·강조 관절이 정해진다", () => {
    const r = resolveSelection(catalog, { exerciseTemplateId: "t-elbow", analyzedBodySide: "RIGHT" });
    expect(r?.selection).toEqual({ exerciseTemplateId: "t-elbow", analyzedBodySide: "RIGHT", captureView: "RIGHT_SIDE" });
    expect(r?.landmarks).toEqual([12, 14, 16]);
  });
  it("정의가 지원하지 않는 촬영 방향·측면 미선택·목록에 없는 운동은 기록 불가(null)", () => {
    expect(resolveSelection(catalog, { exerciseTemplateId: "t-elbow", analyzedBodySide: "LEFT", captureView: "FRONT" })?.selection.captureView).toBe("LEFT_SIDE");
    expect(resolveSelection(catalog, { exerciseTemplateId: "t-elbow" })).toBeNull();
    expect(resolveSelection(catalog, { exerciseTemplateId: "other", analyzedBodySide: "LEFT" })).toBeNull();
  });
});

describe("결과 표시", () => {
  it("반복 횟수: 판정 불가면 0이 아니라 「판정 불가」", () => {
    expect(countText({ countStatus: "DETERMINED", repetitionCount: 0 })).toBe("0회");
    expect(countText({ countStatus: "NOT_DETERMINABLE", repetitionCount: null })).toBe("판정 불가");
  });

  it("시계열 → 차트 행: 측정 불가 프레임은 null로 남기고(보간 안 함) 점 수를 제한한다", () => {
    const ts = OUTPUT.timeSeries;
    const rows = toAngleRows(ts);
    expect(rows.length).toBe(ts.timestampMs.length);
    ts.rawAngle.forEach((v, i) => expect(rows[i]!.raw === null).toBe(v === null));
    const many = { ...ts, timestampMs: Array.from({ length: 5000 }, (_, i) => i * 10), rawAngle: Array(5000).fill(1), smoothedAngle: Array(5000).fill(1), angularVelocity: Array(5000).fill(0) };
    expect(toAngleRows(many, 1500).length).toBeLessThanOrEqual(1500);
  });

  it("DTW 표본 행: 길이가 다르면 짧은 쪽은 null", () => {
    const rows = toDtwRows([1, 2, 3], [1, 2], 50);
    expect(rows).toHaveLength(3);
    expect(rows[2]).toEqual({ t: 0.1, reference: 3, observed: null });
  });

  it("반복 목록: 계약 Fixture(합성 좌표 엔진 실행 결과)의 반복 상태·번호를 그대로 표시", () => {
    const detail = { analysis: OUTPUT } as unknown as ExerciseResultDetail;
    render(<RepetitionTable detail={detail} />);
    const rows = screen.getAllByTestId("exercise-rep-row");
    expect(rows).toHaveLength(OUTPUT.repetitions.length);
    expect(rows[0]).toHaveAttribute("data-status", OUTPUT.repetitions[0]!.status);
    expect(rows[0]).toHaveTextContent(`#${OUTPUT.repetitions[0]!.countedNumber}`);
    expect(rows[0]).toHaveTextContent(fmtDeg(OUTPUT.repetitions[0]!.observedAngleRange));
  });

  it("표시 문구에 진단·점수 표현이 없고, 모르는 코드는 숨기지 않는다", () => {
    for (const l of OUTPUT.limitations) expect(flagText(l)).not.toMatch(/정상|비정상|점수|진단합니다|처방/);
    expect(flagText("NOT_A_DIAGNOSIS")).toBe("진단이 아님");
    expect(flagText("SOME_NEW_FLAG")).toBe("SOME_NEW_FLAG");
  });
});
