import type { GaitAnalysisDetail } from "@/types/domain";
import { dayOffset, demoId, origin, round, seeded } from "./constants";
import { DEMO_PATIENT, demoPatients } from "./patients";

/** 좌·우 무릎 각도(굴곡 각) 시계열 — 가상의 주기 파형. 실제 보행 영상 분석 결과가 아니다. */
function kneeSeries(seed: number, cycleL: number, cycleR: number, durationMs: number, peakL: number, peakR: number) {
  const rand = seeded(seed);
  const out: GaitAnalysisDetail["kneeSeries"] = [];
  const shape = (p: number, peak: number) => {
    // 입각기 작은 굴곡(약 15°) + 유각기 큰 굴곡(peak°)
    const stance = 15 * Math.exp(-((p - 0.15) ** 2) / 0.006);
    const swing = peak * Math.exp(-((p - 0.72) ** 2) / 0.012);
    return 4 + stance + swing;
  };
  for (let t = 0; t <= durationMs; t += 1000 / 15) {
    const pl = (t % cycleL) / cycleL;
    const pr = ((t + cycleR / 2) % cycleR) / cycleR;
    const lost = t > 4200 && t < 4700;
    out.push({ tMs: Math.round(t), left: lost ? null : round(shape(pl, peakL) + (rand() - 0.5) * 2), right: round(shape(pr, peakR) + (rand() - 0.5) * 2) });
  }
  return out;
}

function stepEvents(cycleL: number, cycleR: number, durationMs: number) {
  const ev: GaitAnalysisDetail["stepEvents"] = [];
  for (let t = 0; t < durationMs; t += cycleL) ev.push({ tMs: Math.round(t + 120), side: "LEFT" });
  for (let t = cycleR / 2; t < durationMs; t += cycleR) ev.push({ tMs: Math.round(t + 120), side: "RIGHT" });
  return ev.sort((a, b) => a.tMs - b.tMs);
}

const patient = demoPatients[2]!; // 가상 환자 03 — 보행 연습 프로그램
const conditions = ["측면 촬영(카메라 높이 약 1m)", "실내 평지 약 5m", "30fps · 1280×720", "평소 신발 착용"];
const limitations = [
  "2D 영상 기반 추정치이며 거리·속도는 산출하지 않습니다.",
  "카메라와 가까운 쪽 다리의 인식 신뢰도가 더 높습니다.",
  "시연용 가상 결과입니다.",
];

function detail(n: number, patientId: string, days: number, cycleL: number, cycleR: number, peakL: number, peakR: number, steps: number, quality: number): GaitAnalysisDetail {
  const durationMs = 8000;
  const avg = (cycleL + cycleR) / 2;
  return {
    assessmentId: demoId(10, n),
    patientId,
    capturedAt: dayOffset(days, "14:05"),
    captureDirection: "SIDE",
    durationMs,
    frameRate: 30,
    validFrameRatio: quality,
    conditions,
    origin: origin("mocks/gait-results.ts"),
    kneeSeries: kneeSeries(100 + n, cycleL, cycleR, durationMs, peakL, peakR),
    stepEvents: stepEvents(cycleL, cycleR, durationMs),
    result: {
      assessmentId: demoId(10, n),
      assessedStepCount: steps,
      cadenceEstimate: round((60000 / avg) * 2, 1),
      averageCycleDurationMs: Math.round(avg),
      leftCycleDurationMs: cycleL,
      rightCycleDurationMs: cycleR,
      temporalAsymmetry: round(Math.abs(cycleL - cycleR) / avg, 3),
      observedKneeAngleRange: round(Math.max(peakL, peakR) + 4, 1),
      qualityScore: quality,
      algorithmVersion: "demo-gait-cycle-0.0 (시연용)",
      limitations,
    },
  };
}

/** 환자별로 최근 측정이 먼저 오도록 정렬되어 있다. 가상 환자 01(시연 환자)과 가상 환자 03(보행 연습 프로그램). */
export const demoGaitAnalyses: GaitAnalysisDetail[] = [
  detail(3, DEMO_PATIENT.id, -5, 1120, 1150, 58, 55, 13, 0.9),
  detail(4, DEMO_PATIENT.id, -33, 1150, 1210, 56, 51, 12, 0.86),
  detail(1, patient.id, -3, 1180, 1240, 52, 47, 12, 0.89),
  detail(2, patient.id, -24, 1260, 1360, 46, 40, 11, 0.85),
];
