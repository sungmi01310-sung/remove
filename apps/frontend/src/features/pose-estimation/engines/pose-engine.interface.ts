import type { PoseDelegate, PoseExecutionPath, PoseModelVariant } from "@remove/shared-types";

/** SDK 결과를 그대로 옮긴 원시 관절(가공 전) */
export interface RawLandmark {
  x: number;
  y: number;
  z: number;
  visibility?: number;
  presence?: number;
}

export interface RawPoseResult {
  landmarks: RawLandmark[][];
  worldLandmarks: RawLandmark[][];
  inferenceMs: number;
  /** detectForVideo에 전달한 timestamp(ms) */
  timestampMs: number;
}

export interface PoseEngineInfo {
  variant: PoseModelVariant;
  delegate: PoseDelegate;
  executionPath: PoseExecutionPath;
  modelChecksum: string;
  /** PoseLandmarker 생성 시간(WASM 컴파일·그래프 초기화 포함) */
  initMs: number;
  /** 모델 파일 다운로드 + SHA-256 검증 시간 */
  modelFetchMs: number;
  /** GPU 초기화를 시도했으나 실패해 CPU로 전환했으면 그 사유 */
  gpuFallbackReason: string | null;
}

/** 실제 MediaPipe 추론 엔진(메인 스레드·Worker 구현 공통) */
export interface PoseEngine {
  readonly info: PoseEngineInfo | null;
  init(variant: PoseModelVariant, preferGpu: boolean): Promise<PoseEngineInfo>;
  /** video 프레임 추론. 엔진이 닫혔으면 null(늦은 결과 무시) */
  detect(video: HTMLVideoElement, timestampMs: number): Promise<RawPoseResult | null>;
  close(): void;
}
