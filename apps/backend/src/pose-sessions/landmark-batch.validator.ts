import { createHash } from 'node:crypto';
import { POSE_LANDMARK_COUNT, POSE_QUALITY_FLAGS, type LandmarkBatchRequest, type PoseFrameRecord, type PoseQualityFlag } from '@remove/shared-types';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FLAGS = new Set<string>(POSE_QUALITY_FLAGS);
const FRAME_KEYS = new Set(['frameIndex', 'relativeTimeMs', 'sourceMediaTimeMs', 'inferenceDurationMs', 'frameWidth', 'frameHeight', 'detectedPoseCount', 'normalized', 'world', 'qualityFlags']);
const BATCH_KEYS = new Set(['schemaVersion', 'batchId', 'sequenceNumber', 'segmentIndex', 'firstTimestampMs', 'lastTimestampMs', 'frameCount', 'frames']);
/** 정규화 좌표는 프레임 밖도 허용(잘라내지 않음)하되 비정상적으로 큰 값은 거부 */
const NORMALIZED_LIMIT = 10;
/** world 좌표(미터 추정) 허용 범위 */
const WORLD_LIMIT = 10;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const int = (v: unknown, min: number, max: number) => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

export interface BatchLimits {
  maxFrames: number;
  maxSessionMs: number;
}

export type ValidationResult = { ok: true; value: LandmarkBatchRequest } | { ok: false; field: string; reason: string };

function landmarks(v: unknown, limit: number, field: string): string | null {
  if (v === null) return null;
  if (!Array.isArray(v) || v.length !== POSE_LANDMARK_COUNT) return `${field}:length_33`;
  for (const t of v) {
    if (!Array.isArray(t) || t.length !== 5) return `${field}:tuple_5`;
    const [x, y, z, vis, pres] = t as unknown[];
    if (!finite(x) || !finite(y) || !finite(z)) return `${field}:non_finite`;
    if (Math.abs(x) > limit || Math.abs(y) > limit || Math.abs(z) > limit) return `${field}:out_of_range`;
    for (const s of [vis, pres]) if (s !== null && (!finite(s) || s < 0 || s > 1)) return `${field}:score_range`;
  }
  return null;
}

/**
 * 좌표 배치 검증(서버). 클라이언트가 보낸 값을 신뢰하지 않고 구조·숫자·시간 순서를 확인한다.
 * - 정의되지 않은 필드 거부, NaN/Infinity 거부, 관절 33개 × [x,y,z,visibility,presence]
 * - 미검출 프레임은 normalized/world가 null이어야 하고 NO_POSE 플래그가 있어야 한다(이전 결과로 채우기 금지)
 * - 배치 안에서 relativeTimeMs·frameIndex가 엄격히 증가, first/last·frameCount가 실제 프레임과 일치
 */
export function validateLandmarkBatch(body: unknown, limits: BatchLimits): ValidationResult {
  const fail = (field: string, reason: string): ValidationResult => ({ ok: false, field, reason });
  if (!isObj(body)) return fail('body', 'object');
  for (const k of Object.keys(body)) if (!BATCH_KEYS.has(k)) return fail(k, 'unknown_field');
  if (body.schemaVersion !== '1.0') return fail('schemaVersion', 'unsupported');
  if (typeof body.batchId !== 'string' || !UUID.test(body.batchId)) return fail('batchId', 'uuid');
  if (!int(body.sequenceNumber, 1, 1_000_000)) return fail('sequenceNumber', 'integer_ge_1');
  if (!int(body.segmentIndex, 0, 1000)) return fail('segmentIndex', 'integer_ge_0');
  if (!Array.isArray(body.frames) || body.frames.length === 0) return fail('frames', 'non_empty');
  if (body.frames.length > limits.maxFrames) return fail('frames', `max_${limits.maxFrames}`);
  if (body.frameCount !== body.frames.length) return fail('frameCount', 'mismatch');
  let prevT = -Infinity;
  let prevIdx = -1;
  for (let i = 0; i < body.frames.length; i++) {
    const f = body.frames[i] as unknown;
    const at = `frames.${i}`;
    if (!isObj(f)) return fail(at, 'object');
    for (const k of Object.keys(f)) if (!FRAME_KEYS.has(k)) return fail(`${at}.${k}`, 'unknown_field');
    if (!int(f.frameIndex, 0, 10_000_000) || (f.frameIndex as number) <= prevIdx) return fail(`${at}.frameIndex`, 'increasing_integer');
    if (!finite(f.relativeTimeMs) || f.relativeTimeMs < 0 || f.relativeTimeMs <= prevT) return fail(`${at}.relativeTimeMs`, 'increasing');
    if (f.relativeTimeMs > limits.maxSessionMs) return fail(`${at}.relativeTimeMs`, 'exceeds_session_limit');
    if (f.sourceMediaTimeMs !== null && (!finite(f.sourceMediaTimeMs) || f.sourceMediaTimeMs < 0)) return fail(`${at}.sourceMediaTimeMs`, 'finite_or_null');
    if (!finite(f.inferenceDurationMs) || f.inferenceDurationMs < 0 || f.inferenceDurationMs > 60_000) return fail(`${at}.inferenceDurationMs`, 'range');
    if (!int(f.frameWidth, 1, 8192) || !int(f.frameHeight, 1, 8192)) return fail(`${at}.frameSize`, 'range');
    if (!int(f.detectedPoseCount, 0, 1)) return fail(`${at}.detectedPoseCount`, 'single_pose_mode');
    const nErr = landmarks(f.normalized, NORMALIZED_LIMIT, `${at}.normalized`);
    if (nErr) return fail(nErr.split(':')[0]!, nErr.split(':')[1]!);
    const wErr = landmarks(f.world, WORLD_LIMIT, `${at}.world`);
    if (wErr) return fail(wErr.split(':')[0]!, wErr.split(':')[1]!);
    if (!Array.isArray(f.qualityFlags) || f.qualityFlags.some((q) => typeof q !== 'string' || !FLAGS.has(q))) return fail(`${at}.qualityFlags`, 'known_flags');
    if (new Set(f.qualityFlags).size !== f.qualityFlags.length) return fail(`${at}.qualityFlags`, 'duplicate');
    const flags = f.qualityFlags as PoseQualityFlag[];
    if (f.detectedPoseCount === 0) {
      if (f.normalized !== null || f.world !== null) return fail(at, 'no_pose_must_have_null_landmarks');
      if (!flags.includes('NO_POSE')) return fail(`${at}.qualityFlags`, 'no_pose_flag_required');
    } else if (f.normalized === null) {
      if (!flags.includes('INVALID_COORDINATES') && !flags.includes('MISSING_LANDMARKS')) return fail(at, 'missing_landmarks_flag_required');
    }
    prevT = f.relativeTimeMs as number;
    prevIdx = f.frameIndex as number;
  }
  const frames = body.frames as PoseFrameRecord[];
  if (body.firstTimestampMs !== frames[0]!.relativeTimeMs || body.lastTimestampMs !== frames[frames.length - 1]!.relativeTimeMs) return fail('timestamps', 'mismatch');
  return { ok: true, value: body as unknown as LandmarkBatchRequest };
}

/** 배치 내용 해시(필드 순서 고정 직렬화) — 같은 batchId 재전송 판별 */
export function batchPayloadHash(b: LandmarkBatchRequest): string {
  const canonical = JSON.stringify([
    b.schemaVersion,
    b.batchId,
    b.sequenceNumber,
    b.segmentIndex,
    b.firstTimestampMs,
    b.lastTimestampMs,
    b.frameCount,
    b.frames.map((f) => [f.frameIndex, f.relativeTimeMs, f.sourceMediaTimeMs, f.inferenceDurationMs, f.frameWidth, f.frameHeight, f.detectedPoseCount, f.normalized, f.world, f.qualityFlags]),
  ]);
  return createHash('sha256').update(canonical).digest('hex');
}

/** 저장 프레임 품질 플래그 집계 */
export function summarizeQuality(frames: PoseFrameRecord[]): { detected: number; flags: Partial<Record<PoseQualityFlag, number>> } {
  const flags: Partial<Record<PoseQualityFlag, number>> = {};
  let detected = 0;
  for (const f of frames) {
    if (f.detectedPoseCount > 0 && f.normalized) detected++;
    for (const q of f.qualityFlags) flags[q] = (flags[q] ?? 0) + 1;
  }
  return { detected, flags };
}
