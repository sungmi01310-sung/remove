import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { LIVE_NAMESPACE, type LiveAck, type LiveFrame } from '@remove/shared-types';
import { io, type Socket } from 'socket.io-client';
import { loadDemoDefinitions } from '../../prisma/seed-exercise-analysis.js';
import { ORIGIN } from '../auth/helpers.js';
import { as, createBody, grantAll, poseWorld, type Client, type TestApp } from '../pose/helpers.js';

export { as, createBody, grantAll, poseWorld, createPoseApp, setTestEnv, Client } from '../pose/helpers.js';
export type { TestApp, MemoryStorage } from '../pose/helpers.js';
export { ORIGIN };

export const LIVE_CONSENTS = ['CAMERA', 'AI_PROCESSING', 'LANDMARK_DATA_STORAGE', 'LIVE_REMOTE_ANALYSIS'] as const;
const ELBOW = loadDemoDefinitions().get('ELBOW_FLEXION_EXTENSION')!;

export async function listen(t: TestApp): Promise<string> {
  await t.app.listen(0, '127.0.0.1');
  const addr = t.app.getHttpServer().address() as AddressInfo;
  return `http://127.0.0.1:${addr.port}`;
}

/** 게시된 운동 + 데모 분석 정의(DEMO_ENGINEERING_CONFIG — 의료 기준 아님) */
export async function elbowExercise(t: TestApp, orgId: string, userId: string) {
  const code = `EX_LIVE_${randomUUID().slice(0, 8).toUpperCase()}`;
  const head = await t.prisma.exercise.create({ data: { organizationId: orgId, code, title: '팔꿈치 굽히기', category: 'STRENGTHENING', bodyRegion: 'ELBOW', status: 'PUBLISHED', latestPublishedVersion: 1 } });
  const tpl = await t.prisma.exerciseTemplate.create({
    data: { organizationId: orgId, exerciseId: head.id, createdByUserId: userId, exerciseCode: code, name: '팔꿈치 굽히기', category: 'STRENGTHENING', analysisType: 'REPETITION_COUNT', requiredLandmarks: [11, 13, 15], analysisConfig: {}, versionStatus: 'PUBLISHED', publishedAt: new Date() },
  });
  await t.prisma.exerciseAnalysisDefinition.create({
    data: { organizationId: orgId, exerciseTemplateId: tpl.id, exerciseType: 'ELBOW_FLEXION_EXTENSION', definitionVersion: '1.0.0', schemaVersion: '1.0', config: ELBOW.config as object, configurationHash: ELBOW.configurationHash, thresholdSource: 'DEMO_ENGINEERING_CONFIG' },
  });
  return tpl.id;
}

/** 진행 중 POSE_CAPTURE 기록(운동·측면 지정) → 실시간 세션 */
export async function liveSession(c: Client, templateId: string, patientId?: string) {
  const s = await c.post('/pose-sessions', createBody({ ...(patientId ? { patientId } : {}), captureView: 'LEFT_SIDE', exerciseTemplateId: templateId, analyzedBodySide: 'LEFT' }));
  if (s.status !== 201) throw new Error(`pose session ${s.status} ${JSON.stringify(s.body)}`);
  const motionSessionId = s.body.data.id as string;
  const l = await c.post('/live-analysis/sessions', { motionSessionId });
  if (l.status !== 200) throw new Error(`live session ${l.status} ${JSON.stringify(l.body)}`);
  return { motionSessionId, liveSessionId: l.body.data.id as string };
}

/** 발급된 Ticket(로그 유출 검사용) */
export const issuedTickets: string[] = [];

export async function ticket(c: Client): Promise<string> {
  const r = await c.post('/live-analysis/socket-ticket');
  if (r.status !== 200) throw new Error(`ticket ${r.status} ${JSON.stringify(r.body)}`);
  issuedTickets.push(r.body.data.ticket as string);
  return r.body.data.ticket as string;
}

export interface Connected {
  socket: Socket;
  events: Array<{ event: string; payload: unknown }>;
}

/** 실제 socket.io-client(WebSocket 전송만). Ticket은 auth로만 */
export function connect(base: string, opts: { ticket?: string; origin?: string | null; query?: Record<string, string> } = {}): Promise<Connected> {
  return new Promise((resolve, reject) => {
    const socket = io(`${base}${LIVE_NAMESPACE}`, {
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
      timeout: 5000,
      auth: opts.ticket ? { ticket: opts.ticket } : {},
      query: opts.query,
      extraHeaders: opts.origin === null ? {} : { Origin: opts.origin ?? ORIGIN },
    });
    const events: Connected['events'] = [];
    socket.onAny((event: string, payload: unknown) => events.push({ event, payload }));
    socket.once('connect', () => resolve({ socket, events }));
    socket.once('connect_error', (e: Error) => {
      socket.close();
      reject(e);
    });
  });
}

export async function connectAs(base: string, c: Client) {
  return connect(base, { ticket: await ticket(c) });
}

let n = 0;
export const evt = () => `evt-${Date.now().toString(36)}-${(n++).toString(36)}-${randomUUID().slice(0, 6)}`;

export function emit<T = unknown>(s: Socket, event: string, payload: unknown, timeoutMs = 5000): Promise<LiveAck<T>> {
  return s.timeout(timeoutMs).emitWithAck(event, payload) as Promise<LiveAck<T>>;
}

export async function subscribe(s: Socket, liveSessionId: string) {
  return emit<{ role: string; snapshot: { provisionalRepetitionCount: number; sessionGeneration: number; stateVersion: number } }>(s, 'live:subscribe', { schemaVersion: '1.0', eventId: evt(), liveSessionId });
}

export async function acquire(s: Socket, liveSessionId: string, takeover = false) {
  return emit<{ sessionGeneration: number; streamEpoch: number; nextSequenceNumber: number }>(s, 'live:acquire-writer', { schemaVersion: '1.0', eventId: evt(), liveSessionId, ...(takeover ? { takeover } : {}) });
}

export function batchPayload(liveSessionId: string, gen: number, epoch: number, seq: number, frames: LiveFrame[], eventId = evt()) {
  return { schemaVersion: '1.0', eventId, liveSessionId, sessionGeneration: gen, streamEpoch: epoch, sequenceNumber: seq, sentAt: performance.now(), frames };
}

/** Batch를 순서대로 보내고 ACK를 모은다 */
export async function stream(s: Socket, liveSessionId: string, gen: number, epoch: number, batches: LiveFrame[][], seq0 = 1, delayMs = 0) {
  const acks: LiveAck<{ acceptedFrames: number; gapBefore: number }>[] = [];
  for (let i = 0; i < batches.length; i++) {
    acks.push(await emit(s, 'live:frame-batch', batchPayload(liveSessionId, gen, epoch, seq0 + i, batches[i]!)));
    if (delayMs) await sleep(delayMs);
  }
  return acks;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function waitFor(cond: () => boolean | Promise<boolean>, timeoutMs = 5000, stepMs = 50) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await cond()) return true;
    await sleep(stepMs);
  }
  return false;
}

export async function setupLiveWorld(t: TestApp) {
  const W = await poseWorld(t);
  const p1 = await as(t, W.p1.email);
  const t1 = await as(t, W.t1.email);
  const t2 = await as(t, W.t2.email);
  const admin = await as(t, W.admin.email);
  await grantAll(p1, LIVE_CONSENTS);
  const templateId = await elbowExercise(t, W.o.id, W.t1.user.id);
  return { W, p1, t1, t2, admin, templateId };
}
