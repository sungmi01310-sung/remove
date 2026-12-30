import { create } from "zustand";
import type { LiveAnalysisSnapshot, LiveConnectionStatus, LiveFeedbackEvent, LiveMetricsEvent, LiveMotionState, LiveQuality, LiveRepetitionEvent } from "@remove/shared-types";
import { MOTION_STATE_LEVEL } from "./labels";

/** 그래프 표시 창(초)·최대 점 수 — 메모리 상한(오래된 점은 버린다) */
export const LIVE_WINDOW_SEC = 60;
const MAX_POINTS = 900;
const MAX_NET_POINTS = 240;

export interface LivePoint {
  t: number;
  raw: number | null;
  smoothed: number | null;
  velocity: number | null;
  quality: number | null;
  state: number;
  count: number;
}
export interface NetPoint {
  t: number;
  rtt: number | null;
  server: number | null;
  dropped: number;
}

interface LiveState {
  liveSessionId: string | null;
  role: "WRITER" | "MONITOR" | null;
  connection: LiveConnectionStatus;
  error: string | null;
  generation: number;
  snapshot: LiveAnalysisSnapshot | null;
  motionState: LiveMotionState;
  count: number;
  /** 최신 품질(Metric마다 갱신 — 구독 시점 Snapshot 값에 고정되지 않게) */
  quality: LiveQuality | null;
  series: LivePoint[];
  network: NetPoint[];
  feedback: LiveFeedbackEvent[];
  repetitions: LiveRepetitionEvent[];
  counters: { sentBatches: number; acceptedBatches: number; clientDroppedFrames: number; serverDroppedFrames: number; duplicateBatches: number };
  ended: boolean;
  reset: (liveSessionId: string | null, role: "WRITER" | "MONITOR" | null) => void;
  patch: (p: Partial<Omit<LiveState, "reset" | "patch" | "pushMetrics" | "pushNet" | "pushFeedback" | "pushRepetition" | "bump">>) => void;
  pushMetrics: (m: LiveMetricsEvent) => void;
  pushNet: (p: NetPoint) => void;
  pushFeedback: (f: LiveFeedbackEvent) => void;
  pushRepetition: (r: LiveRepetitionEvent) => void;
  bump: (k: keyof LiveState["counters"], n?: number) => void;
}

const initial = {
  liveSessionId: null,
  role: null,
  connection: "DISCONNECTED" as LiveConnectionStatus,
  error: null,
  generation: 0,
  snapshot: null,
  motionState: "UNINITIALIZED" as LiveMotionState,
  count: 0,
  quality: null as LiveQuality | null,
  series: [] as LivePoint[],
  network: [] as NetPoint[],
  feedback: [] as LiveFeedbackEvent[],
  repetitions: [] as LiveRepetitionEvent[],
  counters: { sentBatches: 0, acceptedBatches: 0, clientDroppedFrames: 0, serverDroppedFrames: 0, duplicateBatches: 0 },
  ended: false,
};

/**
 * 실시간 분석 화면 상태(메모리 전용 — persist 미사용, localStorage·IndexedDB에 의료 데이터를 저장하지 않는다).
 * Metric은 서버가 최대 5 Hz로 묶어 보내므로 React 갱신도 그 주기를 넘지 않는다.
 */
export const useLiveStore = create<LiveState>((set) => ({
  ...initial,
  reset: (liveSessionId, role) => set({ ...initial, liveSessionId, role }),
  patch: (p) => set(p),
  pushMetrics: (m) =>
    set((s) => {
      if (m.sessionGeneration < s.generation) return s; // 이전 세대(넘겨받기 전) 결과 무시
      const level = MOTION_STATE_LEVEL[m.motionState];
      const add = m.points.map((p) => ({ t: Math.round(p.t) / 1000, raw: p.raw, smoothed: p.smoothed, velocity: p.velocity, quality: p.quality, state: level, count: m.provisionalRepetitionCount }));
      let series = s.series.concat(add);
      const last = series.length ? series[series.length - 1]!.t : 0;
      // 세대·구간이 바뀌어 시간이 뒤로 가면 창을 새로 시작
      if (add.length && s.series.length && add[0]!.t < s.series[s.series.length - 1]!.t) series = add;
      series = series.filter((p) => p.t >= last - LIVE_WINDOW_SEC);
      if (series.length > MAX_POINTS) series = series.slice(-MAX_POINTS);
      return { series, motionState: m.motionState, count: m.provisionalRepetitionCount, quality: m.latestQuality, generation: Math.max(s.generation, m.sessionGeneration), counters: { ...s.counters, serverDroppedFrames: m.droppedFrameCount } };
    }),
  pushNet: (p) => set((s) => ({ network: s.network.concat(p).filter((x) => x.t >= p.t - LIVE_WINDOW_SEC).slice(-MAX_NET_POINTS) })),
  pushFeedback: (f) => set((s) => ({ feedback: [f, ...s.feedback].slice(0, 5) })),
  pushRepetition: (r) => set((s) => ({ repetitions: [...s.repetitions, r].slice(-50) })),
  bump: (k, n = 1) => set((s) => ({ counters: { ...s.counters, [k]: s.counters[k] + n } })),
}));
