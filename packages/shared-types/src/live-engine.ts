/**
 * STEP 13 실시간 스트리밍 분석 엔진(TypeScript, 서버 Gateway와 브라우저 Local Preview 공용).
 *
 * 이 엔진은 '잠정(PROVISIONAL)' 결과만 만든다. 확정 결과는 기록 종료 후 STEP 10 Python 엔진(비인과 필터·전체 시계열)이 계산한다.
 *
 * - 관절 각도: STEP 10과 같은 정의(atan2(|u×v|, u·v), 종횡비 보정 Cartesian 픽셀 x = x·W, y = −y·H).
 *   무효 사유 우선순위: 미검출 > 누락 > 비유한 > 저가시성 > 화면 밖 > 짧은 벡터. (exercise-angle-parity.json으로 Python과 비교)
 * - 평활: 인과(Causal) EMA — 미래 프레임을 쓰지 않는다. α = 1 − exp(−Δt/τ), Δt는 실제 촬영 Timestamp 간격.
 *   Δt > maxFrameGapMs면 EMA·각속도·상태 머신 구간을 초기화한다(공백 뒤 이전 상태를 이어 쓰지 않음).
 * - 각속도: (현재 − 이전)/Δt(초) [DEGREE_PER_SECOND]. 같은·역전 Timestamp, 무효 각도, 긴 공백, 구간 변경이면 계산하지 않는다.
 *   Raw 각속도가 maxAngularVelocityDegPerSec를 넘는 단일 Spike 프레임은 관측으로 쓰지 않는다(SPIKE_REJECTED).
 * - 반복 상태 머신: STEP 10 Python state_machine.py와 같은 규칙(Hysteresis + 실제 시간 Dwell, s = 방향 부호·각도)을
 *   프레임 단위로 증분 처리한다. 운동 중간부터 시작하면 시작 구간 Dwell이 확인될 때까지 세지 않는다.
 * - 피드백: 규칙 기반(LLM 없음). 조건이 persistMs 이상 이어질 때만 표시하고, 같은 유형은 cooldownMs 동안 다시 내지 않는다.
 *   의료 판단·정상 여부·처방 문구는 없다.
 */
import type { ExerciseDefinitionConfig, ExerciseType } from './exercise-motion.js';
import { EXERCISE_METRICS } from './exercise-motion.js';
import type { PoseLandmarkTuple } from './pose.js';

export const LIVE_ENGINE_VERSION = '1.0.0';

export type LiveAngleReason = 'OK' | 'NO_POSE' | 'MISSING_LANDMARKS' | 'INVALID_COORDINATE' | 'LOW_VISIBILITY' | 'OUT_OF_FRAME' | 'SHORT_VECTOR' | 'SPIKE_REJECTED';
export type LiveMotionState = 'UNINITIALIZED' | 'READY' | 'MOVING_UP' | 'TOP_REACHED' | 'MOVING_DOWN' | 'COMPLETED' | 'INTERRUPTED';
export type LiveRepetitionStatus = 'COMPLETED' | 'REJECTED_BY_ANALYSIS_RULE' | 'PARTIAL' | 'INTERRUPTED';
export type LiveQualityStatus = 'GOOD' | 'LIMITED' | 'INSUFFICIENT';
export type LiveFeedbackType =
  | 'TRACKING_LOST'
  | 'LOW_VISIBILITY'
  | 'OUT_OF_FRAME'
  | 'INSUFFICIENT_OBSERVATION'
  | 'MEASUREMENT_PAUSED'
  | 'MEASUREMENT_RESUMED'
  | 'REPETITION_OBSERVED'
  | 'CONFIGURED_RANGE_REACHED'
  | 'NETWORK_UNSTABLE'
  | 'STREAM_DELAYED'
  | 'MEASURING';
export type LiveFeedbackSeverity = 'INFO' | 'NOTICE' | 'WARNING';

export interface LiveEngineConfig {
  exerciseType: ExerciseType;
  side: 'LEFT' | 'RIGHT';
  landmarks: readonly [number, number, number];
  convention: string;
  /** +1 INCREASING, −1 DECREASING (s = sign·각도) */
  sign: 1 | -1;
  startEnter: number;
  startExit: number;
  targetExit: number;
  targetEnter: number;
  /** 사용자에게 보여 줄 원래 각도 공간의 설정 범위(치료사 설정 또는 데모 기준) */
  configuredRange: { lower: number; upper: number };
  minDwellMs: number;
  minAmplitudeDeg: number;
  minRepDurationMs: number;
  maxRepDurationMs: number;
  maxFrameGapMs: number;
  minObservationCoverage: number;
  minVisibility: number;
  minPresence: number;
  minVectorLengthRatio: number;
  emaTauMs: number;
  maxAngularVelocityDegPerSec: number;
  qualityWindowMs: number;
  minQualityFps: number;
  feedbackPersistMs: number;
  feedbackCooldownMs: number;
  feedbackTtlMs: number;
  thresholdSource: string;
  definitionVersion: string;
}

/** 실시간 전용 기본값(기술 초기 설정 — 의료 기준 아님). 버전과 함께 결과에 기록한다 */
export const LIVE_ENGINE_DEFAULTS = {
  maxAngularVelocityDegPerSec: 1500,
  qualityWindowMs: 3000,
  minQualityFps: 8,
  feedbackPersistMs: 1000,
  feedbackCooldownMs: 5000,
  feedbackTtlMs: 4000,
} as const;

/** STEP 10 분석 정의(DB 불변 버전) → 실시간 엔진 설정. 임계값 변환은 Python registry.excursion_thresholds와 같다 */
export function liveConfigFromDefinition(def: ExerciseDefinitionConfig, side: 'LEFT' | 'RIGHT'): LiveEngineConfig {
  const lm = def.requiredLandmarks[side];
  if (!lm || lm.length !== 3) throw new Error('UNSUPPORTED_SIDE');
  const inc = def.motionDirection === 'INCREASING';
  const [se, sx, tx, te] = inc
    ? [def.lowerEnterThreshold, def.lowerExitThreshold, def.upperExitThreshold, def.upperEnterThreshold]
    : [-def.upperEnterThreshold, -def.upperExitThreshold, -def.lowerExitThreshold, -def.lowerEnterThreshold];
  return {
    exerciseType: def.exerciseType,
    side,
    landmarks: [lm[0]!, lm[1]!, lm[2]!],
    convention: def.angleConvention,
    sign: inc ? 1 : -1,
    startEnter: se,
    startExit: sx,
    targetExit: tx,
    targetEnter: te,
    configuredRange: { lower: def.lowerEnterThreshold, upper: def.upperEnterThreshold },
    minDwellMs: def.minDwellMs,
    minAmplitudeDeg: def.minAmplitudeDeg,
    minRepDurationMs: def.minRepDurationMs,
    maxRepDurationMs: def.maxRepDurationMs,
    maxFrameGapMs: def.maxFrameGapMs,
    minObservationCoverage: def.minObservationCoverage,
    minVisibility: def.minVisibility,
    minPresence: def.minPresence,
    minVectorLengthRatio: def.minVectorLengthRatio,
    emaTauMs: def.smoothing.emaTauMs,
    ...LIVE_ENGINE_DEFAULTS,
    thresholdSource: def.thresholdSource,
    definitionVersion: def.analysisDefinitionVersion,
  };
}

// ── 관절 각도(STEP 10 정의) ─────────────────────────────────────────────────

type Pt = readonly [number, number];

export function liveInteriorAngleDeg(a: Pt, b: Pt, c: Pt, minVectorLength = 1e-9): number | null {
  if (![a[0], a[1], b[0], b[1], c[0], c[1]].every(Number.isFinite)) return null;
  const ux = a[0] - b[0];
  const uy = a[1] - b[1];
  const vx = c[0] - b[0];
  const vy = c[1] - b[1];
  if (Math.hypot(ux, uy) < minVectorLength || Math.hypot(vx, vy) < minVectorLength) return null;
  return (Math.atan2(Math.abs(ux * vy - uy * vx), ux * vx + uy * vy) * 180) / Math.PI;
}

export interface LiveAngleResult {
  interiorAngle: number | null;
  primaryAngle: number | null;
  reason: LiveAngleReason;
}

export function liveMeasureAngle(
  landmarks: readonly (PoseLandmarkTuple | null | undefined)[] | null,
  frameWidth: number,
  frameHeight: number,
  idx: readonly [number, number, number],
  convention: string,
  th: { minVisibility: number; minPresence: number; minVectorLengthRatio: number },
): LiveAngleResult {
  const none = (reason: LiveAngleReason): LiveAngleResult => ({ interiorAngle: null, primaryAngle: null, reason });
  if (!landmarks || !(frameWidth > 0) || !(frameHeight > 0)) return none('NO_POSE');
  const pts = idx.map((i) => landmarks[i]);
  if (pts.some((p) => !p)) return none('MISSING_LANDMARKS');
  const t = pts as PoseLandmarkTuple[];
  if (t.some((p) => !Number.isFinite(p[0]) || !Number.isFinite(p[1]))) return none('INVALID_COORDINATE');
  if (t.some((p) => (p[3] !== null && Number.isFinite(p[3]) && p[3] < th.minVisibility) || (p[4] !== null && Number.isFinite(p[4]) && p[4] < th.minPresence))) return none('LOW_VISIBILITY');
  if (t.some((p) => p[0] < 0 || p[0] > 1 || p[1] < 0 || p[1] > 1)) return none('OUT_OF_FRAME');
  const [a, b, c] = t.map((p) => [p[0] * frameWidth, -p[1] * frameHeight] as const) as [Pt, Pt, Pt];
  const interior = liveInteriorAngleDeg(a, b, c, th.minVectorLengthRatio * Math.min(frameWidth, frameHeight));
  if (interior === null) return none('SHORT_VECTOR');
  return { interiorAngle: interior, primaryAngle: convention === 'FLEXION_PROXY_180_MINUS_INTERIOR' ? 180 - interior : interior, reason: 'OK' };
}

// ── Causal EMA·각속도 ──────────────────────────────────────────────────────

/** α = 1 − exp(−Δt/τ). 첫 값(또는 초기화 직후)은 그대로 사용한다 */
export function causalEmaStep(prev: number | null, value: number, dtMs: number, tauMs: number): number {
  if (prev === null || !(dtMs > 0)) return value;
  const alpha = 1 - Math.exp(-dtMs / tauMs);
  return alpha * value + (1 - alpha) * prev;
}

export function angularVelocity(prevAngle: number | null, angle: number, dtMs: number): number | null {
  if (prevAngle === null || !(dtMs > 0) || !Number.isFinite(angle) || !Number.isFinite(prevAngle)) return null;
  return (angle - prevAngle) / (dtMs / 1000);
}

// ── 엔진 ────────────────────────────────────────────────────────────────────

export interface LiveEngineFrame {
  frameSequence: number;
  captureTimestampMs: number;
  frameWidth: number;
  frameHeight: number;
  landmarks: readonly (PoseLandmarkTuple | null)[] | null;
}

export interface LiveRepetitionEvent {
  repetitionId: string;
  repetitionIndex: number;
  countedNumber: number | null;
  status: LiveRepetitionStatus;
  segmentId: number;
  startedAtMs: number;
  endedAtMs: number;
  durationMs: number;
  minAngle: number | null;
  maxAngle: number | null;
  amplitudeDeg: number | null;
  observationCoverage: number | null;
  reasons: string[];
}

export interface LiveFeedbackEvent {
  feedbackId: string;
  feedbackType: LiveFeedbackType;
  severity: LiveFeedbackSeverity;
  messageCode: string;
  occurredAt: number;
  expiresAt: number;
  source: 'STREAMING_ENGINE' | 'STREAM_TRANSPORT';
  supportingMetric: { name: string; value: number | null; unit: string } | null;
  qualityFlags: string[];
}

export interface LiveTransition {
  tMs: number;
  segmentId: number;
  fromState: LiveMotionState;
  toState: LiveMotionState;
  reason: string;
}

export interface LiveQuality {
  status: LiveQualityStatus;
  validRatio: number | null;
  observedFps: number | null;
  windowMs: number;
  dominantReason: LiveAngleReason | null;
  flags: string[];
}

export interface LiveFrameResult {
  frameSequence: number;
  captureTimestampMs: number;
  segmentId: number;
  rawAngle: number | null;
  smoothedAngle: number | null;
  rawVelocity: number | null;
  smoothedVelocity: number | null;
  reason: LiveAngleReason;
  state: LiveMotionState;
}

export interface LiveEngineOutput {
  frames: LiveFrameResult[];
  repetitions: LiveRepetitionEvent[];
  transitions: LiveTransition[];
  feedback: LiveFeedbackEvent[];
}

const ACTIVE: ReadonlySet<LiveMotionState> = new Set(['MOVING_UP', 'TOP_REACHED', 'MOVING_DOWN']);

const FEEDBACK_SPEC: Record<LiveFeedbackType, { severity: LiveFeedbackSeverity; message: string; priority: number }> = {
  TRACKING_LOST: { severity: 'WARNING', message: 'LIVE_FB_TRACKING_LOST', priority: 10 },
  OUT_OF_FRAME: { severity: 'WARNING', message: 'LIVE_FB_OUT_OF_FRAME', priority: 9 },
  LOW_VISIBILITY: { severity: 'WARNING', message: 'LIVE_FB_LOW_VISIBILITY', priority: 8 },
  INSUFFICIENT_OBSERVATION: { severity: 'NOTICE', message: 'LIVE_FB_INSUFFICIENT_OBSERVATION', priority: 7 },
  NETWORK_UNSTABLE: { severity: 'NOTICE', message: 'LIVE_FB_NETWORK_UNSTABLE', priority: 6 },
  STREAM_DELAYED: { severity: 'NOTICE', message: 'LIVE_FB_STREAM_DELAYED', priority: 5 },
  MEASUREMENT_PAUSED: { severity: 'INFO', message: 'LIVE_FB_MEASUREMENT_PAUSED', priority: 4 },
  MEASUREMENT_RESUMED: { severity: 'INFO', message: 'LIVE_FB_MEASUREMENT_RESUMED', priority: 3 },
  CONFIGURED_RANGE_REACHED: { severity: 'INFO', message: 'LIVE_FB_CONFIGURED_RANGE_REACHED', priority: 2 },
  REPETITION_OBSERVED: { severity: 'INFO', message: 'LIVE_FB_REPETITION_OBSERVED', priority: 2 },
  MEASURING: { severity: 'INFO', message: 'LIVE_FB_MEASURING', priority: 1 },
};
export const LIVE_FEEDBACK_PRIORITY = Object.fromEntries(Object.entries(FEEDBACK_SPEC).map(([k, v]) => [k, v.priority])) as Record<LiveFeedbackType, number>;

/** 지속 조건(상태형) 피드백 — persist·cooldown 적용 */
const CONDITION_TYPES = ['TRACKING_LOST', 'OUT_OF_FRAME', 'LOW_VISIBILITY', 'INSUFFICIENT_OBSERVATION', 'NETWORK_UNSTABLE', 'STREAM_DELAYED'] as const;
type ConditionType = (typeof CONDITION_TYPES)[number];

interface CondState {
  firstObservedAt: number | null;
  lastObservedAt: number | null;
  lastEmittedAt: number | null;
  active: boolean;
}

export class FeedbackDebouncer {
  private readonly cond = new Map<ConditionType, CondState>();
  private seq = 0;
  constructor(
    private readonly cfg: { feedbackPersistMs: number; feedbackCooldownMs: number; feedbackTtlMs: number },
    private readonly idPrefix: string,
  ) {
    for (const t of CONDITION_TYPES) this.cond.set(t, { firstObservedAt: null, lastObservedAt: null, lastEmittedAt: null, active: false });
  }

  private make(type: LiveFeedbackType, t: number, source: LiveFeedbackEvent['source'], metric: LiveFeedbackEvent['supportingMetric'], flags: string[] = []): LiveFeedbackEvent {
    const spec = FEEDBACK_SPEC[type];
    this.seq += 1;
    return { feedbackId: `${this.idPrefix}-fb-${this.seq}`, feedbackType: type, severity: spec.severity, messageCode: spec.message, occurredAt: t, expiresAt: t + this.cfg.feedbackTtlMs, source, supportingMetric: metric, qualityFlags: flags };
  }

  /** 상태형 조건 관측. 조건이 persistMs 이상 유지되고 cooldown이 지났을 때만 이벤트 1개. 해제되면 MEASUREMENT_RESUMED(표시했던 경우만) */
  observe(type: ConditionType, present: boolean, t: number, source: LiveFeedbackEvent['source'] = 'STREAMING_ENGINE', metric: LiveFeedbackEvent['supportingMetric'] = null): LiveFeedbackEvent[] {
    const s = this.cond.get(type)!;
    const out: LiveFeedbackEvent[] = [];
    if (present) {
      s.firstObservedAt ??= t;
      s.lastObservedAt = t;
      const persisted = t - s.firstObservedAt >= this.cfg.feedbackPersistMs;
      const cooled = s.lastEmittedAt === null || t - s.lastEmittedAt >= this.cfg.feedbackCooldownMs;
      if (persisted && cooled) {
        s.lastEmittedAt = t;
        s.active = true;
        out.push(this.make(type, t, source, metric, [type]));
      }
    } else if (s.firstObservedAt !== null) {
      const wasActive = s.active;
      s.firstObservedAt = null;
      s.active = false;
      if (wasActive && [...this.cond.values()].every((c) => !c.active)) out.push(this.make('MEASUREMENT_RESUMED', t, source, null));
    }
    return out;
  }

  /** 순간형 이벤트(반복 관찰·설정 범위 도달·일시정지)는 측정 근거가 있을 때 바로 1개 */
  instant(type: Exclude<LiveFeedbackType, ConditionType>, t: number, metric: LiveFeedbackEvent['supportingMetric'] = null): LiveFeedbackEvent {
    return this.make(type, t, 'STREAMING_ENGINE', metric);
  }

  reset(): void {
    for (const s of this.cond.values()) Object.assign(s, { firstObservedAt: null, lastObservedAt: null, active: false });
  }
}

interface QualitySample {
  t: number;
  valid: boolean;
  reason: LiveAngleReason;
}

/**
 * 증분 스트리밍 엔진(세션 1개). 이전 전체 기록을 다시 계산하지 않고 새 프레임만 처리한다.
 * 유지 상태: 마지막 Timestamp·각도·EMA·상태 머신·현재 반복 후보·최근 품질 창(qualityWindowMs)·피드백 상태.
 */
export class LiveStreamingEngine {
  private segmentId = 0;
  private lastT: number | null = null;
  private lastValidT: number | null = null;
  private prevRaw: number | null = null;
  private prevSmooth: number | null = null;
  private state: LiveMotionState = 'UNINITIALIZED';
  private stateEnteredAt: number | null = null;
  private runFirstT: number | null = null;
  // 현재 반복 후보(READY 마지막 휴지 위치부터)
  private restT: number | null = null;
  private restMin = 0;
  private restMax = 0;
  private restTotal = 0;
  private restObserved = 0;
  private repStartT = 0;
  private repMin = 0;
  private repMax = 0;
  private repTotal = 0;
  private repObserved = 0;
  private topFirst: number | null = null;
  private repetitionIndex = 0;
  private counted = 0;
  private quality: QualitySample[] = [];
  private observedMin: number | null = null;
  private observedMax: number | null = null;
  readonly feedback: FeedbackDebouncer;
  private latest: LiveFrameResult | null = null;
  private latestQuality: LiveQuality;
  private paused = false;

  constructor(
    readonly cfg: LiveEngineConfig,
    private readonly idPrefix = 'live',
  ) {
    this.feedback = new FeedbackDebouncer(cfg, idPrefix);
    this.latestQuality = { status: 'INSUFFICIENT', validRatio: null, observedFps: null, windowMs: cfg.qualityWindowMs, dominantReason: null, flags: ['NO_DATA'] };
  }

  get provisionalRepetitionCount(): number {
    return this.counted;
  }
  get motionState(): LiveMotionState {
    return this.state;
  }
  get currentSegmentId(): number {
    return this.segmentId;
  }
  get latestFrame(): LiveFrameResult | null {
    return this.latest;
  }
  get currentQuality(): LiveQuality {
    return this.latestQuality;
  }
  get observedRange(): { minAngle: number | null; maxAngle: number | null } {
    return { minAngle: this.observedMin, maxAngle: this.observedMax };
  }

  private go(out: LiveEngineOutput, t: number, to: LiveMotionState, reason: string): void {
    if (to === this.state) return;
    out.transitions.push({ tMs: t, segmentId: this.segmentId, fromState: this.state, toState: to, reason });
    this.state = to;
    this.stateEnteredAt = t;
  }

  private finishRep(out: LiveEngineOutput, endT: number, status: LiveRepetitionStatus, reasons: string[]): LiveRepetitionEvent {
    this.repetitionIndex += 1;
    const amp = this.repMax - this.repMin;
    const cov = this.repTotal ? this.repObserved / this.repTotal : null;
    const toAngle = (s: number) => this.cfg.sign * s;
    const [a, b] = [toAngle(this.repMin), toAngle(this.repMax)];
    const ev: LiveRepetitionEvent = {
      repetitionId: `${this.idPrefix}-rep-${this.repetitionIndex}`,
      repetitionIndex: this.repetitionIndex,
      countedNumber: null,
      status,
      segmentId: this.segmentId,
      startedAtMs: this.repStartT,
      endedAtMs: endT,
      durationMs: endT - this.repStartT,
      minAngle: Math.min(a, b),
      maxAngle: Math.max(a, b),
      amplitudeDeg: amp,
      observationCoverage: cov,
      reasons,
    };
    if (status === 'COMPLETED') {
      this.counted += 1;
      ev.countedNumber = this.counted;
    }
    out.repetitions.push(ev);
    return ev;
  }

  /** 구간 경계(긴 공백·세대 변경·일시정지 재개): 진행 중 반복은 INTERRUPTED, 시작 구간을 다시 확인해야 함 */
  resetSegment(t: number, reason: string, out: LiveEngineOutput = emptyOutput()): LiveEngineOutput {
    if (ACTIVE.has(this.state)) {
      this.finishRep(out, this.lastValidT ?? t, 'INTERRUPTED', [reason]);
    }
    if (this.state !== 'UNINITIALIZED' && this.state !== 'INTERRUPTED') this.go(out, t, 'INTERRUPTED', reason);
    this.segmentId += 1;
    this.prevRaw = null;
    this.prevSmooth = null;
    this.runFirstT = null;
    this.restT = null;
    this.topFirst = null;
    this.lastT = null;
    this.lastValidT = null;
    return out;
  }

  setPaused(paused: boolean, t: number): LiveEngineOutput {
    const out = emptyOutput();
    if (paused === this.paused) return out;
    this.paused = paused;
    if (paused) {
      this.resetSegment(t, 'PAUSED', out);
      out.feedback.push(this.feedback.instant('MEASUREMENT_PAUSED', t));
    } else {
      this.feedback.reset();
    }
    return out;
  }

  private dwellOk(t: number, observed: boolean): boolean {
    if (!observed) return false;
    this.runFirstT ??= t;
    return t - this.runFirstT >= this.cfg.minDwellMs;
  }

  private updateQuality(t: number, valid: boolean, reason: LiveAngleReason): LiveQuality {
    this.quality.push({ t, valid, reason });
    const from = t - this.cfg.qualityWindowMs;
    while (this.quality.length && this.quality[0]!.t < from) this.quality.shift();
    const n = this.quality.length;
    const validN = this.quality.filter((q) => q.valid).length;
    const span = n > 1 ? this.quality[n - 1]!.t - this.quality[0]!.t : 0;
    const fps = span > 0 ? ((n - 1) * 1000) / span : null;
    const counts = new Map<LiveAngleReason, number>();
    for (const q of this.quality) if (!q.valid) counts.set(q.reason, (counts.get(q.reason) ?? 0) + 1);
    let dominant: LiveAngleReason | null = null;
    for (const [k, v] of counts) if (dominant === null || v > (counts.get(dominant) ?? 0)) dominant = k;
    const ratio = n ? validN / n : null;
    const flags: string[] = [];
    if (fps !== null && fps < this.cfg.minQualityFps) flags.push('LOW_FRAME_RATE');
    if (dominant) flags.push(dominant);
    const status: LiveQualityStatus = ratio === null || ratio < 0.5 || (fps !== null && fps < this.cfg.minQualityFps / 2) ? 'INSUFFICIENT' : ratio < this.cfg.minObservationCoverage || flags.includes('LOW_FRAME_RATE') ? 'LIMITED' : 'GOOD';
    this.latestQuality = { status, validRatio: ratio, observedFps: fps, windowMs: this.cfg.qualityWindowMs, dominantReason: dominant, flags };
    return this.latestQuality;
  }

  /** 프레임 1개 증분 처리(호출자가 순서·중복을 보장 — 서버 Stream 계층이 Sequence 검증) */
  process(frame: LiveEngineFrame, out: LiveEngineOutput = emptyOutput()): LiveEngineOutput {
    const c = this.cfg;
    const t = frame.captureTimestampMs;
    if (this.paused) return out;
    if (this.lastT !== null && t <= this.lastT) return out; // 같은·역전 Timestamp는 처리하지 않음
    if (this.lastValidT !== null && t - this.lastValidT > c.maxFrameGapMs) this.resetSegment(t, 'FRAME_GAP', out);
    this.lastT = t;
    const m = liveMeasureAngle(frame.landmarks, frame.frameWidth, frame.frameHeight, c.landmarks, c.convention, c);
    let reason: LiveAngleReason = m.reason;
    let raw = m.primaryAngle;
    let rawVel: number | null = null;
    if (raw !== null && this.prevRaw !== null && this.lastValidT !== null) {
      rawVel = angularVelocity(this.prevRaw, raw, t - this.lastValidT);
      if (rawVel !== null && Math.abs(rawVel) > c.maxAngularVelocityDegPerSec) {
        // 단일 Spike: 관측으로 쓰지 않는다(상태 머신·EMA에 반영하지 않음)
        reason = 'SPIKE_REJECTED';
        raw = null;
        rawVel = null;
      }
    }
    const observed = raw !== null;
    let smooth: number | null = null;
    let smoothVel: number | null = null;
    if (observed) {
      const dt = this.lastValidT === null ? 0 : t - this.lastValidT;
      smooth = causalEmaStep(this.prevSmooth, raw!, dt, c.emaTauMs);
      smoothVel = this.prevSmooth === null ? null : angularVelocity(this.prevSmooth, smooth, dt);
      this.prevRaw = raw;
      this.prevSmooth = smooth;
      this.lastValidT = t;
      this.observedMin = this.observedMin === null ? smooth : Math.min(this.observedMin, smooth);
      this.observedMax = this.observedMax === null ? smooth : Math.max(this.observedMax, smooth);
    }
    const q = this.updateQuality(t, observed, reason);
    if (observed) this.stepMachine(out, t, c.sign * smooth!, true);
    else this.stepMachineUnobserved();
    // 상태형 피드백(품질 근거)
    out.feedback.push(...this.feedback.observe('TRACKING_LOST', reason === 'NO_POSE', t));
    out.feedback.push(...this.feedback.observe('OUT_OF_FRAME', reason === 'OUT_OF_FRAME', t));
    out.feedback.push(...this.feedback.observe('LOW_VISIBILITY', reason === 'LOW_VISIBILITY' || reason === 'MISSING_LANDMARKS', t));
    out.feedback.push(...this.feedback.observe('INSUFFICIENT_OBSERVATION', q.status === 'INSUFFICIENT' && this.quality.length >= 5, t, 'STREAMING_ENGINE', { name: 'validRatio', value: q.validRatio, unit: 'RATIO' }));
    const r: LiveFrameResult = { frameSequence: frame.frameSequence, captureTimestampMs: t, segmentId: this.segmentId, rawAngle: raw, smoothedAngle: smooth, rawVelocity: rawVel, smoothedVelocity: smoothVel, reason, state: this.state };
    out.frames.push(r);
    this.latest = r;
    return out;
  }

  private stepMachineUnobserved(): void {
    if (ACTIVE.has(this.state)) this.repTotal += 1;
    else if (this.state === 'READY' && this.restT !== null) this.restTotal += 1;
  }

  private stepMachine(out: LiveEngineOutput, t: number, s: number, observed: boolean): void {
    const c = this.cfg;
    if (ACTIVE.has(this.state)) {
      this.repMax = Math.max(this.repMax, s);
      this.repMin = Math.min(this.repMin, s);
      this.repTotal += 1;
      if (observed) this.repObserved += 1;
      if (t - this.repStartT > c.maxRepDurationMs) {
        this.finishRep(out, t, 'REJECTED_BY_ANALYSIS_RULE', ['REP_TOO_LONG']);
        this.runFirstT = null;
        this.go(out, t, 'UNINITIALIZED', 'REP_TOO_LONG');
        return;
      }
    }
    if (this.state === 'UNINITIALIZED' || this.state === 'INTERRUPTED') {
      if (s <= c.startEnter) {
        if (this.dwellOk(t, observed)) {
          this.rest(t, s);
          this.go(out, t, 'READY', 'START_ZONE_DWELL');
        }
      } else this.runFirstT = null;
      return;
    }
    if (this.state === 'READY') {
      if (s <= c.startExit) {
        this.rest(t, s);
        return;
      }
      // 반복 시작: 마지막 휴지 위치부터 후보 구간
      this.repStartT = this.restT ?? t;
      this.repMin = Math.min(this.restMin, s);
      this.repMax = Math.max(this.restMax, s);
      this.repTotal = this.restTotal + 1;
      this.repObserved = this.restObserved + (observed ? 1 : 0);
      this.topFirst = null;
      this.runFirstT = null;
      this.go(out, t, 'MOVING_UP', 'START_EXIT_CROSSED');
    }
    if (this.state === 'MOVING_UP') {
      if (s >= c.targetEnter) {
        if (observed) this.topFirst ??= t;
        if (this.dwellOk(t, observed)) {
          this.runFirstT = null;
          this.go(out, t, 'TOP_REACHED', 'TARGET_ZONE_DWELL');
          out.feedback.push(this.feedback.instant('CONFIGURED_RANGE_REACHED', t, { name: 'smoothedAngle', value: c.sign * s, unit: 'DEGREE' }));
        }
        return;
      }
      this.runFirstT = null;
      if (s <= c.startEnter) {
        if (this.repMax - this.repMin >= c.minAmplitudeDeg) this.finishRep(out, t, 'PARTIAL', ['TARGET_ZONE_NOT_CONFIRMED']);
        this.go(out, t, 'UNINITIALIZED', 'RETURNED_WITHOUT_TARGET');
        if (this.dwellOk(t, observed)) {
          this.rest(t, s);
          this.go(out, t, 'READY', 'START_ZONE_DWELL');
        }
      }
      return;
    }
    if (this.state === 'TOP_REACHED') {
      if (s >= c.targetExit) return;
      this.runFirstT = null;
      this.go(out, t, 'MOVING_DOWN', 'TARGET_EXIT_CROSSED');
    }
    if (this.state === 'MOVING_DOWN') {
      if (s >= c.targetEnter) {
        this.runFirstT = null;
        this.go(out, t, 'TOP_REACHED', 'TARGET_REENTERED');
        return;
      }
      if (s <= c.startEnter) {
        if (this.dwellOk(t, observed)) {
          const endT = this.runFirstT ?? t;
          const reasons = this.validate(endT);
          this.go(out, t, 'COMPLETED', 'RETURN_ZONE_DWELL');
          const ev = this.finishRep(out, endT, reasons.length ? 'REJECTED_BY_ANALYSIS_RULE' : 'COMPLETED', reasons);
          if (ev.status === 'COMPLETED') out.feedback.push(this.feedback.instant('REPETITION_OBSERVED', t, { name: 'provisionalRepetitionCount', value: this.counted, unit: 'COUNT' }));
          this.runFirstT = null;
          this.rest(t, s);
          this.go(out, t, 'READY', 'REP_FINALIZED');
        }
      } else this.runFirstT = null;
    }
  }

  private rest(t: number, s: number): void {
    this.restT = t;
    this.restMin = s;
    this.restMax = s;
    this.restTotal = 1;
    this.restObserved = 1;
  }

  private validate(endT: number): string[] {
    const c = this.cfg;
    const reasons: string[] = [];
    if (this.repMax - this.repMin < c.minAmplitudeDeg) reasons.push('AMPLITUDE_BELOW_MINIMUM');
    const d = endT - this.repStartT;
    if (d < c.minRepDurationMs) reasons.push('REP_TOO_SHORT');
    if (d > c.maxRepDurationMs) reasons.push('REP_TOO_LONG');
    const cov = this.repTotal ? this.repObserved / this.repTotal : 0;
    if (cov < c.minObservationCoverage) reasons.push('INSUFFICIENT_OBSERVATION');
    if (this.topFirst === null) reasons.push('TARGET_ZONE_NOT_OBSERVED');
    return reasons;
  }
}

export const emptyOutput = (): LiveEngineOutput => ({ frames: [], repetitions: [], transitions: [], feedback: [] });

/** 설정 지원 여부(STEP 10 EXERCISE_METRICS와 같은 Landmark) */
export function liveLandmarksFor(exerciseType: ExerciseType, side: 'LEFT' | 'RIGHT'): readonly [number, number, number] {
  const lm = EXERCISE_METRICS[exerciseType].landmarks[side];
  return [lm[0], lm[1], lm[2]];
}
