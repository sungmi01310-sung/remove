import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ExerciseDefinitionConfig } from '../src/exercise-motion.js';
import {
  FeedbackDebouncer,
  LiveStreamingEngine,
  angularVelocity,
  causalEmaStep,
  liveConfigFromDefinition,
  liveInteriorAngleDeg,
  liveMeasureAngle,
  type LiveEngineFrame,
  type LiveEngineOutput,
} from '../src/live-engine.js';
import type { PoseLandmarkTuple } from '../src/pose.js';

const root = path.resolve(import.meta.dirname, '..', 'contracts');
const read = <T>(rel: string): T => JSON.parse(readFileSync(path.join(root, rel), 'utf8')) as T;
const defs = read<{ definitions: { exerciseType: string; config: ExerciseDefinitionConfig }[] }>('exercise-demo-definitions.json').definitions;
const def = (t: string) => defs.find((d) => d.exerciseType === t)!.config;

const elbowCfg = liveConfigFromDefinition(def('ELBOW_FLEXION_EXTENSION'), 'LEFT');
const kneeCfg = liveConfigFromDefinition(def('KNEE_FLEXION_EXTENSION'), 'LEFT');

/** 팔꿈치 굴곡 Proxy 각도(primary = 180 − interior)를 가진 33개 Landmark — 픽셀 공간에서 만든 뒤 정규화(가로세로 비율 반영) */
function elbowPose(primary: number, w = 1280, h = 720, mirror = false): PoseLandmarkTuple[] {
  const interior = ((180 - primary) * Math.PI) / 180;
  const lm: PoseLandmarkTuple[] = Array.from({ length: 33 }, () => [0.5, 0.5, -0.1, 0.95, 0.95]);
  const ex = w * 0.5;
  const ey = h * 0.5;
  const r = Math.min(w, h) * 0.25;
  const sx = ex;
  const sy = ey - r; // 어깨: 팔꿈치 위
  const dir = mirror ? -1 : 1;
  const wx = ex + dir * r * Math.sin(interior);
  const wy = ey - r * Math.cos(interior);
  lm[11] = [sx / w, sy / h, -0.1, 0.95, 0.95];
  lm[13] = [ex / w, ey / h, -0.1, 0.95, 0.95];
  lm[15] = [wx / w, wy / h, -0.1, 0.95, 0.95];
  return lm;
}

const frame = (seq: number, t: number, primary: number | null, w = 1280, h = 720): LiveEngineFrame => ({
  frameSequence: seq,
  captureTimestampMs: t,
  frameWidth: w,
  frameHeight: h,
  landmarks: primary === null ? null : elbowPose(primary, w, h),
});

/** 각도 궤적(시간 함수)을 dt 간격으로 엔진에 넣고 출력 누적 */
function run(engine: LiveStreamingEngine, angleAt: (t: number) => number | null, durationMs: number, dtMs = 33, t0 = 0, seq0 = 0) {
  const acc: LiveEngineOutput = { frames: [], repetitions: [], transitions: [], feedback: [] };
  let seq = seq0;
  for (let t = t0; t <= t0 + durationMs; t += dtMs) engine.process(frame(seq++, t, angleAt(t - t0)), acc);
  return acc;
}

/** 휴지 1 s → 10~120° 왕복(period ms) n회 → 휴지 */
function reps(n: number, period = 2000, rest = 1000, lo = 10, hi = 120) {
  return (t: number) => {
    if (t < rest) return lo;
    const k = (t - rest) / period;
    if (k >= n) return lo;
    const ph = k - Math.floor(k);
    return lo + ((hi - lo) * (1 - Math.cos(2 * Math.PI * ph))) / 2;
  };
}

describe('실시간 관절 각도(STEP 10 정의)', () => {
  it('90°·0°·180° 내각', () => {
    expect(liveInteriorAngleDeg([1, 0], [0, 0], [0, 1])).toBeCloseTo(90, 9);
    expect(liveInteriorAngleDeg([1, 0], [0, 0], [2, 0])).toBeCloseTo(0, 9);
    expect(liveInteriorAngleDeg([1, 0], [0, 0], [-1, 0])).toBeCloseTo(180, 9);
    expect(liveInteriorAngleDeg([0, 0], [0, 0], [1, 0])).toBeNull();
    expect(liveInteriorAngleDeg([Number.NaN, 0], [0, 0], [1, 0])).toBeNull();
  });

  it.each([
    [1280, 720],
    [720, 1280],
    [640, 640],
  ])('가로세로 비율 %ix%i에서도 픽셀 공간 각도가 같다', (w, h) => {
    const r = liveMeasureAngle(elbowPose(60, w, h), w, h, [11, 13, 15], 'FLEXION_PROXY_180_MINUS_INTERIOR', elbowCfg);
    expect(r.reason).toBe('OK');
    expect(r.primaryAngle).toBeCloseTo(60, 6);
  });

  it('좌우 반전(mirror)해도 같은 각도', () => {
    const a = liveMeasureAngle(elbowPose(75), 1280, 720, [11, 13, 15], 'FLEXION_PROXY_180_MINUS_INTERIOR', elbowCfg);
    const b = liveMeasureAngle(elbowPose(75, 1280, 720, true), 1280, 720, [11, 13, 15], 'FLEXION_PROXY_180_MINUS_INTERIOR', elbowCfg);
    expect(a.primaryAngle).toBeCloseTo(b.primaryAngle!, 9);
  });

  it('STEP 10 Python parity Fixture와 같은 값·사유', () => {
    const fx = read<{
      tolerance: number;
      fillerLandmark: PoseLandmarkTuple;
      groups: { exerciseType: string; side: 'LEFT' | 'RIGHT'; requiredLandmarks: number[]; minVisibility: number; minPresence: number; minVectorLengthRatio: number; cases: { frameWidth: number; frameHeight: number; joints: PoseLandmarkTuple[] | null; expectedPrimaryAngle: number | null; expectedReason: string }[] }[];
    }>('fixtures/exercise-angle-parity.json');
    let n = 0;
    for (const g of fx.groups) {
      const conv = def(g.exerciseType).angleConvention;
      const idx = g.requiredLandmarks as [number, number, number];
      for (const c of g.cases) {
        let lms: PoseLandmarkTuple[] | null = null;
        if (c.joints) {
          lms = Array.from({ length: 33 }, () => [...fx.fillerLandmark] as PoseLandmarkTuple);
          idx.forEach((li, k) => (lms![li] = c.joints![k]!));
        }
        const r = liveMeasureAngle(lms, c.frameWidth, c.frameHeight, idx, conv, g);
        expect(r.reason).toBe(c.expectedReason);
        if (c.expectedPrimaryAngle === null) expect(r.primaryAngle).toBeNull();
        else expect(Math.abs(r.primaryAngle! - c.expectedPrimaryAngle)).toBeLessThanOrEqual(fx.tolerance);
        n += 1;
      }
    }
    expect(n).toBe(90);
  });
});

describe('Causal EMA·각속도', () => {
  it('α = 1 − exp(−Δt/τ), 첫 값은 그대로', () => {
    expect(causalEmaStep(null, 50, 33, 120)).toBe(50);
    const a = 1 - Math.exp(-33 / 120);
    expect(causalEmaStep(0, 100, 33, 120)).toBeCloseTo(100 * a, 12);
    // 가변 간격: Δt가 클수록 새 값 비중이 커진다
    expect(causalEmaStep(0, 100, 200, 120)).toBeGreaterThan(causalEmaStep(0, 100, 33, 120));
    expect(causalEmaStep(10, 100, 0, 120)).toBe(100);
  });

  it('각속도 deg/s, 가변 Timestamp', () => {
    expect(angularVelocity(10, 20, 100)).toBeCloseTo(100, 12);
    expect(angularVelocity(10, 20, 50)).toBeCloseTo(200, 12);
    expect(angularVelocity(null, 20, 50)).toBeNull();
    expect(angularVelocity(10, 20, 0)).toBeNull();
  });

  it('엔진은 미래 프레임을 보지 않는다 — 같은 접두 입력은 같은 출력', () => {
    const f = reps(2);
    const a = run(new LiveStreamingEngine(elbowCfg), f, 3000);
    const b = run(new LiveStreamingEngine(elbowCfg), f, 6000);
    expect(b.frames.slice(0, a.frames.length)).toEqual(a.frames);
  });
});

describe('스트리밍 상태 머신', () => {
  it('합성 5회 왕복 → 잠정 반복 5', () => {
    const e = new LiveStreamingEngine(elbowCfg);
    const out = run(e, reps(5), 1000 + 5 * 2000 + 1500);
    expect(e.provisionalRepetitionCount).toBe(5);
    expect(out.repetitions.filter((r) => r.status === 'COMPLETED').map((r) => r.countedNumber)).toEqual([1, 2, 3, 4, 5]);
    expect(out.feedback.filter((f) => f.feedbackType === 'REPETITION_OBSERVED')).toHaveLength(5);
    expect(e.motionState).toBe('READY');
  });

  it('가변 프레임 간격(10~30 fps 혼합)에서도 5회', () => {
    const e = new LiveStreamingEngine(elbowCfg);
    const f = reps(5);
    const acc: LiveEngineOutput = { frames: [], repetitions: [], transitions: [], feedback: [] };
    let t = 0;
    let i = 0;
    while (t <= 12500) {
      e.process(frame(i, t, f(t)), acc);
      t += [33, 50, 100, 41][i % 4]!;
      i += 1;
    }
    expect(e.provisionalRepetitionCount).toBe(5);
  });

  it('DECREASING(무릎)도 정의 변환으로 5회', () => {
    const e = new LiveStreamingEngine(kneeCfg);
    // 무릎 Landmark에 팔꿈치 자세 좌표를 그대로 옮겨 사용
    const kneeFrame = (seq: number, t: number, primary: number): LiveEngineFrame => {
      const p = elbowPose(primary);
      const lm = Array.from({ length: 33 }, () => [0.5, 0.5, -0.1, 0.95, 0.95] as PoseLandmarkTuple);
      lm[23] = p[11]!;
      lm[25] = p[13]!;
      lm[27] = p[15]!;
      return { frameSequence: seq, captureTimestampMs: t, frameWidth: 1280, frameHeight: 720, landmarks: lm };
    };
    // 무릎 굴곡 Proxy: 휴지는 높은 각(90°) → 낮은 각(10°)으로 내려갔다 복귀
    const f = reps(5, 2000, 1000, 10, 90);
    const g = (t: number) => 100 - f(t)!;
    for (let t = 0, i = 0; t <= 12500; t += 33, i += 1) e.process(kneeFrame(i, t, g(t)));
    expect(e.provisionalRepetitionCount).toBe(5);
  });

  it('정지 자세는 0회', () => {
    const e = new LiveStreamingEngine(elbowCfg);
    run(e, () => 15, 10000);
    expect(e.provisionalRepetitionCount).toBe(0);
    expect(e.motionState).toBe('READY');
  });

  it('경계 부근 잡음(±3° 진동, 시작 구간 경계 근처)은 반복으로 세지 않는다', () => {
    const e = new LiveStreamingEngine(elbowCfg);
    run(e, (t) => 35 + 3 * Math.sin(t / 50), 10000);
    expect(e.provisionalRepetitionCount).toBe(0);
  });

  // 진폭은 마지막 휴지 위치(시작 구간 출구 직전)부터 계산 — Python 상태 머신과 같다
  it('목표 구간(90°)에 도달하지 않은 큰 움직임(최대 85°)은 PARTIAL(세지 않음)', () => {
    const e = new LiveStreamingEngine(elbowCfg);
    const out = run(e, reps(2, 2000, 1000, 10, 85), 6000);
    expect(e.provisionalRepetitionCount).toBe(0);
    expect(out.repetitions.map((r) => r.status)).toEqual(['PARTIAL', 'PARTIAL']);
  });

  it('반복 도중 긴 프레임 공백 → INTERRUPTED, 재시작 후 다시 세기', () => {
    const e = new LiveStreamingEngine(elbowCfg);
    const f = reps(5);
    const acc: LiveEngineOutput = { frames: [], repetitions: [], transitions: [], feedback: [] };
    let i = 0;
    for (let t = 0; t <= 12500; t += 33) {
      if (t > 3500 && t < 4500) continue; // 1 s 공백(maxFrameGapMs 500 초과) — 두 번째 반복 중간
      e.process(frame(i++, t, f(t)), acc);
    }
    expect(acc.repetitions.some((r) => r.status === 'INTERRUPTED')).toBe(true);
    expect(acc.transitions.some((x) => x.reason === 'FRAME_GAP')).toBe(true);
    expect(e.currentSegmentId).toBe(1);
    // 공백 구간 반복은 세지 않는다(중복·추정 없음): 1회차 + 공백 후 완전한 3회
    expect(e.provisionalRepetitionCount).toBe(4);
  });

  it('같은·역전 Timestamp 프레임은 무시(중복 계산 없음)', () => {
    const e = new LiveStreamingEngine(elbowCfg);
    const f = reps(3);
    for (let t = 0, i = 0; t <= 8000; t += 33, i += 1) {
      e.process(frame(i, t, f(t)));
      e.process(frame(i, t, f(t))); // 중복
      if (t > 100) e.process(frame(i, t - 66, f(t - 66))); // 역전
    }
    expect(e.provisionalRepetitionCount).toBe(3);
  });

  it('미검출·Landmark 누락 프레임은 각도 없음 + 사유, 관측 범위에 영향 없음', () => {
    const e = new LiveStreamingEngine(elbowCfg);
    e.process(frame(0, 0, 20));
    const out = e.process(frame(1, 33, null));
    expect(out.frames[0]!.reason).toBe('NO_POSE');
    expect(out.frames[0]!.rawAngle).toBeNull();
    const bad = elbowPose(20);
    bad[13] = [Number.NaN, 0.5, -0.1, 0.9, 0.9];
    const o2 = e.process({ frameSequence: 2, captureTimestampMs: 66, frameWidth: 1280, frameHeight: 720, landmarks: bad });
    expect(o2.frames[0]!.reason).toBe('INVALID_COORDINATE');
    expect(e.observedRange.minAngle).toBeCloseTo(20, 6);
  });

  it('단일 Spike(1프레임 큰 점프)는 관측에서 제외', () => {
    const e = new LiveStreamingEngine(elbowCfg);
    run(e, () => 15, 500);
    const out = e.process(frame(100, 533, 170));
    expect(out.frames[0]!.reason).toBe('SPIKE_REJECTED');
    expect(e.observedRange.maxAngle).toBeLessThan(20);
  });

  it('세대 변경(resetSegment)은 진행 중 반복을 INTERRUPTED로 끝내고 이어 세지 않는다', () => {
    const e = new LiveStreamingEngine(elbowCfg);
    run(e, reps(1, 2000), 2000); // 반복 중간(상승)까지
    const out = e.resetSegment(2001, 'WRITER_CHANGED');
    expect(out.repetitions.map((r) => r.status)).toEqual(['INTERRUPTED']);
    expect(e.motionState).toBe('INTERRUPTED');
    // 같은 반복의 나머지(하강)만 들어와도 세지 않는다
    run(e, (t) => 120 - (110 * t) / 1000, 1000, 33, 2033, 1000);
    expect(e.provisionalRepetitionCount).toBe(0);
  });

  it('일시정지 중 프레임 무시, 재개 후 시작 구간부터 다시', () => {
    const e = new LiveStreamingEngine(elbowCfg);
    run(e, () => 15, 1000);
    const p = e.setPaused(true, 1033);
    expect(p.feedback.map((f) => f.feedbackType)).toEqual(['MEASUREMENT_PAUSED']);
    expect(e.process(frame(999, 1100, 15)).frames).toHaveLength(0);
    e.setPaused(false, 1200);
    const out = run(e, reps(1), 3500, 33, 1233, 2000);
    expect(out.repetitions.filter((r) => r.status === 'COMPLETED')).toHaveLength(1);
  });
});

describe('피드백 Debounce·Cooldown', () => {
  it('지속 시간 이전엔 표시하지 않고, Cooldown 동안 반복 표시하지 않는다', () => {
    const d = new FeedbackDebouncer({ feedbackPersistMs: 1000, feedbackCooldownMs: 5000, feedbackTtlMs: 4000 }, 'x');
    const ev = [] as string[];
    for (let t = 0; t <= 8000; t += 100) ev.push(...d.observe('TRACKING_LOST', true, t).map((e) => `${e.feedbackType}@${e.occurredAt}`));
    expect(ev).toEqual(['TRACKING_LOST@1000', 'TRACKING_LOST@6000']);
    expect(d.observe('TRACKING_LOST', false, 8100).map((e) => e.feedbackType)).toEqual(['MEASUREMENT_RESUMED']);
  });

  it('짧게 깜빡이는 조건(0.5 s)은 표시하지 않는다', () => {
    const d = new FeedbackDebouncer({ feedbackPersistMs: 1000, feedbackCooldownMs: 5000, feedbackTtlMs: 4000 }, 'x');
    const ev = [];
    for (let t = 0; t <= 10000; t += 100) ev.push(...d.observe('OUT_OF_FRAME', Math.floor(t / 500) % 2 === 0, t));
    expect(ev).toHaveLength(0);
  });

  it('엔진: 사람이 사라지면 지속 후 TRACKING_LOST 1회, 복귀 시 MEASUREMENT_RESUMED', () => {
    const e = new LiveStreamingEngine(elbowCfg);
    const out = run(e, (t) => (t >= 1000 && t < 3000 ? null : 15), 4000);
    const types = out.feedback.map((f) => f.feedbackType);
    expect(types.filter((x) => x === 'TRACKING_LOST')).toHaveLength(1);
    expect(types).toContain('MEASUREMENT_RESUMED');
    expect(out.feedback.every((f) => f.messageCode.startsWith('LIVE_FB_'))).toBe(true);
  });
});
