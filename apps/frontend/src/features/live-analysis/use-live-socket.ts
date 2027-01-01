"use client";

import { useCallback, useEffect, useRef } from "react";
import { io, type Socket } from "socket.io-client";
import {
  LIVE_CLIENT_EVENTS,
  LIVE_LIMITS,
  LIVE_NAMESPACE,
  LIVE_SERVER_EVENTS,
  type LiveAck,
  type LiveAnalysisSnapshot,
  type LiveBatchAckData,
  type LiveFeedbackEvent,
  type LiveFrame,
  type LiveMetricsEvent,
  type LiveRepetitionEvent,
  type LiveWriterGrant,
  type PoseFrameRecord,
} from "@remove/shared-types";
import { publicEnv } from "@/lib/env";
import { liveApi } from "./api";
import { useLiveStore } from "./live-store";

/** 전송 간격(최대 약 15 fps), Batch 크기·대기 시간, 응답 대기 중 Batch 상한(넘으면 오래된 프레임부터 버림) */
const MIN_FRAME_INTERVAL_MS = 66;
const BATCH_FRAMES = 5;
const BATCH_MAX_WAIT_MS = 400;
const MAX_INFLIGHT = 4;
const HEARTBEAT_MS = 4000;

let eventSeq = 0;
const eventId = () => `ev-${Date.now().toString(36)}-${(eventSeq++).toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/**
 * Socket 주소: API 주소의 Origin. production 빌드에서는 https(→ wss)만 허용한다(localhost 제외) — ws:// 평문 금지.
 */
export function liveSocketOrigin(): { origin: string | null; insecure: boolean } {
  if (!publicEnv.apiBaseUrl) return { origin: null, insecure: false };
  const u = new URL(publicEnv.apiBaseUrl);
  const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
  const insecure = process.env.NODE_ENV === "production" && u.protocol !== "https:" && !local;
  return { origin: u.origin, insecure };
}

export interface LiveWriterControls {
  /** 기록 패널이 프레임을 넘겨 준다(이 Hook이 샘플링·묶음·전송) */
  offer: (f: PoseFrameRecord) => void;
  pause: () => Promise<void>;
  resume: () => Promise<void>;
}

/**
 * 실시간 분석 Socket 연결(WRITER: 좌표 전송, MONITOR: 결과 구독).
 * - 인증: 연결·재연결마다 새 일회용 Ticket을 HTTP로 받아 auth로 전달(URL에 넣지 않음, 저장·출력하지 않음)
 * - 재연결: Socket.IO가 놓친 이벤트를 재전송하지 않으므로 다시 구독해 Snapshot으로 화면을 복원하고, Writer는 새 세대를 받는다
 * - 원본 영상·이미지는 보내지 않는다(좌표 숫자만)
 */
export function useLiveSocket(liveSessionId: string | null, mode: "WRITER" | "MONITOR"): LiveWriterControls {
  const socketRef = useRef<Socket | null>(null);
  const grantRef = useRef<{ gen: number; epoch: number; seq: number } | null>(null);
  const acquireRef = useRef<(() => Promise<void>) | null>(null);
  const bufRef = useRef<LiveFrame[]>([]);
  const lastSentTsRef = useRef(-Infinity);
  const inflightRef = useRef(0);
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startRef = useRef(0);

  const flush = useCallback(() => {
    if (flushTimerRef.current) {
      clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
    const s = socketRef.current;
    const g = grantRef.current;
    const store = useLiveStore.getState();
    if (!s?.connected || !g || !liveSessionId || bufRef.current.length === 0) return;
    if (inflightRef.current >= MAX_INFLIGHT) {
      // 클라이언트 Backpressure: 응답이 밀리면 오래된 프레임을 버린다(최신 우선)
      const over = bufRef.current.length - BATCH_FRAMES;
      if (over > 0) {
        bufRef.current.splice(0, over);
        store.bump("clientDroppedFrames", over);
      }
      return;
    }
    const frames = bufRef.current.splice(0, LIVE_LIMITS.maxFramesPerBatch);
    const payload = { schemaVersion: "1.0" as const, eventId: eventId(), liveSessionId, sessionGeneration: g.gen, streamEpoch: g.epoch, sequenceNumber: g.seq++, sentAt: performance.now(), frames };
    inflightRef.current += 1;
    store.bump("sentBatches");
    s.timeout(5000)
      .emitWithAck(LIVE_CLIENT_EVENTS.frameBatch, payload)
      .then((a: LiveAck<LiveBatchAckData>) => {
        const st = useLiveStore.getState();
        if (a.status === "ACCEPTED") {
          st.bump("acceptedBatches");
          if (st.error === "LIVE_STORE_UNAVAILABLE") st.patch({ error: null }); // 저장소가 돌아와 다시 받기 시작했다
        }
        if (a.status === "DUPLICATE") st.bump("duplicateBatches");
        if (a.data) st.pushNet({ t: (performance.now() - startRef.current) / 1000, rtt: Math.round((performance.now() - a.data.echoSentAt) * 10) / 10, server: a.data.serverProcessingMs, dropped: st.counters.clientDroppedFrames });
        if (a.status === "REJECTED") {
          if (a.errorCode === "WRITER_LEASE_EXPIRED" || a.errorCode === "WRITER_LEASE_REQUIRED") {
            grantRef.current = null;
            void acquireRef.current?.();
          } else if (a.errorCode === "RATE_LIMIT_EXCEEDED" || a.errorCode === "SERVER_PRESSURE") {
            st.bump("clientDroppedFrames", frames.length);
          } else if (a.errorCode) st.patch({ error: a.errorCode });
        }
      })
      .catch(() => useLiveStore.getState().patch({ connection: "STALE" }))
      .finally(() => {
        inflightRef.current -= 1;
      });
  }, [liveSessionId]);

  const offer = useCallback(
    (f: PoseFrameRecord) => {
      if (mode !== "WRITER" || !grantRef.current) return;
      if (f.relativeTimeMs - lastSentTsRef.current < MIN_FRAME_INTERVAL_MS) return;
      const last = bufRef.current[bufRef.current.length - 1];
      if (last && (f.frameIndex <= last.frameSequence || f.relativeTimeMs <= last.captureTimestampMs)) return;
      lastSentTsRef.current = f.relativeTimeMs;
      bufRef.current.push({ frameSequence: f.frameIndex, captureTimestampMs: f.relativeTimeMs, frameWidth: f.frameWidth, frameHeight: f.frameHeight, landmarks: f.normalized });
      if (bufRef.current.length >= BATCH_FRAMES) flush();
      else if (!flushTimerRef.current) flushTimerRef.current = setTimeout(flush, BATCH_MAX_WAIT_MS);
    },
    [flush, mode],
  );

  const control = useCallback(
    async (paused: boolean) => {
      const s = socketRef.current;
      const g = grantRef.current;
      if (!s || !g || !liveSessionId) return;
      bufRef.current = [];
      const a = (await s.timeout(5000).emitWithAck(paused ? LIVE_CLIENT_EVENTS.pause : LIVE_CLIENT_EVENTS.resume, { schemaVersion: "1.0", eventId: eventId(), liveSessionId, sessionGeneration: g.gen })) as LiveAck<{ streamEpoch: number; nextSequenceNumber: number }>;
      if (a.status === "OK" && a.data) {
        g.epoch = a.data.streamEpoch;
        g.seq = a.data.nextSequenceNumber;
        useLiveStore.getState().patch({ connection: paused ? "PAUSED" : "CONNECTED" });
      }
    },
    [liveSessionId],
  );

  useEffect(() => {
    const store = useLiveStore.getState();
    store.reset(liveSessionId, liveSessionId ? mode : null);
    if (!liveSessionId) return;
    const { origin, insecure } = liveSocketOrigin();
    if (!origin || insecure) {
      store.patch({ error: insecure ? "INSECURE_TRANSPORT" : "CONFIG_ERROR" });
      return;
    }
    startRef.current = performance.now();
    store.patch({ connection: "CONNECTING" });
    const socket = io(`${origin}${LIVE_NAMESPACE}`, {
      transports: ["websocket"],
      withCredentials: false,
      reconnection: true,
      reconnectionAttempts: 10,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
      // 연결·재연결마다 새 Ticket(재사용 불가)
      auth: (cb) => {
        liveApi.ticket().then(
          (t) => cb({ ticket: t.ticket }),
          () => cb({}),
        );
      },
    });
    socketRef.current = socket;
    const st = () => useLiveStore.getState();

    /** 측정 권한 요청. 인수(takeover)는 하지 않는다 — 다른 창이 갖고 있으면 그대로 두고 알린다 */
    let acquiring = false;
    const acquire = async () => {
      if (acquiring || !socket.connected) return;
      acquiring = true;
      try {
        const g = (await socket.timeout(5000).emitWithAck(LIVE_CLIENT_EVENTS.acquireWriter, { schemaVersion: "1.0", eventId: eventId(), liveSessionId })) as LiveAck<LiveWriterGrant>;
        if (g.status === "OK" && g.data) {
          grantRef.current = { gen: g.data.sessionGeneration, epoch: g.data.streamEpoch, seq: g.data.nextSequenceNumber };
          st().patch({ generation: g.data.sessionGeneration, error: null });
        } else st().patch({ error: g.errorCode ?? "WRITER_LEASE_HELD" });
      } catch {
        st().patch({ connection: "STALE" });
      } finally {
        acquiring = false;
      }
    };
    acquireRef.current = acquire;

    socket.on("connect", async () => {
      st().patch({ connection: "CONNECTED", error: null });
      grantRef.current = null;
      bufRef.current = [];
      const sub = (await socket.timeout(5000).emitWithAck(LIVE_CLIENT_EVENTS.subscribe, { schemaVersion: "1.0", eventId: eventId(), liveSessionId })) as LiveAck<{ role: "WRITER" | "MONITOR"; snapshot: LiveAnalysisSnapshot }>;
      if (sub.status !== "OK" || !sub.data) {
        st().patch({ error: sub.errorCode ?? "LIVE_SESSION_NOT_FOUND", connection: "DISCONNECTED" });
        socket.close();
        return;
      }
      st().patch({ snapshot: sub.data.snapshot, count: sub.data.snapshot.provisionalRepetitionCount, motionState: sub.data.snapshot.motionState, generation: sub.data.snapshot.sessionGeneration });
      if (mode === "WRITER") {
        await acquire();
      }
    });
    socket.on("disconnect", (reason) => {
      grantRef.current = null;
      st().patch({ connection: reason === "io server disconnect" || reason === "io client disconnect" ? "DISCONNECTED" : "RECONNECTING" });
    });
    socket.on("connect_error", (e: Error) => st().patch({ error: e.message, connection: socket.active ? "RECONNECTING" : "DISCONNECTED" }));
    socket.on(LIVE_SERVER_EVENTS.metrics, (m: LiveMetricsEvent) => st().pushMetrics(m));
    socket.on(LIVE_SERVER_EVENTS.feedback, (f: LiveFeedbackEvent) => st().pushFeedback(f));
    socket.on(LIVE_SERVER_EVENTS.repetition, (r: LiveRepetitionEvent) => st().pushRepetition(r));
    socket.on(LIVE_SERVER_EVENTS.sessionState, (e: { streamStatus: string; sessionGeneration: number }) => {
      if (e.streamStatus === "PAUSED") st().patch({ connection: "PAUSED" });
      if (e.sessionGeneration > st().generation && mode === "MONITOR") st().patch({ generation: e.sessionGeneration });
    });
    socket.on(LIVE_SERVER_EVENTS.sessionEnded, () => {
      st().patch({ ended: true, connection: "DISCONNECTED" });
      socket.close();
    });
    socket.on(LIVE_SERVER_EVENTS.accessRevoked, (e: { reason: string }) => {
      st().patch({ error: e.reason === "CONSENT_REVOKED" ? "LIVE_CONSENT_REVOKED" : "LIVE_ACCESS_REVOKED", connection: "DISCONNECTED" });
      socket.close();
    });
    socket.on(LIVE_SERVER_EVENTS.error, (e: { code: string }) => {
      if (e.code === "WRITER_LEASE_EXPIRED") {
        grantRef.current = null;
        if (mode === "WRITER") return void acquire();
      }
      st().patch({ error: e.code });
    });
    const hb = setInterval(() => {
      if (!socket.connected) return;
      socket
        .timeout(3000)
        .emitWithAck(LIVE_CLIENT_EVENTS.heartbeat, { schemaVersion: "1.0", eventId: eventId(), liveSessionId, clientTime: performance.now() })
        .then((a: LiveAck<{ echoClientTime: number }>) => {
          if (a.data && mode === "MONITOR") st().pushNet({ t: (performance.now() - startRef.current) / 1000, rtt: Math.round((performance.now() - a.data.echoClientTime) * 10) / 10, server: null, dropped: 0 });
        })
        .catch(() => st().patch({ connection: "STALE" }));
    }, HEARTBEAT_MS);
    return () => {
      clearInterval(hb);
      if (flushTimerRef.current) clearTimeout(flushTimerRef.current);
      bufRef.current = [];
      grantRef.current = null;
      acquireRef.current = null;
      socket.removeAllListeners();
      socket.close();
      socketRef.current = null;
    };
  }, [liveSessionId, mode]);

  return { offer, pause: () => control(true), resume: () => control(false) };
}
