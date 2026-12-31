import type { PostureCaptureView } from "@remove/shared-types";
import { JOINT, spineZ, type Vec3 } from "./skeleton-model";
import type { MeasureLine } from "./skeleton-renderer";

const flip = (v: Vec3): Vec3 => [-v[0], v[1], v[2]];
const pair = (v: Vec3): Vec3[] => [v, flip(v)];
const SHOULDERS = pair(JOINT.shoulder);
const HIPS = pair(JOINT.hip);
const EARS = pair(JOINT.ear);

/** 항목별로 모형에서 밝힐 위치(측정에 쓴 관절) */
const REGION: Record<string, Vec3[]> = {
  SHOULDER_TILT_DEG: SHOULDERS,
  SHOULDER_HEIGHT_OFFSET_RATIO: SHOULDERS,
  HIP_LINE_TILT_DEG: HIPS,
  HIP_HEIGHT_OFFSET_RATIO: HIPS,
  FRONT_TRUNK_LEAN_DEG: [...SHOULDERS, ...HIPS],
  TRUNK_LATERAL_OFFSET_RATIO: [...SHOULDERS, ...HIPS],
  HEAD_TILT_2D_DEG: EARS,
  SIDE_HEAD_SHOULDER_OFFSET_RATIO: [...EARS, ...SHOULDERS],
  SIDE_HEAD_SHOULDER_IMAGE_OFFSET_RATIO: [...EARS, ...SHOULDERS],
  EAR_SHOULDER_LINE_ANGLE_DEG: [...EARS, ...SHOULDERS],
  SIDE_TRUNK_LEAN_DEG: [...SHOULDERS, ...HIPS],
};
export const metricRegion = (code: string): Vec3[] => REGION[code] ?? [];

/** 촬영 방향과 같은 쪽에서 모형을 본다 */
export function viewYaw(view: PostureCaptureView): number {
  return view === "LEFT_SIDE" ? 90 : view === "RIGHT_SIDE" ? 270 : 0;
}

/**
 * 측정 각도를 부풀리지 않고 그대로 그린다. 값이 없거나 비율 항목이면 선을 그리지 않는다.
 * 부호는 서버 정의를 따른다: 좌우 선은 + = 왼쪽(정면에서 화면 오른쪽)이 높음, 몸통은 + = 원본 영상 오른쪽/전방.
 */
export function measureLine(code: string, value: number | null): MeasureLine | null {
  if (value === null || !Number.isFinite(value)) return null;
  const r = (value * Math.PI) / 180;
  const level = (y: number, half: number, z: number): MeasureLine => ({
    from: [-half * Math.cos(r), y - half * Math.sin(r), z],
    to: [half * Math.cos(r), y + half * Math.sin(r), z],
    refFrom: [-half * 1.12, y, z],
    refTo: [half * 1.12, y, z],
  });
  const len = JOINT.shoulder[1] - JOINT.hip[1];
  switch (code) {
    case "SHOULDER_TILT_DEG":
      return level(JOINT.shoulder[1], 0.29, 0.05);
    case "HIP_LINE_TILT_DEG":
      return level(JOINT.hip[1], 0.22, 0.05);
    case "HEAD_TILT_2D_DEG":
      return level(JOINT.ear[1], 0.17, 0.05);
    case "FRONT_TRUNK_LEAN_DEG":
      return { from: [0, JOINT.hip[1], 0.06], to: [len * Math.sin(r), JOINT.hip[1] + len * Math.cos(r), 0.06], refFrom: [0, JOINT.hip[1] - 0.05, 0.06], refTo: [0, JOINT.shoulder[1] + 0.12, 0.06] };
    case "SIDE_TRUNK_LEAN_DEG":
      return { from: [0, JOINT.hip[1], 0], to: [0, JOINT.hip[1] + len * Math.cos(r), len * Math.sin(r)], refFrom: [0, JOINT.hip[1] - 0.05, 0], refTo: [0, JOINT.shoulder[1] + 0.12, 0] };
    case "EAR_SHOULDER_LINE_ANGLE_DEG": {
      const o: Vec3 = [0, JOINT.shoulder[1], spineZ(JOINT.shoulder[1]) + 0.05];
      return { from: o, to: [0, o[1] + 0.27 * Math.sin(r), o[2] + 0.27 * Math.cos(r)], refFrom: o, refTo: [0, o[1], o[2] + 0.27] };
    }
    default:
      return null;
  }
}
