import {
  LIVE_ENGINE_VERSION,
  LiveStreamingEngine,
  liveConfigFromDefinition,
  type ExerciseDefinitionConfig,
  type LiveAnalysisSnapshot,
  type LiveBatchAckData,
  type LiveEngineOutput,
  type LiveErrorCode,
  type LiveFrameBatch,
  type LiveMetricsEvent,
  type LiveStreamStatus,
} from '@remove/shared-types';

/**
 * 세션 1개의 스트리밍 런타임(Writer 연결을 가진 인스턴스에만 존재 — 인스턴스 메모리).
 * - Sequence: 기대값보다 작으면 중복(처리 안 함), 크면 누락 수만 세고 구간을 끊는다(누락 프레임을 만들지 않음)
 * - 세대(generation)·streamEpoch가 다르면 거부(이전 Writer·재개 전 Batch)
 * - 대기열은 상한이 있고 넘치면 오래된 Batch부터 버린다(최신 우선). 버린 Batch도 누락으로 처리해 구간을 끊는다
 * - 반복 수: 세대가 바뀌어도 이전 확정 잠정 반복 수(baseCount)는 이어서 보여 주되, 상태 머신은 새로 시작(중복 계산 방지)
 */
export interface StreamOutcome {
  status: 'ACCEPTED' | 'DUPLICATE' | 'REJECTED';
  errorCode: LiveErrorCode | null;
  data: LiveBatchAckData | null;
  output: LiveEngineOutput | null;
}

interface Pending {
  batch: LiveFrameBatch;
  receivedAt: number;
  resolve: (o: StreamOutcome) => void;
}

const MAX_POINTS = 120;

export class LiveStreamRuntime {
  readonly engine: LiveStreamingEngine;
  epoch = 1;
  nextSeq = 1;
  stateVersion = 0;
  status: LiveStreamStatus = 'READY';
  observedFrameCount = 0;
  acceptedFrameCount = 0;
  droppedFrameCount = 0;
  duplicateBatchCount = 0;
  missingSequenceCount = 0;
  lastCaptureTs: number | null = null;
  lastRenewAt = 0;
  lastValidatedAt = Date.now();
  lastSnapshotAt = 0;
  lastTouchAt = 0;
  private readonly queue: Pending[] = [];
  private draining = false;
  private readonly recentEventIds = new Set<string>();
  private readonly recentEventOrder: string[] = [];
  private points: LiveMetricsEvent['points'] = [];
  private lastMetricsEmitAt = 0;
  private lastProcessingMs = 0;
  private tokens: number;
  private tokensAt = Date.now();

  constructor(
    readonly liveSessionId: string,
    readonly organizationId: string,
    readonly patientId: string,
    readonly generation: number,
    readonly owner: string,
    readonly writerMembershipId: string,
    def: ExerciseDefinitionConfig,
    readonly side: 'LEFT' | 'RIGHT',
    private readonly limits: { queueMax: number; batchesPerSecond: number },
    readonly baseCount: number,
    private readonly hooks: {
      onOutput: (rt: LiveStreamRuntime, out: LiveEngineOutput) => void;
      onPressure: (rt: LiveStreamRuntime, depth: number, dropped: number) => void;
      onDropped: (reason: string, frames: number) => void;
    },
  ) {
    this.engine = new LiveStreamingEngine(liveConfigFromDefinition(def, side), `${liveSessionId.slice(0, 8)}-g${generation}`);
    this.tokens = limits.batchesPerSecond;
  }

  get provisionalCount() {
    return this.baseCount + this.engine.provisionalRepetitionCount;
  }

  /** 연결당 Token Bucket(초당 N Batch) */
  takeToken(now = Date.now()): boolean {
    const refill = ((now - this.tokensAt) / 1000) * this.limits.batchesPerSecond;
    this.tokens = Math.min(this.limits.batchesPerSecond, this.tokens + refill);
    this.tokensAt = now;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }

  private rememberEvent(id: string): boolean {
    if (this.recentEventIds.has(id)) return false;
    this.recentEventIds.add(id);
    this.recentEventOrder.push(id);
    if (this.recentEventOrder.length > 256) this.recentEventIds.delete(this.recentEventOrder.shift()!);
    return true;
  }

  /** 대기열에 넣고 처리 결과를 기다린다. 대기열이 가득 차면 가장 오래된 Batch를 버린다 */
  enqueue(batch: LiveFrameBatch): Promise<StreamOutcome> {
    return new Promise((resolve) => {
      if (this.queue.length >= this.limits.queueMax) {
        const old = this.queue.shift()!;
        this.droppedFrameCount += old.batch.frames.length;
        this.hooks.onDropped('BACKPRESSURE', old.batch.frames.length);
        this.hooks.onPressure(this, this.queue.length, this.droppedFrameCount);
        old.resolve({ status: 'REJECTED', errorCode: 'SERVER_PRESSURE', data: this.ackData(old.batch, 0, old.batch.frames.length, 0, 0, true), output: null });
      }
      this.queue.push({ batch, receivedAt: performance.now(), resolve });
      if (!this.draining) {
        this.draining = true;
        setImmediate(() => this.drain());
      }
    });
  }

  private drain() {
    while (this.queue.length) {
      const p = this.queue.shift()!;
      p.resolve(this.process(p.batch, p.receivedAt));
    }
    this.draining = false;
  }

  private ackData(b: LiveFrameBatch, accepted: number, dropped: number, gap: number, ms: number, pressure: boolean): LiveBatchAckData {
    return { acceptedSequence: b.sequenceNumber, acceptedFrames: accepted, droppedFrames: dropped, gapBefore: gap, echoSentAt: b.sentAt, serverProcessingMs: Math.round(ms * 1000) / 1000, pressure };
  }

  /** 동기 처리(검증 완료된 Batch) */
  process(b: LiveFrameBatch, receivedAt = performance.now()): StreamOutcome {
    if (b.sessionGeneration !== this.generation) return { status: 'REJECTED', errorCode: 'STALE_STREAM_GENERATION', data: null, output: null };
    if (b.streamEpoch !== this.epoch) return { status: 'REJECTED', errorCode: 'STALE_STREAM_GENERATION', data: null, output: null };
    if (this.status === 'PAUSED' || this.status === 'ENDED') return { status: 'REJECTED', errorCode: 'LIVE_SESSION_NOT_ACTIVE', data: null, output: null };
    if (b.sequenceNumber < this.nextSeq || !this.rememberEvent(b.eventId)) {
      this.duplicateBatchCount += 1;
      return { status: 'DUPLICATE', errorCode: null, data: this.ackData(b, 0, 0, 0, 0, false), output: null };
    }
    const out: LiveEngineOutput = { frames: [], repetitions: [], transitions: [], feedback: [] };
    let gap = 0;
    if (b.sequenceNumber > this.nextSeq) {
      gap = b.sequenceNumber - this.nextSeq;
      this.missingSequenceCount += gap;
      // 누락 구간을 추정·생성하지 않는다: 진행 중 반복은 INTERRUPTED, 시작 구간부터 다시 확인
      this.engine.resetSegment(b.frames[0]!.captureTimestampMs, 'SEQUENCE_GAP', out);
    }
    this.nextSeq = b.sequenceNumber + 1;
    this.status = 'STREAMING';
    let accepted = 0;
    for (const f of b.frames) {
      const before = out.frames.length;
      this.engine.process(f, out);
      if (out.frames.length > before) {
        accepted += 1;
        const r = out.frames[out.frames.length - 1]!;
        if (r.rawAngle !== null) this.observedFrameCount += 1;
        this.points.push({ t: r.captureTimestampMs, segmentId: r.segmentId, raw: r.rawAngle, smoothed: r.smoothedAngle, velocity: r.smoothedVelocity, quality: this.engine.currentQuality.validRatio });
      }
      this.lastCaptureTs = f.captureTimestampMs;
    }
    if (this.points.length > MAX_POINTS) this.points = this.points.slice(-MAX_POINTS);
    const notProcessed = b.frames.length - accepted; // 같은·역전 Timestamp
    this.acceptedFrameCount += accepted;
    this.stateVersion += 1;
    const ms = performance.now() - receivedAt;
    this.lastProcessingMs = ms;
    this.hooks.onOutput(this, out);
    return { status: 'ACCEPTED', errorCode: null, data: this.ackData(b, accepted, notProcessed, gap, ms, this.queue.length > this.limits.queueMax / 2), output: out };
  }

  setPaused(paused: boolean, t: number): LiveEngineOutput {
    const out = this.engine.setPaused(paused, t);
    this.status = paused ? 'PAUSED' : 'STREAMING';
    if (!paused) {
      // 재개: 새 epoch에서 Sequence 1부터(일시정지 중 Batch와 섞이지 않게)
      this.epoch += 1;
      this.nextSeq = 1;
    }
    this.stateVersion += 1;
    return out;
  }

  /** 최대 5 Hz로 Metric 묶음을 꺼낸다(치료사 화면 — 좌표 없음) */
  takeMetrics(now: number, force = false): LiveMetricsEvent | null {
    if (!force && (now - this.lastMetricsEmitAt < 200 || this.points.length === 0)) return null;
    this.lastMetricsEmitAt = now;
    const points = this.points;
    this.points = [];
    return {
      liveSessionId: this.liveSessionId,
      stateVersion: this.stateVersion,
      sessionGeneration: this.generation,
      points,
      motionState: this.engine.motionState,
      provisionalRepetitionCount: this.provisionalCount,
      latestQuality: this.engine.currentQuality,
      droppedFrameCount: this.droppedFrameCount,
      serverProcessingMs: Math.round(this.lastProcessingMs * 1000) / 1000,
    };
  }

  snapshot(writerConnected: boolean, exerciseType: string): LiveAnalysisSnapshot {
    const c = this.engine.cfg;
    const lf = this.engine.latestFrame;
    const range = this.engine.observedRange;
    return {
      liveSessionId: this.liveSessionId,
      sessionGeneration: this.generation,
      stateVersion: this.stateVersion,
      streamStatus: writerConnected ? this.status : 'DISCONNECTED',
      resultStage: 'PROVISIONAL',
      engineVersion: LIVE_ENGINE_VERSION,
      exerciseType,
      analyzedBodySide: this.side,
      primaryMetric: c.convention,
      motionState: this.engine.motionState,
      provisionalRepetitionCount: this.provisionalCount,
      latestJointAngle: { raw: lf?.rawAngle ?? null, smoothed: lf?.smoothedAngle ?? null, unit: 'DEGREE' },
      latestAngularVelocity: { raw: lf?.rawVelocity ?? null, smoothed: lf?.smoothedVelocity ?? null, unit: 'DEGREE_PER_SECOND' },
      observedMovementRange: { minAngle: range.minAngle, maxAngle: range.maxAngle, unit: 'DEGREE' },
      configuredRange: { lower: c.configuredRange.lower, upper: c.configuredRange.upper, thresholdSource: c.thresholdSource },
      latestQuality: this.engine.currentQuality,
      observedFrameCount: this.observedFrameCount,
      acceptedFrameCount: this.acceptedFrameCount,
      droppedFrameCount: this.droppedFrameCount,
      duplicateBatchCount: this.duplicateBatchCount,
      missingSequenceCount: this.missingSequenceCount,
      lastCaptureTimestampMs: this.lastCaptureTs,
      writerConnected,
      updatedAt: new Date().toISOString(),
    };
  }

  /** 이전 세대의 누적 카운터를 이어받는다(표시용 합계 — 상태 머신은 새로 시작) */
  inheritCounters(prev: LiveAnalysisSnapshot | null) {
    if (!prev) return;
    this.droppedFrameCount = prev.droppedFrameCount;
    this.duplicateBatchCount = prev.duplicateBatchCount;
    this.missingSequenceCount = prev.missingSequenceCount;
    this.observedFrameCount = prev.observedFrameCount;
    this.acceptedFrameCount = prev.acceptedFrameCount;
    this.stateVersion = prev.stateVersion;
  }

  end() {
    this.status = 'ENDED';
    for (const p of this.queue.splice(0)) p.resolve({ status: 'REJECTED', errorCode: 'LIVE_SESSION_NOT_ACTIVE', data: null, output: null });
  }
}
