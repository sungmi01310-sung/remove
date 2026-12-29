/**
 * SDK 결과 → 공통 좌표 형식 변환 + 품질 검증(순수 함수).
 * - 원본 좌표를 바꾸지 않는다(프레임 밖 좌표도 잘라내지 않고 OUT_OF_FRAME 플래그만 붙인다).
 * - SDK가 주지 않은 visibility·presence는 null(임의 기본값 금지).
 * - 품질 플래그는 촬영 상태·모델 추적 품질 안내용이며 신체 상태 판정이 아니다.
 */
import { POSE_LANDMARK_COUNT, type PoseLandmarkTuple, type PoseQualityFlag, type PoseTrackingState } from "@remove/shared-types";
import { POSE_QUALITY_CONFIG } from "../constants/pose-config";
import type { RawLandmark } from "../engines/pose-engine.interface";

/** 몸통·하지 주요 관절(어깨·엉덩이·무릎·발목) — 전신 추적 여부 판단용 */
export const KEY_BODY_LANDMARKS = [11, 12, 23, 24, 25, 26, 27, 28] as const;

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
const optScore = (n: unknown): number | null => (finite(n) ? n : null);

/** 33개가 아니거나 유한하지 않은 값이 있으면 null */
export function toTuples(raw: RawLandmark[] | undefined): PoseLandmarkTuple[] | null {
  if (!raw || raw.length !== POSE_LANDMARK_COUNT) return null;
  const out: PoseLandmarkTuple[] = [];
  for (const l of raw) {
    if (!finite(l.x) || !finite(l.y) || !finite(l.z)) return null;
    out.push([l.x, l.y, l.z, optScore(l.visibility), optScore(l.presence)]);
  }
  return out;
}

export interface FrameQuality {
  tracking: PoseTrackingState;
  flags: PoseQualityFlag[];
  visibleCount: number;
  /** 화면 밖(0~1 범위 밖) normalized 관절 수 */
  outOfFrameCount: number;
}

export function assessQuality(normalized: PoseLandmarkTuple[] | null, detectedPoseCount: number, rawLength?: number): FrameQuality {
  if (detectedPoseCount === 0) return { tracking: "NO_POSE", flags: ["NO_POSE"], visibleCount: 0, outOfFrameCount: 0 };
  if (!normalized) {
    return { tracking: "NO_POSE", flags: rawLength !== undefined && rawLength !== POSE_LANDMARK_COUNT ? ["MISSING_LANDMARKS"] : ["INVALID_COORDINATES"], visibleCount: 0, outOfFrameCount: 0 };
  }
  const flags = new Set<PoseQualityFlag>();
  if (detectedPoseCount > 1) flags.add("MULTIPLE_POSES_DETECTED");
  const thr = POSE_QUALITY_CONFIG.visibilityThreshold;
  const isVisible = (t: PoseLandmarkTuple) => t[3] === null || t[3] >= thr;
  const inFrame = (t: PoseLandmarkTuple) => t[0] >= 0 && t[0] <= 1 && t[1] >= 0 && t[1] <= 1;
  let visibleCount = 0;
  let outOfFrameCount = 0;
  for (const t of normalized) {
    if (isVisible(t)) visibleCount++;
    if (!inFrame(t)) outOfFrameCount++;
  }
  if (visibleCount < normalized.length) flags.add("LOW_VISIBILITY");
  const keyUsable = KEY_BODY_LANDMARKS.filter((i) => isVisible(normalized[i]!) && inFrame(normalized[i]!)).length;
  if (outOfFrameCount > 0) flags.add("OUT_OF_FRAME");
  const ratio = keyUsable / KEY_BODY_LANDMARKS.length;
  if (ratio < 1) flags.add("PARTIAL_BODY");
  return { tracking: ratio >= POSE_QUALITY_CONFIG.trackingVisibleRatio ? "TRACKING" : "PARTIAL_TRACKING", flags: [...flags], visibleCount, outOfFrameCount };
}

/** 화면 표시 전용 지수이동평균(EMA). 원본 좌표(raw)는 따로 보존한다. alpha=1이면 필터 없음 */
export function smoothForDisplay(prev: PoseLandmarkTuple[] | null, next: PoseLandmarkTuple[] | null, alpha: number): PoseLandmarkTuple[] | null {
  if (!next) return null;
  if (!prev || alpha >= 1) return next;
  return next.map((t, i) => {
    const p = prev[i]!;
    return [p[0] + alpha * (t[0] - p[0]), p[1] + alpha * (t[1] - p[1]), p[2] + alpha * (t[2] - p[2]), t[3], t[4]];
  });
}
