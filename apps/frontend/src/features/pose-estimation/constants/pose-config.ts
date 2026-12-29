/**
 * STEP 08 Pose Estimation 설정.
 * - 모델 파일·체크섬은 scripts/pose-models.manifest.json 과 같아야 한다(tests/pose-config.test.ts가 검증).
 * - Confidence·Visibility 임계값은 모델 입력 품질 관리를 위한 엔지니어링 설정이며 의료적 판정 기준이 아니다.
 */
import type { PoseModelVariant } from "@remove/shared-types";

export const POSE_SDK_VERSION = "1.5.0";
export const POSE_MODEL_NAME = "mediapipe-pose-landmarker";
export const POSE_MODEL_FILE_VERSION = "float16/1";

export const POSE_MODEL_FILES: Record<PoseModelVariant, { file: string; sha256: string; bytes: number }> = {
  LITE: { file: "pose_landmarker_lite.task", sha256: "59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a", bytes: 5777746 },
  FULL: { file: "pose_landmarker_full.task", sha256: "5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1", bytes: 9398198 },
  HEAVY: { file: "pose_landmarker_heavy.task", sha256: "64437af838a65d18e5ba7a0d39b465540069bc8aae8308de3e318aad31fcbc7b", bytes: 30664242 },
};

/** 자체 서버에서 제공(외부 CDN으로 영상·좌표를 보내지 않는다). 경로는 설정으로 바꿀 수 있다. */
export const POSE_MODEL_BASE_PATH = process.env.NEXT_PUBLIC_POSE_MODEL_BASE_PATH || "/models/pose";
export const MEDIAPIPE_WASM_PATH = process.env.NEXT_PUBLIC_MEDIAPIPE_WASM_PATH || "/wasm/mediapipe";

function parseVariant(v: string | undefined): PoseModelVariant {
  const upper = (v ?? "").toUpperCase();
  return upper === "LITE" || upper === "HEAVY" ? upper : "FULL";
}
export const DEFAULT_POSE_VARIANT: PoseModelVariant = parseVariant(process.env.NEXT_PUBLIC_POSE_MODEL_VARIANT);

export const POSE_DETECTION_OPTIONS = {
  numPoses: 1,
  minPoseDetectionConfidence: 0.5,
  minPosePresenceConfidence: 0.5,
  minTrackingConfidence: 0.5,
  outputSegmentationMasks: false,
} as const;

export const POSE_QUALITY_CONFIG = {
  /** 이 값 미만 visibility는 '가시성 낮음'으로 표시(그리기·품질 플래그용) */
  visibilityThreshold: 0.5,
  /** 몸통·하지 주요 관절 중 보이는 비율이 이 값 이상이면 TRACKING, 미만이면 PARTIAL_TRACKING */
  trackingVisibleRatio: 0.8,
} as const;

export const POSE_SCHEDULER_CONFIG = {
  /** Worker 경로 최대 추론 FPS */
  workerMaxFps: 30,
  /** 메인 스레드 Fallback 최대 추론 FPS(UI 응답성 보호) */
  mainThreadMaxFps: 15,
} as const;

export const POSE_RECORDING_CONFIG = {
  /** 저장 샘플링 목표(초기 개발 설정) */
  recordingFps: 10,
  maxBatchFrames: 30,
  maxBatchIntervalMs: 2000,
  /** 전송 대기 배치가 이 수를 넘으면 기록을 중지(메모리 무제한 증가 방지) */
  maxPendingBatches: 5,
  /** 클라이언트 측 최대 기록 시간(서버도 POSE_MAX_SESSION_SECONDS로 제한) */
  maxSessionSeconds: 600,
} as const;

/** Inspector 갱신 주기(초당 4회) — 매 프레임 React 렌더링 금지 */
export const POSE_INSPECTOR_INTERVAL_MS = 250;
