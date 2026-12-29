import { randomUUID } from 'node:crypto';
import { POSE_MODEL_FILE_VERSION, POSE_MODEL_NAME, POSE_MODEL_SHA256, POSE_SDK_VERSION, type LandmarkBatchRequest, type PoseFrameRecord, type PoseLandmarkTuple } from '@remove/shared-types';
import { StorageService } from '../../src/storage/storage.service.js';
import { Client, createApp, fixtures, type TestApp } from '../auth/helpers.js';

export { Client, createApp, setTestEnv, fixtures } from '../auth/helpers.js';
export type { TestApp } from '../auth/helpers.js';

/**
 * Object Storage 테스트 더블(메모리). 저장·조회·삭제 호출을 기록한다.
 * 실제 S3 호환 저장소 검증이 아니다 — 실제 RustFS 경로는 CI pipeline-spec에서 검증한다.
 */
export class MemoryStorage {
  readonly objects = new Map<string, Buffer>();
  readonly deleted: string[] = [];
  failPut = false;
  configured = true;
  async putObject(key: string, body: Buffer) {
    if (this.failPut) {
      const { StorageUnavailableError } = await import('../../src/storage/storage.service.js');
      throw new StorageUnavailableError('PUT_OBJECT');
    }
    this.objects.set(key, Buffer.from(body));
  }
  async getStream(key: string) {
    const b = this.objects.get(key);
    if (!b) throw new Error('missing');
    const { Readable } = await import('node:stream');
    return { body: Readable.from([b]), size: b.byteLength };
  }
  async delete(key: string) {
    this.deleted.push(key);
    this.objects.delete(key);
  }
}

export async function createPoseApp(storage = new MemoryStorage()): Promise<TestApp & { storage: MemoryStorage }> {
  const t = await createApp((b) => b.overrideProvider(StorageService).useValue(storage));
  return Object.assign(t, { storage });
}

export const model = (over: Record<string, unknown> = {}) => ({
  name: POSE_MODEL_NAME,
  variant: 'LITE',
  version: POSE_MODEL_FILE_VERSION,
  checksum: POSE_MODEL_SHA256.LITE,
  sdkVersion: POSE_SDK_VERSION,
  delegate: 'GPU',
  executionPath: 'WORKER',
  ...over,
});

export const createBody = (over: Record<string, unknown> = {}) => ({
  clientRequestId: randomUUID(),
  captureMode: 'WEBCAM',
  model: model(),
  capture: { width: 1280, height: 720, frameRate: 30, mirrored: true },
  recordingFps: 10,
  ...over,
});

/** 합성 좌표(테스트용 — 실제 모델 출력이 아님). 값은 결정적이다. */
// 실제 모델 출력처럼 float 자릿수를 길게(페이로드 크기 검증용)
const tuple = (i: number, f: number): PoseLandmarkTuple => [0.3 + (i % 11) * 0.0301234567 + f * 0.0001234567, 0.1 + Math.floor(i / 11) * 0.2512345678 + f * 0.0009876543, -0.1234567891 - f * 0.00001, 0.9876543219, 0.9512345678];
const worldTuple = (i: number): PoseLandmarkTuple => [(i % 11) * 0.0212345678 - 0.1, Math.floor(i / 11) * 0.3123456789 - 0.4, 0.0512345678, 0.9876543219, 0.9512345678];

export function frame(index: number, timeMs: number, detected = true): PoseFrameRecord {
  return {
    frameIndex: index,
    relativeTimeMs: timeMs,
    sourceMediaTimeMs: timeMs + 1000,
    inferenceDurationMs: 9.5,
    frameWidth: 1280,
    frameHeight: 720,
    detectedPoseCount: detected ? 1 : 0,
    normalized: detected ? Array.from({ length: 33 }, (_, i) => tuple(i, index)) : null,
    world: detected ? Array.from({ length: 33 }, (_, i) => worldTuple(i)) : null,
    qualityFlags: detected ? [] : ['NO_POSE'],
  };
}

export function batch(sequenceNumber: number, frames = 10, opts: { startIndex?: number; batchId?: string; noPoseAt?: number[]; segmentIndex?: number } = {}): LandmarkBatchRequest {
  const start = opts.startIndex ?? (sequenceNumber - 1) * frames;
  const list = Array.from({ length: frames }, (_, k) => frame(start + k, (start + k) * 100, !(opts.noPoseAt ?? []).includes(k)));
  return {
    schemaVersion: '1.0',
    batchId: opts.batchId ?? randomUUID(),
    sequenceNumber,
    segmentIndex: opts.segmentIndex ?? 0,
    firstTimestampMs: list[0]!.relativeTimeMs,
    lastTimestampMs: list[list.length - 1]!.relativeTimeMs,
    frameCount: list.length,
    frames: list,
  };
}

export const CONSENTS = ['CAMERA', 'AI_PROCESSING', 'LANDMARK_DATA_STORAGE'] as const;

export async function as(t: TestApp, email: string) {
  const c = new Client(t.app);
  const r = await c.login(email);
  if (r.status !== 200) throw new Error(`login failed ${r.status} ${JSON.stringify(r.body)}`);
  return c;
}

export async function grantAll(c: Client, types: readonly string[] = CONSENTS) {
  for (const consentType of types) {
    const r = await c.post('/patients/me/consents', { consentType, policyVersion: 'demo-2026-12' });
    if (r.status !== 201) throw new Error(`consent ${consentType} failed ${r.status}`);
  }
}

/** 기관 A: ADMIN, T1(P1 담당), T2(비담당), P1, P2 / 기관 B: TB, PB */
export async function poseWorld(t: TestApp) {
  const f = fixtures(t.prisma);
  const o = await f.org();
  const admin = await f.member(o.id, 'ADMIN');
  const t1 = await f.member(o.id, 'THERAPIST');
  const t2 = await f.member(o.id, 'THERAPIST');
  const p1 = await f.member(o.id, 'PATIENT');
  const p2 = await f.member(o.id, 'PATIENT');
  await f.assign(o.id, t1.therapistId!, p1.patientId!);
  const ob = await f.org();
  const tb = await f.member(ob.id, 'THERAPIST');
  const pb = await f.member(ob.id, 'PATIENT');
  await f.assign(ob.id, tb.therapistId!, pb.patientId!);
  return { o, admin, t1, t2, p1, p2, ob, tb, pb, f };
}
