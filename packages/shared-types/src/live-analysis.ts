/**
 * STEP 13 실시간 운동 분석 — Socket.IO 이벤트 계약·REST 모델·런타임 검증(클라이언트·서버 공용).
 *
 * - 네임스페이스 `/live-analysis`, WebSocket 전송만 사용(Polling Fallback 없음 — 다중 인스턴스 Sticky Session 불필요).
 * - 인증: 기존 HTTP(Cookie JWT + AuthSession + CSRF)로 일회용 Socket Ticket을 발급받아 `auth.ticket`으로 전달.
 *   Ticket은 URL·로그에 넣지 않는다. 재접속마다 새 Ticket.
 * - 결과 상태: PREVIEW(브라우저) / PROVISIONAL(서버 스트리밍) / FINAL_ANALYSIS_*(기록 종료 후 STEP 10 엔진) / THERAPIST_REVIEWED / PUBLISHED.
 * - 런타임 검증: 타입만으로 네트워크 입력을 믿지 않는다. 알 수 없는 필드·잘못된 Enum·NaN·Infinity·큰 배열을 거부한다.
 */
import type { Uuid } from './common.js';
import type { LiveFeedbackEvent, LiveMotionState, LiveQuality, LiveRepetitionEvent } from './live-engine.js';
import type { PoseLandmarkTuple } from './pose.js';

export const LIVE_NAMESPACE = '/live-analysis';
export const LIVE_SCHEMA_VERSION = '1.0';
export const LIVE_LIMITS = {
  maxFramesPerBatch: 30,
  maxPayloadBytes: 96 * 1024,
  landmarkCount: 33,
  maxEventIdLength: 64,
  maxFrameWidth: 16384,
} as const;

export const LIVE_CLIENT_EVENTS = {
  subscribe: 'live:subscribe',
  unsubscribe: 'live:unsubscribe',
  acquireWriter: 'live:acquire-writer',
  frameBatch: 'live:frame-batch',
  pause: 'live:pause',
  resume: 'live:resume',
  requestSnapshot: 'live:request-snapshot',
  heartbeat: 'live:heartbeat',
} as const;

export const LIVE_SERVER_EVENTS = {
  sessionState: 'live:session-state',
  snapshot: 'live:snapshot',
  metrics: 'live:metrics',
  feedback: 'live:feedback',
  repetition: 'live:repetition',
  quality: 'live:quality',
  serverPressure: 'live:server-pressure',
  sessionEnded: 'live:session-ended',
  accessRevoked: 'live:access-revoked',
  error: 'live:error',
  analysisJobStatus: 'live:analysis-job-status',
} as const;

export const LIVE_ERROR_CODES = [
  'SOCKET_AUTH_REQUIRED',
  'SOCKET_TICKET_EXPIRED',
  'SOCKET_TICKET_REUSED',
  'ORIGIN_NOT_ALLOWED',
  'LIVE_SESSION_NOT_FOUND',
  'LIVE_SESSION_NOT_ACTIVE',
  'LIVE_SESSION_EXPIRED',
  'LIVE_MONITORING_CONSENT_REQUIRED',
  'LIVE_CONSENT_REVOKED',
  'LIVE_ACCESS_REVOKED',
  'INVALID_EVENT_PAYLOAD',
  'INVALID_FRAME_BATCH',
  'INVALID_SEQUENCE_NUMBER',
  'STALE_STREAM_GENERATION',
  'WRITER_LEASE_REQUIRED',
  'WRITER_LEASE_EXPIRED',
  'WRITER_LEASE_HELD',
  'RATE_LIMIT_EXCEEDED',
  'SERVER_PRESSURE',
  'LIVE_STORE_UNAVAILABLE',
  'FINALIZATION_CONFLICT',
] as const;
export type LiveErrorCode = (typeof LIVE_ERROR_CODES)[number];

/** DB 기록 세션(LiveAnalysisSession.status) — Socket 연결 상태와 다른 Enum */
export const LIVE_SESSION_STATUSES = ['CREATED', 'ACTIVE', 'FINALIZING', 'COMPLETED', 'FAILED', 'EXPIRED', 'CANCELLED', 'CONSENT_REVOKED'] as const;
export type LiveSessionStatus = (typeof LIVE_SESSION_STATUSES)[number];
/** 실시간 스트림 상태(Redis/메모리 — 세션 런타임) */
export type LiveStreamStatus = 'READY' | 'STREAMING' | 'PAUSED' | 'DISCONNECTED' | 'ENDED';
/** 클라이언트 연결 표시 상태 */
export type LiveConnectionStatus = 'CONNECTING' | 'CONNECTED' | 'RECONNECTING' | 'DISCONNECTED' | 'STALE' | 'PAUSED' | 'EXPIRED';
export type LiveResultStage = 'PREVIEW' | 'PROVISIONAL' | 'FINAL_ANALYSIS_PENDING' | 'FINAL_ANALYSIS_COMPLETED' | 'THERAPIST_REVIEWED' | 'PUBLISHED';
export type LiveRole = 'WRITER' | 'MONITOR';

// ── 이벤트 Payload ───────────────────────────────────────────────────────────

export interface LiveFrame {
  frameSequence: number;
  /** 브라우저 monotonic 촬영 시각(performance.now 기준 ms) — 서버 Wall Clock과 비교하지 않는다 */
  captureTimestampMs: number;
  frameWidth: number;
  frameHeight: number;
  /** 33개 [x, y, z, visibility, presence] 또는 미검출 null. 이미지·영상은 보내지 않는다 */
  landmarks: PoseLandmarkTuple[] | null;
}

export interface LiveFrameBatch {
  schemaVersion: '1.0';
  eventId: string;
  liveSessionId: Uuid;
  sessionGeneration: number;
  streamEpoch: number;
  sequenceNumber: number;
  /** 클라이언트 monotonic 전송 시각(같은 Clock으로 RTT를 계산하기 위해 ACK에 되돌려 줌) */
  sentAt: number;
  frames: LiveFrame[];
}

export interface LiveSubscribeRequest {
  schemaVersion: '1.0';
  eventId: string;
  liveSessionId: Uuid;
  knownStateVersion?: number;
}
export interface LiveAcquireWriterRequest {
  schemaVersion: '1.0';
  eventId: string;
  liveSessionId: Uuid;
  /** 같은 사용자의 다른 탭에서 Writer를 명시적으로 넘겨받을 때 */
  takeover?: boolean;
}
export interface LiveControlRequest {
  schemaVersion: '1.0';
  eventId: string;
  liveSessionId: Uuid;
  sessionGeneration: number;
}
export interface LiveSnapshotRequest {
  schemaVersion: '1.0';
  eventId: string;
  liveSessionId: Uuid;
}
export interface LiveHeartbeat {
  schemaVersion: '1.0';
  eventId: string;
  liveSessionId?: Uuid;
  clientTime: number;
}

export interface LiveAck<T = Record<string, never>> {
  eventId: string;
  status: 'OK' | 'ACCEPTED' | 'DUPLICATE' | 'REJECTED';
  errorCode: LiveErrorCode | null;
  serverStateVersion: number | null;
  data: T | null;
}

export interface LiveWriterGrant {
  sessionGeneration: number;
  streamEpoch: number;
  leaseExpiresInMs: number;
  nextSequenceNumber: number;
}
export interface LiveBatchAckData {
  acceptedSequence: number;
  acceptedFrames: number;
  droppedFrames: number;
  gapBefore: number;
  echoSentAt: number;
  serverProcessingMs: number;
  pressure: boolean;
}

export interface LiveAnalysisSnapshot {
  liveSessionId: Uuid;
  sessionGeneration: number;
  stateVersion: number;
  streamStatus: LiveStreamStatus;
  resultStage: LiveResultStage;
  engineVersion: string;
  exerciseType: string;
  analyzedBodySide: 'LEFT' | 'RIGHT';
  primaryMetric: string;
  motionState: LiveMotionState;
  provisionalRepetitionCount: number;
  latestJointAngle: { raw: number | null; smoothed: number | null; unit: 'DEGREE' };
  latestAngularVelocity: { raw: number | null; smoothed: number | null; unit: 'DEGREE_PER_SECOND' };
  observedMovementRange: { minAngle: number | null; maxAngle: number | null; unit: 'DEGREE' };
  configuredRange: { lower: number; upper: number; thresholdSource: string };
  latestQuality: LiveQuality;
  observedFrameCount: number;
  acceptedFrameCount: number;
  droppedFrameCount: number;
  duplicateBatchCount: number;
  missingSequenceCount: number;
  lastCaptureTimestampMs: number | null;
  writerConnected: boolean;
  updatedAt: string;
}

/** 치료사 화면용 최소 Metric(원본 Landmark 미포함) */
export interface LiveMetricsEvent {
  liveSessionId: Uuid;
  stateVersion: number;
  sessionGeneration: number;
  points: Array<{ t: number; segmentId: number; raw: number | null; smoothed: number | null; velocity: number | null; quality: number | null }>;
  motionState: LiveMotionState;
  provisionalRepetitionCount: number;
  latestQuality: LiveQuality;
  droppedFrameCount: number;
  serverProcessingMs: number;
}

export interface LiveSessionStateEvent {
  liveSessionId: Uuid;
  status: LiveSessionStatus;
  streamStatus: LiveStreamStatus;
  sessionGeneration: number;
  stateVersion: number;
  reason: string | null;
}

export interface LiveAccessRevokedEvent {
  liveSessionId: Uuid | null;
  reason: 'CONSENT_REVOKED' | 'SESSION_REVOKED' | 'ASSIGNMENT_ENDED' | 'MEMBERSHIP_CHANGED' | 'AUTH_EXPIRED' | 'SESSION_ENDED';
}

export interface ServerToClientEvents {
  'live:session-state': (e: LiveSessionStateEvent) => void;
  'live:snapshot': (e: LiveAnalysisSnapshot) => void;
  'live:metrics': (e: LiveMetricsEvent) => void;
  'live:feedback': (e: LiveFeedbackEvent & { liveSessionId: Uuid }) => void;
  'live:repetition': (e: LiveRepetitionEvent & { liveSessionId: Uuid; provisional: true }) => void;
  'live:quality': (e: LiveQuality & { liveSessionId: Uuid }) => void;
  'live:server-pressure': (e: { liveSessionId: Uuid; queueDepth: number; droppedFrames: number }) => void;
  'live:session-ended': (e: { liveSessionId: Uuid; status: LiveSessionStatus }) => void;
  'live:access-revoked': (e: LiveAccessRevokedEvent) => void;
  'live:error': (e: { code: LiveErrorCode; message: string }) => void;
  'live:analysis-job-status': (e: { liveSessionId: Uuid; aiJobId: Uuid; status: string }) => void;
}

export interface ClientToServerEvents {
  'live:subscribe': (e: LiveSubscribeRequest, ack: (a: LiveAck<{ role: LiveRole; snapshot: LiveAnalysisSnapshot }>) => void) => void;
  'live:unsubscribe': (e: LiveSnapshotRequest, ack: (a: LiveAck) => void) => void;
  'live:acquire-writer': (e: LiveAcquireWriterRequest, ack: (a: LiveAck<LiveWriterGrant>) => void) => void;
  'live:frame-batch': (e: LiveFrameBatch, ack: (a: LiveAck<LiveBatchAckData>) => void) => void;
  'live:pause': (e: LiveControlRequest, ack: (a: LiveAck) => void) => void;
  'live:resume': (e: LiveControlRequest, ack: (a: LiveAck) => void) => void;
  'live:request-snapshot': (e: LiveSnapshotRequest, ack: (a: LiveAck<LiveAnalysisSnapshot>) => void) => void;
  'live:heartbeat': (e: LiveHeartbeat, ack: (a: LiveAck<{ echoClientTime: number; serverStateVersion: number | null }>) => void) => void;
}

// ── REST 모델 ───────────────────────────────────────────────────────────────

export interface LiveSocketTicket {
  ticket: string;
  expiresInMs: number;
  namespace: string;
  transports: ['websocket'];
}

export interface CreateLiveSessionRequest {
  motionSessionId: Uuid;
}

export interface LiveSessionView {
  id: Uuid;
  motionSessionId: Uuid;
  patientId: Uuid;
  status: LiveSessionStatus;
  exerciseType: string;
  analyzedBodySide: 'LEFT' | 'RIGHT';
  captureView: string;
  definitionVersion: string;
  engineVersion: string;
  sessionGeneration: number;
  therapistMonitoringAllowed: boolean;
  startedAt: string | null;
  endedAt: string | null;
  createdAt: string;
}

export interface LiveSessionSummary extends LiveSessionView {
  provisional: {
    /** AI 처리 동의가 없으면 각도와 함께 null */
    repetitionCount: number | null;
    minAngle: number | null;
    maxAngle: number | null;
    observedFrameCount: number;
    acceptedFrameCount: number;
    droppedFrameCount: number;
    duplicateBatchCount: number;
    missingSequenceCount: number;
  };
  final: {
    stage: LiveResultStage;
    aiJobId: Uuid | null;
    aiJobStatus: string | null;
    analysisResultId: Uuid | null;
    repetitionCount: number | null;
    minAngle: number | null;
    maxAngle: number | null;
    qualityStatus: string | null;
    algorithmVersion: string | null;
  };
  differenceNotes: string[];
}

export interface StopLiveSessionRequest {
  /** 담당 치료사가 기록 종료와 함께 확정 분석(STEP 10 MOTION_ANALYSIS)을 요청 */
  requestFinalAnalysis?: boolean;
}

// ── 런타임 검증 ─────────────────────────────────────────────────────────────

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; reason: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EVENT_ID_RE = /^[A-Za-z0-9._:-]{8,64}$/;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const int = (v: unknown, min: number, max: number): v is number => finite(v) && Number.isInteger(v) && v >= min && v <= max;
const onlyKeys = (o: Record<string, unknown>, required: readonly string[], optional: readonly string[] = []) => {
  const allowed = new Set([...required, ...optional]);
  return Object.keys(o).every((k) => allowed.has(k)) && required.every((k) => k in o);
};
const fail = <T>(reason: string): ValidationResult<T> => ({ ok: false, reason });

function baseEnvelope(o: unknown, required: readonly string[], optional: readonly string[] = []): string | null {
  if (!isObj(o)) return 'NOT_OBJECT';
  if (!onlyKeys(o, required, optional)) return 'UNKNOWN_OR_MISSING_FIELD';
  if (o.schemaVersion !== LIVE_SCHEMA_VERSION) return 'SCHEMA_VERSION';
  if (typeof o.eventId !== 'string' || !EVENT_ID_RE.test(o.eventId)) return 'EVENT_ID';
  if ('liveSessionId' in o && (typeof o.liveSessionId !== 'string' || !UUID_RE.test(o.liveSessionId))) return 'LIVE_SESSION_ID';
  return null;
}

function validTuple(t: unknown): boolean {
  if (!Array.isArray(t) || t.length !== 5) return false;
  const [x, y, z, v, p] = t;
  if (!finite(x) || !finite(y) || !finite(z)) return false;
  if (Math.abs(x) > 10 || Math.abs(y) > 10 || Math.abs(z) > 10) return false;
  for (const s of [v, p]) if (s !== null && (!finite(s) || s < 0 || s > 1)) return false;
  return true;
}

export function validateLiveFrameBatch(o: unknown): ValidationResult<LiveFrameBatch> {
  const e = baseEnvelope(o, ['schemaVersion', 'eventId', 'liveSessionId', 'sessionGeneration', 'streamEpoch', 'sequenceNumber', 'sentAt', 'frames']);
  if (e) return fail(e);
  const b = o as Record<string, unknown>;
  if (!int(b.sessionGeneration, 1, 1_000_000) || !int(b.streamEpoch, 1, 1_000_000) || !int(b.sequenceNumber, 1, 100_000_000)) return fail('SEQUENCE_FIELDS');
  if (!finite(b.sentAt) || b.sentAt < 0) return fail('SENT_AT');
  if (!Array.isArray(b.frames) || b.frames.length < 1 || b.frames.length > LIVE_LIMITS.maxFramesPerBatch) return fail('FRAME_COUNT');
  let prevSeq = -1;
  let prevT = -Infinity;
  for (const f of b.frames as unknown[]) {
    if (!isObj(f) || !onlyKeys(f, ['frameSequence', 'captureTimestampMs', 'frameWidth', 'frameHeight', 'landmarks'])) return fail('FRAME_SHAPE');
    if (!int(f.frameSequence, 0, 1_000_000_000) || (f.frameSequence as number) <= prevSeq) return fail('FRAME_SEQUENCE');
    if (!finite(f.captureTimestampMs) || f.captureTimestampMs < 0 || f.captureTimestampMs <= prevT) return fail('FRAME_TIMESTAMP');
    if (!int(f.frameWidth, 1, LIVE_LIMITS.maxFrameWidth) || !int(f.frameHeight, 1, LIVE_LIMITS.maxFrameWidth)) return fail('FRAME_SIZE');
    if (f.landmarks !== null) {
      if (!Array.isArray(f.landmarks) || f.landmarks.length !== LIVE_LIMITS.landmarkCount || !f.landmarks.every(validTuple)) return fail('LANDMARKS');
    }
    prevSeq = f.frameSequence as number;
    prevT = f.captureTimestampMs as number;
  }
  return { ok: true, value: o as LiveFrameBatch };
}

export function validateLiveSubscribe(o: unknown): ValidationResult<LiveSubscribeRequest> {
  const e = baseEnvelope(o, ['schemaVersion', 'eventId', 'liveSessionId'], ['knownStateVersion']);
  if (e) return fail(e);
  const r = o as Record<string, unknown>;
  if ('knownStateVersion' in r && !int(r.knownStateVersion, 0, Number.MAX_SAFE_INTEGER)) return fail('STATE_VERSION');
  return { ok: true, value: o as LiveSubscribeRequest };
}

export function validateLiveAcquireWriter(o: unknown): ValidationResult<LiveAcquireWriterRequest> {
  const e = baseEnvelope(o, ['schemaVersion', 'eventId', 'liveSessionId'], ['takeover']);
  if (e) return fail(e);
  const r = o as Record<string, unknown>;
  if ('takeover' in r && typeof r.takeover !== 'boolean') return fail('TAKEOVER');
  return { ok: true, value: o as LiveAcquireWriterRequest };
}

export function validateLiveControl(o: unknown): ValidationResult<LiveControlRequest> {
  const e = baseEnvelope(o, ['schemaVersion', 'eventId', 'liveSessionId', 'sessionGeneration']);
  if (e) return fail(e);
  if (!int((o as Record<string, unknown>).sessionGeneration, 1, 1_000_000)) return fail('GENERATION');
  return { ok: true, value: o as LiveControlRequest };
}

export function validateLiveSnapshotRequest(o: unknown): ValidationResult<LiveSnapshotRequest> {
  const e = baseEnvelope(o, ['schemaVersion', 'eventId', 'liveSessionId']);
  return e ? fail(e) : { ok: true, value: o as LiveSnapshotRequest };
}

export function validateLiveHeartbeat(o: unknown): ValidationResult<LiveHeartbeat> {
  const e = baseEnvelope(o, ['schemaVersion', 'eventId', 'clientTime'], ['liveSessionId']);
  if (e) return fail(e);
  if (!finite((o as Record<string, unknown>).clientTime)) return fail('CLIENT_TIME');
  return { ok: true, value: o as LiveHeartbeat };
}
