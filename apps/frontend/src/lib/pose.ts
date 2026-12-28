/**
 * 33점 포즈 랜드마크 토폴로지와 시연용 포즈 생성기.
 * 인덱스 체계는 docs/15 AI 계약(LANDMARK_COUNT=33, IMAGE_NORMALIZED 좌표)과 같다.
 * ⚠ 여기서 만드는 좌표는 기하학적으로 계산한 '시연용 스켈레톤'이며 어떤 모델의 추론 결과도 아니다.
 */
import type { Landmark } from "@remove/shared-types";

export const LM = {
  NOSE: 0,
  L_EYE: 2,
  R_EYE: 5,
  L_EAR: 7,
  R_EAR: 8,
  L_SHOULDER: 11,
  R_SHOULDER: 12,
  L_ELBOW: 13,
  R_ELBOW: 14,
  L_WRIST: 15,
  R_WRIST: 16,
  L_HIP: 23,
  R_HIP: 24,
  L_KNEE: 25,
  R_KNEE: 26,
  L_ANKLE: 27,
  R_ANKLE: 28,
  L_HEEL: 29,
  R_HEEL: 30,
  L_FOOT: 31,
  R_FOOT: 32,
} as const;

/** 몸통·사지 연결선 (얼굴 세부선 제외) */
export const POSE_CONNECTIONS: ReadonlyArray<readonly [number, number]> = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
  [15, 17], [15, 19], [15, 21], [16, 18], [16, 20], [16, 22], [17, 19], [18, 20],
  [11, 23], [12, 24], [23, 24],
  [23, 25], [25, 27], [24, 26], [26, 28],
  [27, 29], [29, 31], [27, 31], [28, 30], [30, 32], [28, 32],
  [0, 2], [0, 5], [2, 7], [5, 8], [9, 10],
];

export const JOINT_LABELS: Record<number, string> = {
  11: "왼쪽 어깨",
  12: "오른쪽 어깨",
  13: "왼쪽 팔꿈치",
  14: "오른쪽 팔꿈치",
  15: "왼쪽 손목",
  16: "오른쪽 손목",
  23: "왼쪽 골반",
  24: "오른쪽 골반",
  25: "왼쪽 무릎",
  26: "오른쪽 무릎",
  27: "왼쪽 발목",
  28: "오른쪽 발목",
};

type P = readonly [number, number];

export interface SkeletonInput {
  head: P;
  lShoulder: P;
  rShoulder: P;
  lElbow: P;
  rElbow: P;
  lWrist: P;
  rWrist: P;
  lHip: P;
  rHip: P;
  lKnee: P;
  rKnee: P;
  lAnkle: P;
  rAnkle: P;
  /** 측면 촬영 시 바라보는 방향 (+1 오른쪽, -1 왼쪽). 정면이면 0 */
  facing?: -1 | 0 | 1;
  /** 관절별 가시성 덮어쓰기 (낮은 신뢰도 시연용) */
  visibility?: Partial<Record<number, number>>;
}

const add = (a: P, dx: number, dy: number): [number, number] => [a[0] + dx, a[1] + dy];
const lerpOut = (from: P, to: P, k: number): [number, number] => [to[0] + (to[0] - from[0]) * k, to[1] + (to[1] - from[1]) * k];

/** 주요 관절 13개로 33점 랜드마크를 구성한다 */
export function buildLandmarks(s: SkeletonInput): Landmark[] {
  const f = s.facing ?? 0;
  const pts: Array<[number, number]> = new Array(33);
  const [hx, hy] = s.head;
  pts[0] = [hx + f * 0.018, hy];
  pts[1] = [hx + 0.008 + f * 0.012, hy - 0.012];
  pts[2] = [hx + 0.012 + f * 0.012, hy - 0.012];
  pts[3] = [hx + 0.016 + f * 0.012, hy - 0.012];
  pts[4] = [hx - 0.008 + f * 0.012, hy - 0.012];
  pts[5] = [hx - 0.012 + f * 0.012, hy - 0.012];
  pts[6] = [hx - 0.016 + f * 0.012, hy - 0.012];
  pts[7] = [hx + (f === 0 ? 0.03 : -f * 0.004), hy - 0.004];
  pts[8] = [hx - (f === 0 ? 0.03 : f * 0.004), hy - 0.004];
  pts[9] = [hx + 0.008 + f * 0.014, hy + 0.016];
  pts[10] = [hx - 0.008 + f * 0.014, hy + 0.016];
  pts[11] = [...s.lShoulder];
  pts[12] = [...s.rShoulder];
  pts[13] = [...s.lElbow];
  pts[14] = [...s.rElbow];
  pts[15] = [...s.lWrist];
  pts[16] = [...s.rWrist];
  // 손: 전완 방향으로 연장
  pts[17] = lerpOut(s.lElbow, s.lWrist, 0.22);
  pts[19] = add(lerpOut(s.lElbow, s.lWrist, 0.26), 0.006, 0);
  pts[21] = add(lerpOut(s.lElbow, s.lWrist, 0.12), -0.008, 0);
  pts[18] = lerpOut(s.rElbow, s.rWrist, 0.22);
  pts[20] = add(lerpOut(s.rElbow, s.rWrist, 0.26), -0.006, 0);
  pts[22] = add(lerpOut(s.rElbow, s.rWrist, 0.12), 0.008, 0);
  pts[23] = [...s.lHip];
  pts[24] = [...s.rHip];
  pts[25] = [...s.lKnee];
  pts[26] = [...s.rKnee];
  pts[27] = [...s.lAnkle];
  pts[28] = [...s.rAnkle];
  // 발: 정면이면 아래쪽 바깥, 측면이면 바라보는 방향
  const footDx = f === 0 ? 0.012 : f * 0.045;
  pts[29] = add(s.lAnkle, f === 0 ? 0 : -f * 0.012, 0.022);
  pts[30] = add(s.rAnkle, f === 0 ? 0 : -f * 0.012, 0.022);
  pts[31] = add(s.lAnkle, f === 0 ? footDx : footDx, 0.03);
  pts[32] = add(s.rAnkle, f === 0 ? -footDx : footDx, 0.03);

  return pts.map(([x, y], index) => ({
    index,
    x: Math.round(x * 10000) / 10000,
    y: Math.round(y * 10000) / 10000,
    z: 0,
    visibility: s.visibility?.[index] ?? (index <= 10 ? 0.97 : 0.93),
  }));
}

const rad = (deg: number) => (deg * Math.PI) / 180;

/** 세 점(a-b-c)에서 b의 각도(°) */
export function angleAt(a: { x: number; y: number }, b: { x: number; y: number }, c: { x: number; y: number }): number {
  const v1 = [a.x - b.x, a.y - b.y];
  const v2 = [c.x - b.x, c.y - b.y];
  const dot = v1[0]! * v2[0]! + v1[1]! * v2[1]!;
  const n = Math.hypot(v1[0]!, v1[1]!) * Math.hypot(v2[0]!, v2[1]!);
  return n === 0 ? 0 : (Math.acos(Math.max(-1, Math.min(1, dot / n))) * 180) / Math.PI;
}

/** 정면 기립 자세. 어깨·골반 기울기(°)를 시연용으로 조절한다(+ = 피험자 왼쪽이 높음). */
export function standingFront(opts: { shoulderTilt?: number; pelvisTilt?: number; shift?: number; kneeBend?: number } = {}): Landmark[] {
  const cx = 0.5 + (opts.shift ?? 0);
  const sw = 0.095;
  const hw = 0.06;
  const st = Math.tan(rad(opts.shoulderTilt ?? 0)) * sw;
  const pt = Math.tan(rad(opts.pelvisTilt ?? 0)) * hw;
  const kb = opts.kneeBend ?? 0;
  // 피험자 왼쪽 = 이미지 오른쪽(x 큼)
  return buildLandmarks({
    head: [cx, 0.14],
    lShoulder: [cx + sw, 0.255 - st],
    rShoulder: [cx - sw, 0.255 + st],
    lElbow: [cx + sw + 0.03, 0.395 - st * 0.6],
    rElbow: [cx - sw - 0.028, 0.395 + st * 0.6],
    lWrist: [cx + sw + 0.045, 0.52],
    rWrist: [cx - sw - 0.042, 0.522],
    lHip: [cx + hw, 0.53 - pt],
    rHip: [cx - hw, 0.53 + pt],
    lKnee: [cx + hw + 0.004 + kb, 0.71 - pt * 0.5],
    rKnee: [cx - hw - 0.002 - kb, 0.712 + pt * 0.5],
    lAnkle: [cx + hw + 0.006, 0.885],
    rAnkle: [cx - hw - 0.004, 0.886],
  });
}

/** 측면 기립 자세 (오른쪽을 바라봄) */
export function standingSide(opts: { forwardHead?: number } = {}): Landmark[] {
  const fh = opts.forwardHead ?? 0;
  return buildLandmarks({
    facing: 1,
    head: [0.515 + fh, 0.14],
    lShoulder: [0.5, 0.26],
    rShoulder: [0.492, 0.258],
    lElbow: [0.505, 0.4],
    rElbow: [0.497, 0.398],
    lWrist: [0.52, 0.52],
    rWrist: [0.512, 0.518],
    lHip: [0.49, 0.53],
    rHip: [0.486, 0.528],
    lKnee: [0.5, 0.71],
    rKnee: [0.496, 0.708],
    lAnkle: [0.49, 0.885],
    rAnkle: [0.486, 0.884],
  });
}

/** 팔꿈치 굽힘(측면, 오른쪽 팔 추적). elbowAngle: 상완-전완 사이 각도(180=편 상태) */
export function armCurl(elbowAngle: number): Landmark[] {
  const shoulder: P = [0.49, 0.27];
  const elbow: P = [0.5, 0.42];
  const L = 0.13;
  const t = rad(elbowAngle);
  const wrist: P = [elbow[0] + L * Math.sin(t), elbow[1] - L * Math.cos(t)];
  return buildLandmarks({
    facing: 1,
    head: [0.505, 0.15],
    lShoulder: [0.484, 0.268],
    rShoulder: shoulder,
    lElbow: [0.49, 0.415],
    rElbow: elbow,
    lWrist: [0.495, 0.545],
    rWrist: wrist,
    lHip: [0.482, 0.54],
    rHip: [0.488, 0.542],
    lKnee: [0.49, 0.72],
    rKnee: [0.496, 0.722],
    lAnkle: [0.482, 0.89],
    rAnkle: [0.488, 0.892],
  });
}

/** 앉은 자세 무릎 펴기(측면, 오른쪽 다리 추적). kneeAngle: 90=굽힘, 180=폄 */
export function seatedKneeExtension(kneeAngle: number): Landmark[] {
  const hip: P = [0.42, 0.58];
  const knee: P = [0.6, 0.6];
  const L = 0.2;
  const t = rad(kneeAngle);
  const ankle: P = [knee[0] - L * Math.cos(t), knee[1] + L * Math.sin(t)];
  return buildLandmarks({
    facing: 1,
    head: [0.43, 0.2],
    lShoulder: [0.415, 0.32],
    rShoulder: [0.425, 0.322],
    lElbow: [0.44, 0.45],
    rElbow: [0.45, 0.452],
    lWrist: [0.5, 0.54],
    rWrist: [0.51, 0.545],
    lHip: [0.415, 0.578],
    rHip: hip,
    lKnee: [0.595, 0.598],
    rKnee: knee,
    lAnkle: [0.585, 0.8],
    rAnkle: ankle,
  });
}

/** 보행 측면 프레임. phase 0~1 (한 보행 주기) */
export function walkingSide(phase: number, x = 0.5): Landmark[] {
  const w = 2 * Math.PI * phase;
  const thighL = rad(24 * Math.sin(w));
  const thighR = rad(-24 * Math.sin(w));
  const kneeFlexL = rad(Math.max(0, 40 * Math.sin(w + 1.2)));
  const kneeFlexR = rad(Math.max(0, 40 * Math.sin(w + 1.2 + Math.PI)));
  const hip: P = [x, 0.52];
  const T = 0.18;
  const S = 0.18;
  const leg = (thigh: number, flex: number) => {
    const knee: P = [hip[0] + T * Math.sin(thigh), hip[1] + T * Math.cos(thigh)];
    const shin = thigh - flex;
    const ankle: P = [knee[0] + S * Math.sin(shin), knee[1] + S * Math.cos(shin)];
    return { knee, ankle };
  };
  const l = leg(thighL, kneeFlexL);
  const r = leg(thighR, kneeFlexR);
  const armL = rad(-18 * Math.sin(w));
  const armR = rad(18 * Math.sin(w));
  const sh: P = [x + 0.01, 0.27];
  const arm = (a: number) => {
    const elbow: P = [sh[0] + 0.13 * Math.sin(a), sh[1] + 0.13 * Math.cos(a)];
    const wrist: P = [elbow[0] + 0.12 * Math.sin(a + 0.35), elbow[1] + 0.12 * Math.cos(a + 0.35)];
    return { elbow, wrist };
  };
  const al = arm(armL);
  const ar = arm(armR);
  return buildLandmarks({
    facing: 1,
    head: [x + 0.02, 0.15],
    lShoulder: [sh[0] - 0.006, sh[1]],
    rShoulder: sh,
    lElbow: al.elbow,
    rElbow: ar.elbow,
    lWrist: al.wrist,
    rWrist: ar.wrist,
    lHip: [hip[0] - 0.004, hip[1]],
    rHip: hip,
    lKnee: l.knee,
    rKnee: r.knee,
    lAnkle: l.ankle,
    rAnkle: r.ankle,
  });
}

/** 어깨 외전(정면, 양팔). abduction: 0=내림, 90=수평 */
export function shoulderAbduction(abduction: number): Landmark[] {
  const cx = 0.5;
  const a = rad(abduction);
  const sh = 0.255;
  const lS: P = [cx + 0.095, sh];
  const rS: P = [cx - 0.095, sh];
  const up = 0.14;
  const fo = 0.125;
  const lE: P = [lS[0] + up * Math.sin(a), lS[1] + up * Math.cos(a)];
  const rE: P = [rS[0] - up * Math.sin(a), rS[1] + up * Math.cos(a)];
  return buildLandmarks({
    head: [cx, 0.14],
    lShoulder: lS,
    rShoulder: rS,
    lElbow: lE,
    rElbow: rE,
    lWrist: [lE[0] + fo * Math.sin(a), lE[1] + fo * Math.cos(a)],
    rWrist: [rE[0] - fo * Math.sin(a), rE[1] + fo * Math.cos(a)],
    lHip: [cx + 0.06, 0.53],
    rHip: [cx - 0.06, 0.53],
    lKnee: [cx + 0.064, 0.71],
    rKnee: [cx - 0.062, 0.712],
    lAnkle: [cx + 0.066, 0.885],
    rAnkle: [cx - 0.064, 0.886],
  });
}

export function landmarkMap(landmarks: Landmark[]): Map<number, Landmark> {
  return new Map(landmarks.map((l) => [l.index, l]));
}
