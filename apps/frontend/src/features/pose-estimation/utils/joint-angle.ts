/**
 * STEP 10 실시간 관절 각도 미리보기(브라우저). 화면 안내용 임시 값이며 저장·분석 결과가 아니다.
 * 최종 값은 서버(Python exercise-motion-analysis)가 저장된 좌표로 다시 계산한다.
 *
 * 서버 joint_angles.py와 같은 정의를 쓴다(TS/Python parity Fixture로 검증):
 * - 좌표: 종횡비 보정 Cartesian 픽셀 x = x_n·W, y = −y_n·H (화면 거울 표시는 사용하지 않음)
 * - 꼭짓점 B의 내부각 = atan2(|u×v|, u·v), u = A − B, v = C − B
 * - 벡터 길이 < minVectorLengthRatio · min(W, H) 이면 측정 불가(SHORT_VECTOR)
 * - visibility·presence 값이 있으면 기준 이상이어야 한다(값이 없으면 조건 미적용)
 * - 굽힘 추정값(FLEXION_PROXY_180_MINUS_INTERIOR) = 180 − 내부각, 그 외 = 내부각
 */
import type { PoseLandmarkTuple } from "@remove/shared-types";

export type AngleReason = "OK" | "NO_POSE" | "MISSING_LANDMARKS" | "LOW_VISIBILITY" | "OUT_OF_FRAME" | "SHORT_VECTOR" | "INVALID_COORDINATE";

export interface AngleThresholds {
  minVisibility: number;
  minPresence: number;
  minVectorLengthRatio: number;
}

/** 데모 정의(DEMO_ENGINEERING_CONFIG)와 같은 값 — 임상 기준이 아니라 측정 가능 여부 판정용 */
export const PREVIEW_ANGLE_THRESHOLDS: AngleThresholds = { minVisibility: 0.5, minPresence: 0.5, minVectorLengthRatio: 0.02 };

export interface AngleResult {
  interiorAngle: number | null;
  primaryAngle: number | null;
  reason: AngleReason;
}

type Pt = readonly [number, number];

/** 꼭짓점 b의 내부각(도). 좌표가 유한하지 않거나 벡터가 짧으면 null */
export function interiorAngleDeg(a: Pt, b: Pt, c: Pt, minVectorLength = 1e-9): number | null {
  if (![a[0], a[1], b[0], b[1], c[0], c[1]].every(Number.isFinite)) return null;
  const ux = a[0] - b[0];
  const uy = a[1] - b[1];
  const vx = c[0] - b[0];
  const vy = c[1] - b[1];
  if (Math.hypot(ux, uy) < minVectorLength || Math.hypot(vx, vy) < minVectorLength) return null;
  const cross = ux * vy - uy * vx;
  const dot = ux * vx + uy * vy;
  return (Math.atan2(Math.abs(cross), dot) * 180) / Math.PI;
}

const toCartesian = (t: PoseLandmarkTuple, w: number, h: number): Pt => [t[0] * w, -t[1] * h];

/**
 * 한 프레임의 측정 각도. landmarks = [A, B, C] 인덱스(예: 왼쪽 팔꿈치 11-13-15).
 * 무효 사유 우선순위는 서버와 같다: 미검출 > 누락 > 비유한 > 저가시성 > 화면 밖 > 짧은 벡터.
 */
export function measureJointAngle(
  normalized: readonly PoseLandmarkTuple[] | null,
  frameWidth: number,
  frameHeight: number,
  landmarks: readonly [number, number, number],
  convention: string,
  th: AngleThresholds = PREVIEW_ANGLE_THRESHOLDS,
): AngleResult {
  const none = (reason: AngleReason): AngleResult => ({ interiorAngle: null, primaryAngle: null, reason });
  if (!normalized || !(frameWidth > 0) || !(frameHeight > 0)) return none("NO_POSE");
  const pts = landmarks.map((i) => normalized[i]);
  if (pts.some((p) => !p)) return none("MISSING_LANDMARKS");
  const tuples = pts as PoseLandmarkTuple[];
  if (tuples.some((p) => !Number.isFinite(p[0]) || !Number.isFinite(p[1]))) return none("INVALID_COORDINATE");
  const lowVis = tuples.some((p) => (p[3] !== null && Number.isFinite(p[3]) && p[3] < th.minVisibility) || (p[4] !== null && Number.isFinite(p[4]) && p[4] < th.minPresence));
  if (lowVis) return none("LOW_VISIBILITY");
  if (tuples.some((p) => p[0] < 0 || p[0] > 1 || p[1] < 0 || p[1] > 1)) return none("OUT_OF_FRAME");
  const [a, b, c] = tuples.map((p) => toCartesian(p, frameWidth, frameHeight)) as [Pt, Pt, Pt];
  const interior = interiorAngleDeg(a, b, c, th.minVectorLengthRatio * Math.min(frameWidth, frameHeight));
  if (interior === null) return none("SHORT_VECTOR");
  const primary = convention === "FLEXION_PROXY_180_MINUS_INTERIOR" ? 180 - interior : interior;
  return { interiorAngle: interior, primaryAngle: primary, reason: "OK" };
}
