/** 메인 스레드 MediaPipe 추론(Worker를 쓸 수 없을 때의 Fallback). detectForVideo는 동기 호출이다. */
import type { PoseLandmarker } from "@mediapipe/tasks-vision";
import type { PoseModelVariant } from "@remove/shared-types";
import { createPoseLandmarker } from "./landmarker-factory";
import type { PoseEngine, PoseEngineInfo, RawPoseResult } from "./pose-engine.interface";

export class MainThreadPoseEngine implements PoseEngine {
  info: PoseEngineInfo | null = null;
  private landmarker: PoseLandmarker | null = null;
  private closed = false;

  async init(variant: PoseModelVariant, preferGpu: boolean): Promise<PoseEngineInfo> {
    const created = await createPoseLandmarker({ variant, preferGpu, useModuleWasm: false });
    if (this.closed) {
      // 초기화 도중 화면이 닫힘 → 늦게 생성된 모델을 즉시 해제
      created.landmarker.close();
      throw new Error("ENGINE_CLOSED");
    }
    this.landmarker = created.landmarker;
    this.info = {
      variant,
      delegate: created.delegate,
      executionPath: "MAIN_THREAD",
      modelChecksum: created.checksum,
      initMs: created.initMs,
      modelFetchMs: created.modelFetchMs,
      gpuFallbackReason: created.gpuFallbackReason,
    };
    return this.info;
  }

  async detect(video: HTMLVideoElement, timestampMs: number): Promise<RawPoseResult | null> {
    if (!this.landmarker || this.closed) return null;
    const t = performance.now();
    const r = this.landmarker.detectForVideo(video, timestampMs);
    return { landmarks: r.landmarks, worldLandmarks: r.worldLandmarks, inferenceMs: performance.now() - t, timestampMs };
  }

  close(): void {
    this.closed = true;
    this.landmarker?.close();
    this.landmarker = null;
  }
}
