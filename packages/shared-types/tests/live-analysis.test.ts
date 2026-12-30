import { describe, expect, it } from 'vitest';
import {
  LIVE_LIMITS,
  validateLiveAcquireWriter,
  validateLiveControl,
  validateLiveFrameBatch,
  validateLiveHeartbeat,
  validateLiveSubscribe,
} from '../src/live-analysis.js';

const SID = '0b8f3c1e-2d4a-4f6b-9c1d-7e8f9a0b1c2d';
const lm = () => Array.from({ length: 33 }, () => [0.5, 0.5, -0.1, 0.9, 0.9]);
const batch = (over: Record<string, unknown> = {}) => ({
  schemaVersion: '1.0',
  eventId: 'evt-00000001',
  liveSessionId: SID,
  sessionGeneration: 1,
  streamEpoch: 1,
  sequenceNumber: 1,
  sentAt: 1234.5,
  frames: [
    { frameSequence: 0, captureTimestampMs: 100, frameWidth: 1280, frameHeight: 720, landmarks: lm() },
    { frameSequence: 1, captureTimestampMs: 133, frameWidth: 1280, frameHeight: 720, landmarks: null },
  ],
  ...over,
});

describe('LiveFrameBatch 런타임 검증', () => {
  it('정상 Batch 통과', () => {
    expect(validateLiveFrameBatch(batch()).ok).toBe(true);
  });

  it.each([
    ['알 수 없는 필드', { role: 'THERAPIST' }],
    ['patientId 주입', { patientId: SID }],
    ['schemaVersion 다름', { schemaVersion: '2.0' }],
    ['eventId 너무 짧음', { eventId: 'a' }],
    ['liveSessionId 형식', { liveSessionId: 'not-a-uuid' }],
    ['sequence 0', { sequenceNumber: 0 }],
    ['sequence 소수', { sequenceNumber: 1.5 }],
    ['generation NaN', { sessionGeneration: Number.NaN }],
    ['sentAt Infinity', { sentAt: Number.POSITIVE_INFINITY }],
    ['frames 비어 있음', { frames: [] }],
  ])('거부: %s', (_n, over) => {
    expect(validateLiveFrameBatch(batch(over)).ok).toBe(false);
  });

  it('프레임 수 상한(30) 초과 거부', () => {
    const frames = Array.from({ length: LIVE_LIMITS.maxFramesPerBatch + 1 }, (_, i) => ({ frameSequence: i, captureTimestampMs: i * 33, frameWidth: 640, frameHeight: 480, landmarks: null }));
    expect(validateLiveFrameBatch(batch({ frames })).ok).toBe(false);
    expect(validateLiveFrameBatch(batch({ frames: frames.slice(0, 30) })).ok).toBe(true);
  });

  it.each([
    ['Landmark 32개', (f: Record<string, unknown>) => (f.landmarks = lm().slice(0, 32))],
    ['Landmark NaN', (f: Record<string, unknown>) => ((f.landmarks as number[][])[5]![0] = Number.NaN)],
    ['visibility 1 초과', (f: Record<string, unknown>) => ((f.landmarks as number[][])[5]![3] = 1.5)],
    ['튜플 길이 4', (f: Record<string, unknown>) => ((f.landmarks as number[][])[5] = [0.5, 0.5, 0, 0.9])],
    ['이미지 필드 추가', (f: Record<string, unknown>) => (f.image = 'data:image/png;base64,AAAA')],
    ['frameWidth 0', (f: Record<string, unknown>) => (f.frameWidth = 0)],
  ])('프레임 거부: %s', (_n, mutate) => {
    const b = batch();
    mutate((b.frames as Record<string, unknown>[])[0]!);
    expect(validateLiveFrameBatch(b).ok).toBe(false);
  });

  it('Batch 내부 순서 역전·중복 Timestamp 거부', () => {
    const b = batch();
    (b.frames as Record<string, unknown>[])[1]!.captureTimestampMs = 100;
    expect(validateLiveFrameBatch(b).ok).toBe(false);
    const c = batch();
    (c.frames as Record<string, unknown>[])[1]!.frameSequence = 0;
    expect(validateLiveFrameBatch(c).ok).toBe(false);
  });

  it('객체가 아닌 입력 거부', () => {
    for (const v of [null, undefined, 1, 'x', [], [batch()]]) expect(validateLiveFrameBatch(v).ok).toBe(false);
  });
});

describe('제어 이벤트 검증', () => {
  const base = { schemaVersion: '1.0', eventId: 'evt-00000002', liveSessionId: SID };
  it('subscribe / acquire-writer / control / heartbeat', () => {
    expect(validateLiveSubscribe(base).ok).toBe(true);
    expect(validateLiveSubscribe({ ...base, knownStateVersion: 3 }).ok).toBe(true);
    expect(validateLiveSubscribe({ ...base, organizationId: SID }).ok).toBe(false);
    expect(validateLiveAcquireWriter({ ...base, takeover: true }).ok).toBe(true);
    expect(validateLiveAcquireWriter({ ...base, takeover: 'yes' }).ok).toBe(false);
    expect(validateLiveControl({ ...base, sessionGeneration: 2 }).ok).toBe(true);
    expect(validateLiveControl(base).ok).toBe(false);
    expect(validateLiveHeartbeat({ schemaVersion: '1.0', eventId: 'evt-00000003', clientTime: 1 }).ok).toBe(true);
    expect(validateLiveHeartbeat({ schemaVersion: '1.0', eventId: 'evt-00000003', clientTime: Number.NaN }).ok).toBe(false);
  });
});
