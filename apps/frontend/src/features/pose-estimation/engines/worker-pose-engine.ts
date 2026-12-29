/**
 * Web Worker 기반 추론 엔진. 영상 프레임을 ImageBitmap으로 만들어 소유권을 Worker로 넘긴다(Transferable).
 * 한 번에 1프레임만 처리 중일 수 있으며(Backpressure는 FrameScheduler가 담당), 닫힌 뒤 도착한 결과는 버린다.
 */
import type { PoseModelVariant } from "@remove/shared-types";
import { PoseModelError } from "../services/model-loader";
import type { FromWorker, ToWorker } from "../workers/pose-worker-protocol";
import type { PoseEngine, PoseEngineInfo, RawPoseResult } from "./pose-engine.interface";

export function workerSupported(): boolean {
  return typeof Worker !== "undefined" && typeof createImageBitmap === "function" && typeof OffscreenCanvas !== "undefined";
}

export class WorkerPoseEngine implements PoseEngine {
  info: PoseEngineInfo | null = null;
  private worker: Worker | null = null;
  private seq = 0;
  private pending = new Map<number, { resolve: (r: RawPoseResult | null) => void; reject: (e: Error) => void }>();
  private closed = false;

  init(variant: PoseModelVariant, preferGpu: boolean): Promise<PoseEngineInfo> {
    return new Promise((resolve, reject) => {
      let worker: Worker;
      try {
        worker = new Worker(new URL("../workers/pose.worker.ts", import.meta.url), { type: "classic", name: "pose-worker" });
      } catch (e) {
        reject(new PoseModelError("MODEL_INIT_FAILED", `Worker를 시작하지 못했습니다. ${e instanceof Error ? e.message : ""}`));
        return;
      }
      this.worker = worker;
      worker.onerror = (ev) => {
        const err = new PoseModelError("MODEL_INIT_FAILED", `Worker 오류: ${ev.message || "unknown"}`);
        if (!this.info) reject(err);
        this.failAll(err);
      };
      worker.onmessage = (ev: MessageEvent<FromWorker>) => {
        const m = ev.data;
        if (m.type === "ready") {
          if (this.closed) return;
          this.info = { ...m.info, executionPath: "WORKER" };
          resolve(this.info);
        } else if (m.type === "result") {
          const p = this.pending.get(m.id);
          this.pending.delete(m.id);
          p?.resolve(this.closed ? null : { landmarks: m.landmarks, worldLandmarks: m.worldLandmarks, inferenceMs: m.inferenceMs, timestampMs: m.timestampMs });
        } else if (m.type === "error") {
          if (m.id === undefined) {
            reject(new PoseModelError(m.code as PoseModelError["code"], m.message));
          } else {
            const p = this.pending.get(m.id);
            this.pending.delete(m.id);
            p?.reject(new Error(m.message));
          }
        }
      };
      const msg: ToWorker = { type: "init", variant, preferGpu, origin: self.location.origin };
      worker.postMessage(msg);
    });
  }

  async detect(video: HTMLVideoElement, timestampMs: number): Promise<RawPoseResult | null> {
    if (!this.worker || this.closed) return null;
    const bitmap = await createImageBitmap(video);
    if (!this.worker || this.closed) {
      bitmap.close();
      return null;
    }
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      const msg: ToWorker = { type: "detect", id, bitmap, timestampMs };
      this.worker!.postMessage(msg, [bitmap]);
    });
  }

  private failAll(err: Error) {
    for (const p of this.pending.values()) p.reject(err);
    this.pending.clear();
  }

  close(): void {
    this.closed = true;
    for (const p of this.pending.values()) p.resolve(null);
    this.pending.clear();
    if (this.worker) {
      this.worker.postMessage({ type: "close" } satisfies ToWorker);
      this.worker.terminate();
      this.worker = null;
    }
  }
}
