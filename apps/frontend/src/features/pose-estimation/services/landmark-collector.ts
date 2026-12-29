/**
 * 기록용 좌표 수집기(제한된 버퍼).
 * - 기록 FPS로 샘플링(추론 프레임 중 일부만 저장 — 추론 FPS와 기록 FPS를 구분)
 * - 배치: 최대 프레임 수 또는 최대 시간 간격에 도달하면 확정
 * - 전송 대기 배치 수 상한 초과 시 overflow → 호출자가 기록을 중지(무제한 메모리 증가 금지)
 * - 누락 프레임을 만들어 채우지 않는다. 시간 간격이 비정상적으로 크면 FRAME_GAP 플래그만 붙인다.
 * React State가 아니라 이 객체가 버퍼를 소유한다.
 */
import { POSE_SCHEMA_VERSION, type LandmarkBatchRequest, type PoseFrameRecord } from "@remove/shared-types";

export interface CollectorConfig {
  recordingFps: number;
  maxBatchFrames: number;
  maxBatchIntervalMs: number;
  maxPendingBatches: number;
}

export class LandmarkCollector {
  private current: PoseFrameRecord[] = [];
  private currentStartedAt: number | null = null;
  private lastRecordedAt: number | null = null;
  private nextSequence = 1;
  private segment = 0;
  readonly pending: LandmarkBatchRequest[] = [];
  recordedFrames = 0;
  overflow = false;

  constructor(
    private readonly cfg: CollectorConfig,
    private readonly newId: () => string,
  ) {}

  get segmentIndex() {
    return this.segment;
  }

  /** 카메라 변경 등으로 새 기록 구간 시작: 현재 배치를 확정하고 구간 번호 증가 */
  newSegment(nowRelMs: number) {
    this.flush(nowRelMs, true);
    this.segment++;
    this.lastRecordedAt = null;
  }

  /** 추론 프레임 제공. 샘플링 조건을 만족하면 기록하고 true */
  offer(frame: PoseFrameRecord): boolean {
    if (this.overflow) return false;
    const interval = 1000 / this.cfg.recordingFps;
    if (this.lastRecordedAt !== null && frame.relativeTimeMs - this.lastRecordedAt < interval - 1) return false;
    const gap = this.lastRecordedAt !== null && frame.relativeTimeMs - this.lastRecordedAt > interval * 3;
    const record = gap && !frame.qualityFlags.includes("FRAME_GAP") ? { ...frame, qualityFlags: [...frame.qualityFlags, "FRAME_GAP" as const] } : frame;
    if (this.currentStartedAt === null) this.currentStartedAt = frame.relativeTimeMs;
    this.current.push(record);
    this.lastRecordedAt = frame.relativeTimeMs;
    this.recordedFrames++;
    this.flush(frame.relativeTimeMs, false);
    return true;
  }

  /** 조건(또는 force) 충족 시 현재 배치를 확정해 pending에 넣는다 */
  flush(nowRelMs: number, force: boolean) {
    if (this.current.length === 0) return;
    const full = this.current.length >= this.cfg.maxBatchFrames;
    const old = this.currentStartedAt !== null && nowRelMs - this.currentStartedAt >= this.cfg.maxBatchIntervalMs;
    if (!force && !full && !old) return;
    const frames = this.current;
    this.current = [];
    this.currentStartedAt = null;
    this.pending.push({
      schemaVersion: POSE_SCHEMA_VERSION,
      batchId: this.newId(),
      sequenceNumber: this.nextSequence++,
      segmentIndex: this.segment,
      firstTimestampMs: frames[0]!.relativeTimeMs,
      lastTimestampMs: frames[frames.length - 1]!.relativeTimeMs,
      frameCount: frames.length,
      frames,
    });
    if (this.pending.length > this.cfg.maxPendingBatches) this.overflow = true;
  }

  get lastSequenceNumber() {
    return this.nextSequence - 1;
  }

  /** 기록 중지·동의 철회·기관 전환: 버퍼 즉시 폐기 */
  discard() {
    this.current = [];
    this.pending.length = 0;
    this.currentStartedAt = null;
  }
}
