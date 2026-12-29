/**
 * PoseLandmarker 생성(메인 스레드·Worker 공용). GPU Delegate를 먼저 시도하고, 실제 초기화가 실패하면
 * CPU로 한 번만 전환한다(무한 재시도 없음). 사용한 Delegate와 실패 사유를 그대로 기록한다.
 */
import { FilesetResolver, PoseLandmarker } from "@mediapipe/tasks-vision";
import type { PoseDelegate, PoseModelVariant } from "@remove/shared-types";
import { MEDIAPIPE_WASM_PATH, POSE_DETECTION_OPTIONS } from "../constants/pose-config";
import { loadVerifiedModel, PoseModelError } from "../services/model-loader";

export interface CreatedLandmarker {
  landmarker: PoseLandmarker;
  delegate: PoseDelegate;
  checksum: string;
  /** PoseLandmarker 생성(WASM 컴파일·그래프 초기화 포함, 성공한 Delegate 기준) */
  initMs: number;
  /** 모델 파일 다운로드 + SHA-256 검증 */
  modelFetchMs: number;
  gpuFallbackReason: string | null;
}

export async function createPoseLandmarker(opts: {
  variant: PoseModelVariant;
  preferGpu: boolean;
  /** Worker에서 ES Module WASM 로더 사용 */
  useModuleWasm: boolean;
  origin?: string;
  canvas?: OffscreenCanvas | HTMLCanvasElement;
}): Promise<CreatedLandmarker> {
  const origin = opts.origin ?? "";
  const t0 = performance.now();
  let fileset;
  try {
    fileset = await FilesetResolver.forVisionTasks(`${origin}${MEDIAPIPE_WASM_PATH}`, opts.useModuleWasm);
  } catch {
    throw new PoseModelError("WASM_LOAD_FAILED", "MediaPipe WASM을 불러오지 못했습니다.");
  }
  void t0;
  const model = await loadVerifiedModel(opts.variant, origin);

  const build = (delegate: PoseDelegate) =>
    PoseLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetBuffer: model.buffer, delegate },
      runningMode: "VIDEO",
      ...POSE_DETECTION_OPTIONS,
      ...(delegate === "GPU" && opts.canvas ? { canvas: opts.canvas } : {}),
    });

  const t1 = performance.now();
  let gpuFallbackReason: string | null = null;
  if (opts.preferGpu) {
    try {
      const landmarker = await build("GPU");
      return { landmarker, delegate: "GPU", checksum: model.sha256, initMs: performance.now() - t1, modelFetchMs: model.loadMs, gpuFallbackReason };
    } catch (e) {
      gpuFallbackReason = e instanceof Error ? e.message.slice(0, 200) : "GPU delegate init failed";
    }
  }
  try {
    const t2 = performance.now();
    const landmarker = await build("CPU");
    return { landmarker, delegate: "CPU", checksum: model.sha256, initMs: performance.now() - t2, modelFetchMs: model.loadMs, gpuFallbackReason };
  } catch (e) {
    throw new PoseModelError("MODEL_INIT_FAILED", `AI 모델을 초기화하지 못했습니다. ${e instanceof Error ? e.message.slice(0, 120) : ""}`);
  }
}
