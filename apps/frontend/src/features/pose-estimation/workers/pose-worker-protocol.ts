import type { PoseModelVariant } from "@remove/shared-types";
import type { PoseEngineInfo, RawLandmark } from "../engines/pose-engine.interface";

export type ToWorker =
  | { type: "init"; variant: PoseModelVariant; preferGpu: boolean; origin: string }
  | { type: "detect"; id: number; bitmap: ImageBitmap; timestampMs: number }
  | { type: "close" };

export type FromWorker =
  | { type: "ready"; info: Omit<PoseEngineInfo, "executionPath"> }
  | { type: "result"; id: number; landmarks: RawLandmark[][]; worldLandmarks: RawLandmark[][]; inferenceMs: number; timestampMs: number }
  | { type: "error"; id?: number; code: string; message: string };
