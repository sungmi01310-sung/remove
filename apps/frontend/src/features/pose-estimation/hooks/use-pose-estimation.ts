"use client";

/**
 * 실시간 Pose 추론 Hook — 모델 수명주기 + 프레임 루프 + 렌더링 + 성능 집계.
 * - 실행 경로: Worker(GPU→CPU) 우선, Worker를 쓸 수 없거나 초기화가 실패하면 메인 스레드(GPU→CPU, 추론 FPS 제한).
 * - 프레임마다 React State를 바꾸지 않는다: 최신 결과·지표는 ref에 두고 UI는 제한된 주기로 읽는다.
 * - 모델이 준비되지 않으면 아무 좌표도 만들지 않는다(가짜 Skeleton 없음).
 * - 언마운트·정지 시 rVFC/rAF 취소, 엔진 close(Worker terminate). 초기화 중 언마운트되면 늦게 생긴 모델도 해제.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { PoseFrameRecord, PoseLandmarkTuple, PoseModelVariant, PoseTrackingState } from "@remove/shared-types";
import { POSE_SCHEDULER_CONFIG } from "../constants/pose-config";
import { MainThreadPoseEngine } from "../engines/main-thread-pose-engine";
import type { PoseEngine, PoseEngineInfo } from "../engines/pose-engine.interface";
import { WorkerPoseEngine, workerSupported } from "../engines/worker-pose-engine";
import { FrameScheduler } from "../services/frame-scheduler";
import { PoseModelError } from "../services/model-loader";
import { assessQuality, smoothForDisplay, toTuples } from "../utils/landmark-processing";
import { canvasBufferSize, type ObjectFit } from "../utils/coordinate-transform";
import { renderSkeleton } from "../utils/skeleton-renderer";

export type ModelState = "NOT_LOADED" | "LOADING" | "READY" | "ERROR";

export interface LiveFrame {
  frame: PoseFrameRecord;
  tracking: PoseTrackingState;
  visibleCount: number;
  /** 화면에 표시한 값(EMA 적용) — 원본은 frame.normalized */
  display: PoseLandmarkTuple[] | null;
}

export interface PerfSnapshot {
  inputFps: number;
  inferenceFps: number;
  renderFps: number;
  avgInferenceMs: number;
  p95InferenceMs: number;
  droppedBusy: number;
  skippedDuplicate: number;
  throttled: number;
  inferredFrames: number;
  detectedFrames: number;
  firstInferenceMs: number | null;
}

const p95 = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil(0.95 * s.length) - 1)]!;
};

type VideoWithRvfc = HTMLVideoElement & {
  requestVideoFrameCallback?: (cb: (now: number, meta: { mediaTime: number; presentedFrames: number }) => void) => number;
  cancelVideoFrameCallback?: (h: number) => void;
};

export function usePoseEstimation(
  videoRef: RefObject<HTMLVideoElement | null>,
  canvasRef: RefObject<HTMLCanvasElement | null>,
  opts: { mirrored: boolean; fit: ObjectFit; showSkeleton: boolean; showPoints: boolean; highlight?: readonly number[]; smoothing: number; onFrame?: (f: PoseFrameRecord) => void },
) {
  const [modelState, setModelState] = useState<ModelState>("NOT_LOADED");
  const [engineInfo, setEngineInfo] = useState<PoseEngineInfo | null>(null);
  const [modelError, setModelError] = useState<{ code: string; message: string } | null>(null);
  const [running, setRunning] = useState(false);

  const engineRef = useRef<PoseEngine | null>(null);
  const schedulerRef = useRef(new FrameScheduler(POSE_SCHEDULER_CONFIG.workerMaxFps));
  const latestRef = useRef<LiveFrame | null>(null);
  const displayRef = useRef<PoseLandmarkTuple[] | null>(null);
  const optsRef = useRef(opts);
  useLayoutEffect(() => {
    optsRef.current = opts;
  });
  const loopRef = useRef<{ handle: number | null; kind: "rvfc" | "raf" | null }>({ handle: null, kind: null });
  const startRef = useRef(0);
  const frameIndexRef = useRef(0);
  const perfRef = useRef({ durations: [] as number[], inputTimes: [] as number[], inferTimes: [] as number[], renderTimes: [] as number[], detected: 0, firstInferenceMs: null as number | null, loadEndAt: 0 });
  const loadingRef = useRef<Promise<PoseEngineInfo> | null>(null);

  const disposeEngine = useCallback(() => {
    engineRef.current?.close();
    engineRef.current = null;
    loadingRef.current = null;
  }, []);

  /** 모델 로드(같은 화면에서 이미 로드 중·완료면 재사용). Worker 실패 시 메인 스레드로 1회 전환 */
  const loadModel = useCallback(
    async (variant: PoseModelVariant, preferGpu = true, forceMainThread = false): Promise<PoseEngineInfo | null> => {
      if (loadingRef.current) return loadingRef.current.catch(() => null);
      setModelState("LOADING");
      setModelError(null);
      const attempt = async (): Promise<PoseEngineInfo> => {
        let workerFailure: string | null = null;
        if (!forceMainThread && workerSupported()) {
          const w = new WorkerPoseEngine();
          engineRef.current = w;
          try {
            const info = await w.init(variant, preferGpu);
            schedulerRef.current.setMaxFps(POSE_SCHEDULER_CONFIG.workerMaxFps);
            return info;
          } catch (e) {
            w.close();
            engineRef.current = null;
            // 모델 파일 자체 문제(없음·체크섬 불일치)는 메인 스레드로 바꿔도 해결되지 않는다
            if (e instanceof PoseModelError && (e.code === "MODEL_NOT_FOUND" || e.code === "MODEL_CHECKSUM_MISMATCH")) throw e;
            workerFailure = e instanceof Error ? e.message : "worker failed";
          }
        }
        const m = new MainThreadPoseEngine();
        engineRef.current = m;
        const info = await m.init(variant, preferGpu);
        schedulerRef.current.setMaxFps(POSE_SCHEDULER_CONFIG.mainThreadMaxFps);
        return workerFailure ? { ...info, gpuFallbackReason: [info.gpuFallbackReason, `Worker 미사용: ${workerFailure}`].filter(Boolean).join(" / ") } : info;
      };
      const p = attempt();
      loadingRef.current = p;
      try {
        const info = await p;
        perfRef.current.loadEndAt = performance.now();
        setEngineInfo(info);
        setModelState("READY");
        return info;
      } catch (e) {
        disposeEngine();
        const code = e instanceof PoseModelError ? e.code : "MODEL_INIT_FAILED";
        if (e instanceof Error && e.message === "ENGINE_CLOSED") return null;
        setModelError({ code, message: e instanceof Error ? e.message : "AI 모델을 초기화하지 못했습니다." });
        setModelState("ERROR");
        return null;
      }
    },
    [disposeEngine],
  );

  const stopLoop = useCallback(() => {
    const v = videoRef.current as VideoWithRvfc | null;
    const { handle, kind } = loopRef.current;
    if (handle !== null) {
      if (kind === "rvfc" && v?.cancelVideoFrameCallback) v.cancelVideoFrameCallback(handle);
      if (kind === "raf") cancelAnimationFrame(handle);
    }
    loopRef.current = { handle: null, kind: null };
    schedulerRef.current.reset();
    setRunning(false);
    const c = canvasRef.current;
    c?.getContext("2d")?.clearRect(0, 0, c.width, c.height);
    latestRef.current = null;
    displayRef.current = null;
  }, [canvasRef, videoRef]);

  const processFrame = useCallback(
    async (mediaTimeMs: number | null) => {
      const v = videoRef.current;
      const engine = engineRef.current;
      const sched = schedulerRef.current;
      if (!v || !engine || v.readyState < 2 || v.videoWidth === 0) return;
      const now = performance.now();
      perfRef.current.inputTimes.push(now);
      const token = sched.offer(mediaTimeMs, now);
      if (token === null) return;
      const ts = sched.nextTimestamp(now);
      let raw;
      try {
        raw = await engine.detect(v, ts);
      } catch {
        sched.complete(-1);
        return;
      }
      if (!sched.complete(token) || !raw) return; // 정지·전환 후 늦게 도착한 결과
      const p = perfRef.current;
      const done = performance.now();
      if (p.firstInferenceMs === null) p.firstInferenceMs = done - p.loadEndAt;
      p.durations.push(raw.inferenceMs);
      if (p.durations.length > 600) p.durations.shift();
      p.inferTimes.push(done);
      const detectedPoseCount = raw.landmarks.length;
      const normalized = toTuples(raw.landmarks[0]);
      const world = toTuples(raw.worldLandmarks[0]);
      const q = assessQuality(normalized, detectedPoseCount, raw.landmarks[0]?.length);
      if (detectedPoseCount > 0 && normalized) p.detected++;
      const frame: PoseFrameRecord = {
        frameIndex: frameIndexRef.current++,
        relativeTimeMs: Math.round((now - startRef.current) * 10) / 10,
        sourceMediaTimeMs: mediaTimeMs === null ? null : Math.round(mediaTimeMs * 10) / 10,
        inferenceDurationMs: Math.round(raw.inferenceMs * 100) / 100,
        frameWidth: v.videoWidth,
        frameHeight: v.videoHeight,
        detectedPoseCount,
        normalized,
        world,
        qualityFlags: q.flags,
      };
      const o = optsRef.current;
      displayRef.current = smoothForDisplay(displayRef.current, normalized, o.smoothing);
      latestRef.current = { frame, tracking: q.tracking, visibleCount: q.visibleCount, display: displayRef.current };
      const c = canvasRef.current;
      if (c) {
        const boxW = c.clientWidth;
        const boxH = c.clientHeight;
        const dpr = window.devicePixelRatio || 1;
        const size = canvasBufferSize(boxW, boxH, dpr);
        if (c.width !== size.width || c.height !== size.height) {
          c.width = size.width;
          c.height = size.height;
        }
        const ctx = c.getContext("2d");
        if (ctx) {
          renderSkeleton(ctx, displayRef.current, { videoWidth: v.videoWidth, videoHeight: v.videoHeight, boxWidth: boxW, boxHeight: boxH, fit: o.fit, mirrored: o.mirrored, dpr, showSkeleton: o.showSkeleton, showPoints: o.showPoints, highlight: o.highlight });
          p.renderTimes.push(performance.now());
        }
      }
      o.onFrame?.(frame);
    },
    [canvasRef, videoRef],
  );

  const startLoop = useCallback(() => {
    const v = videoRef.current as VideoWithRvfc | null;
    if (!v || !engineRef.current || loopRef.current.handle !== null) return;
    startRef.current = performance.now();
    frameIndexRef.current = 0;
    setRunning(true);
    if (v.requestVideoFrameCallback) {
      const tick = (_now: number, meta: { mediaTime: number }) => {
        void processFrame(meta.mediaTime * 1000);
        loopRef.current = { handle: v.requestVideoFrameCallback!(tick), kind: "rvfc" };
      };
      loopRef.current = { handle: v.requestVideoFrameCallback(tick), kind: "rvfc" };
    } else {
      // Fallback: rAF + 영상 시간 변화 확인(같은 프레임 중복 추론 방지)
      const tick = () => {
        void processFrame(v.currentTime * 1000);
        loopRef.current = { handle: requestAnimationFrame(tick), kind: "raf" };
      };
      loopRef.current = { handle: requestAnimationFrame(tick), kind: "raf" };
    }
  }, [processFrame, videoRef]);

  /** 카메라 전환 등: 추적 연속성이 끊기므로 진행 중 결과를 무효화 */
  const resetTracking = useCallback(() => {
    schedulerRef.current.reset();
    displayRef.current = null;
  }, []);

  const perfSnapshot = useCallback((): PerfSnapshot => {
    const p = perfRef.current;
    const now = performance.now();
    const win = (xs: number[]) => {
      while (xs.length && now - xs[0]! > 1000) xs.shift();
      return xs.length;
    };
    const s = schedulerRef.current.stats;
    const recent = p.durations.slice(-120);
    return {
      inputFps: win(p.inputTimes),
      inferenceFps: win(p.inferTimes),
      renderFps: win(p.renderTimes),
      avgInferenceMs: recent.length ? recent.reduce((a, b) => a + b, 0) / recent.length : 0,
      p95InferenceMs: p95(recent),
      droppedBusy: s.droppedBusy,
      skippedDuplicate: s.skippedDuplicate,
      throttled: s.throttled,
      inferredFrames: s.inferredFrames,
      detectedFrames: p.detected,
      firstInferenceMs: p.firstInferenceMs,
    };
  }, []);

  const allDurations = useCallback(() => [...perfRef.current.durations], []);

  useEffect(
    () => () => {
      stopLoop();
      disposeEngine();
    },
    [disposeEngine, stopLoop],
  );

  return { modelState, modelError, engineInfo, running, loadModel, startLoop, stopLoop, disposeEngine, resetTracking, latestRef, perfSnapshot, allDurations };
}
