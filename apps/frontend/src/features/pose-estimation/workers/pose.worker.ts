/// <reference lib="webworker" />
/**
 * Pose 추론 Web Worker. 메인 스레드는 UI·카메라·렌더링, Worker는 모델 초기화·추론을 맡는다.
 * - WASM 로더는 importScripts로 불러온다(MediaPipe 동작) → 클래식 Worker + 비모듈 로더(vision_wasm_internal).
 * - GPU Delegate는 OffscreenCanvas로 시도하고 실패하면 CPU로 한 번 전환한다.
 * - 전달받은 ImageBitmap은 추론 직후 close()로 해제한다.
 */
import type { PoseLandmarker } from "@mediapipe/tasks-vision";
import { createPoseLandmarker } from "../engines/landmarker-factory";
import { PoseModelError } from "../services/model-loader";
import type { FromWorker, ToWorker } from "./pose-worker-protocol";

declare const self: DedicatedWorkerGlobalScope;
let landmarker: PoseLandmarker | null = null;

const post = (m: FromWorker) => self.postMessage(m);

self.onmessage = async (e: MessageEvent<ToWorker>) => {
  const msg = e.data;
  if (msg.type === "init") {
    try {
      const canvas = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(1, 1) : undefined;
      // MediaPipe 로더는 importScripts로 WASM 로더를 불러온다 → 비모듈(classic) 로더 사용
      const created = await createPoseLandmarker({ variant: msg.variant, preferGpu: msg.preferGpu, useModuleWasm: false, origin: msg.origin, canvas });
      landmarker = created.landmarker;
      post({
        type: "ready",
        info: {
          variant: msg.variant,
          delegate: created.delegate,
          modelChecksum: created.checksum,
          initMs: created.initMs,
          modelFetchMs: created.modelFetchMs,
          gpuFallbackReason: created.gpuFallbackReason,
        },
      });
    } catch (err) {
      post({ type: "error", code: err instanceof PoseModelError ? err.code : "MODEL_INIT_FAILED", message: err instanceof Error ? err.message : "init failed" });
    }
    return;
  }
  if (msg.type === "detect") {
    const { bitmap } = msg;
    try {
      if (!landmarker) throw new Error("NOT_READY");
      const t = performance.now();
      const r = landmarker.detectForVideo(bitmap, msg.timestampMs);
      post({ type: "result", id: msg.id, landmarks: r.landmarks, worldLandmarks: r.worldLandmarks, inferenceMs: performance.now() - t, timestampMs: msg.timestampMs });
    } catch (err) {
      post({ type: "error", id: msg.id, code: "INFERENCE_FAILED", message: err instanceof Error ? err.message.slice(0, 200) : "inference failed" });
    } finally {
      bitmap.close();
    }
    return;
  }
  if (msg.type === "close") {
    landmarker?.close();
    landmarker = null;
    self.close();
  }
};
