import type { MotionSessionStatus } from "@remove/shared-types";
import type { AngleSample, MotionSessionDetail } from "@/types/domain";
import { dayOffset, demoId, origin, round, seeded } from "./constants";
import { DEMO_PATIENT } from "./patients";
import { DEMO_ACTIVE_PLAN, demoExerciseTemplates } from "./rehab-plans";

/**
 * 반복 운동 각도 시계열(가상). 코사인 파형 + 결정적 노이즈로 만든다.
 * 실제 사람의 움직임을 인식한 결과가 아니다.
 */
export function syntheticAngleSeries(opts: { seed: number; reps: number; start: number; target: number; repMs: number; restMs?: number; fps?: number; dropout?: [number, number] }): AngleSample[] {
  const rand = seeded(opts.seed);
  const fps = opts.fps ?? 10;
  const rest = opts.restMs ?? 600;
  const total = opts.reps * (opts.repMs + rest) + rest;
  const out: AngleSample[] = [];
  for (let t = 0; t <= total; t += 1000 / fps) {
    const cycle = opts.repMs + rest;
    const local = (t - rest) % cycle;
    const inRep = t >= rest && local < opts.repMs;
    const depth = 0.85 + rand() * 0.15;
    const phase = inRep ? (1 - Math.cos((2 * Math.PI * local) / opts.repMs)) / 2 : 0;
    const angle = opts.start + (opts.target - opts.start) * phase * depth + (rand() - 0.5) * 3;
    const lost = opts.dropout && t >= opts.dropout[0] && t <= opts.dropout[1];
    out.push({ tMs: Math.round(t), angle: lost ? null : round(angle), confidence: lost ? 0.2 : round(0.82 + rand() * 0.15, 2) });
  }
  return out;
}

const arm = demoExerciseTemplates[0]!;
const shoulder = demoExerciseTemplates[2]!;
const planItemArm = DEMO_ACTIVE_PLAN.items[0]!;
const planItemShoulder = DEMO_ACTIVE_PLAN.items[1]!;

type Spec = { n: number; days: number; time: string; tpl: typeof arm; planItemId: string; status: MotionSessionStatus; reps: number | null; target: number; seed: number; quality: number; failureReason?: string };

const specs: Spec[] = [
  { n: 1, days: 0, time: "08:10", tpl: arm, planItemId: planItemArm.id, status: "COMPLETED", reps: 10, target: 10, seed: 11, quality: 0.94 },
  { n: 2, days: -1, time: "19:42", tpl: arm, planItemId: planItemArm.id, status: "COMPLETED", reps: 10, target: 10, seed: 12, quality: 0.91 },
  { n: 3, days: -1, time: "19:51", tpl: shoulder, planItemId: planItemShoulder.id, status: "COMPLETED", reps: 7, target: 8, seed: 13, quality: 0.88 },
  { n: 4, days: -2, time: "20:05", tpl: arm, planItemId: planItemArm.id, status: "FAILED", reps: null, target: 10, seed: 14, quality: 0.41, failureReason: "유효 프레임 비율이 기준(60%)보다 낮아 횟수를 확정하지 않았습니다. (조명 부족 추정)" },
  { n: 5, days: -3, time: "19:30", tpl: arm, planItemId: planItemArm.id, status: "COMPLETED", reps: 9, target: 10, seed: 15, quality: 0.86 },
  { n: 6, days: -4, time: "21:02", tpl: shoulder, planItemId: planItemShoulder.id, status: "CANCELLED", reps: null, target: 8, seed: 16, quality: 0 },
  { n: 7, days: -6, time: "18:55", tpl: arm, planItemId: planItemArm.id, status: "COMPLETED", reps: 8, target: 10, seed: 17, quality: 0.83 },
];

export const demoMotionSessions: MotionSessionDetail[] = specs.map((s) => {
  const cfg = s.tpl.analysisConfig;
  const completed = s.status === "COMPLETED";
  const repCount = s.reps ?? (s.status === "FAILED" ? 6 : 2);
  const series = s.status === "CANCELLED"
    ? syntheticAngleSeries({ seed: s.seed, reps: 2, start: cfg.startAngle ?? 160, target: cfg.targetAngle ?? 60, repMs: 2200 })
    : syntheticAngleSeries({ seed: s.seed, reps: repCount, start: cfg.startAngle ?? 160, target: cfg.targetAngle ?? 60, repMs: 2400, dropout: s.status === "FAILED" ? [3000, 9000] : undefined });
  const durationMs = series.at(-1)!.tMs;
  const valid = series.filter((x) => x.angle != null).length;
  const angles = series.flatMap((x) => (x.angle == null ? [] : [x.angle]));
  const minA = Math.min(...angles);
  const maxA = Math.max(...angles);
  const startedAt = dayOffset(s.days, s.time);
  return {
    id: demoId(8, s.n),
    patientId: DEMO_PATIENT.id,
    rehabPlanItemId: s.planItemId,
    exerciseTemplateId: s.tpl.id,
    status: s.status,
    startedAt,
    endedAt: new Date(new Date(startedAt).getTime() + durationMs).toISOString(),
    durationMs,
    detectedRepetitions: completed ? s.reps : null,
    targetRepetitionsSnapshot: s.target,
    validFrameCount: valid,
    totalFrameCount: series.length,
    algorithmVersion: "demo-rep-counter-0.0 (시연용)",
    analysisConfigSnapshot: cfg,
    repetitions: completed
      ? Array.from({ length: s.reps ?? 0 }, (_, i) => ({
          repetitionIndex: i + 1,
          startOffsetMs: 600 + i * 3000,
          endOffsetMs: 600 + i * 3000 + 2400,
          observedMinAngle: round(minA + (i % 3) * 1.4),
          observedMaxAngle: round(maxA - (i % 2) * 1.1),
          similarityScore: null,
          confidence: round(0.85 + (i % 4) * 0.03, 2),
          qualityStatus: i === 3 && s.n === 5 ? ("PARTIAL" as const) : ("VALID" as const),
        }))
      : [],
    metrics: completed
      ? [
          { metricCode: "REPETITION_COUNT", value: s.reps, unit: "count" as const, status: "VALID" as const, confidence: null },
          { metricCode: "OBSERVED_ANGLE_RANGE", value: round(maxA - minA), unit: "deg" as const, status: "VALID" as const, confidence: 0.9 },
          { metricCode: "VALID_FRAME_RATIO", value: round(valid / series.length, 2), unit: "ratio" as const, status: "VALID" as const, confidence: null },
        ]
      : [{ metricCode: "VALID_FRAME_RATIO", value: round(valid / series.length, 2), unit: "ratio" as const, status: s.status === "FAILED" ? ("LOW_CONFIDENCE" as const) : ("UNAVAILABLE" as const), confidence: null }],
    origin: origin("mocks/motion-sessions.ts"),
    exerciseName: s.tpl.name,
    exerciseCode: s.tpl.exerciseCode,
    trackedJointLabel: s.tpl.jointLabel,
    angleSeries: series,
    failureReason: s.failureReason,
  };
});
