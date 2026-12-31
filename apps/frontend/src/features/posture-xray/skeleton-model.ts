/**
 * 표준 골격 모형(직접 만든 도형 — 외부 3D 모델·의료 영상 아님). 환자의 뼈나 체형을 나타내지 않는다.
 * 좌표: x+ = 사람의 왼쪽(정면에서 화면 오른쪽), y+ = 위, z+ = 앞. 단위는 대략 미터.
 */
export type Vec3 = readonly [x: number, y: number, z: number];

export type Part =
  /** 뼈 몸통. profile = 길이 방향 위치(0~1)별 반지름 */
  | { kind: "bone"; from: Vec3; to: Vec3; profile: ReadonlyArray<readonly [number, number]>; glow?: number }
  /** 타원체(두개골·관절). radius = 축별 반지름 */
  | { kind: "ellipsoid"; center: Vec3; radius: Vec3; glow?: number }
  /** 가는 곡선(갈비뼈·쇄골·손발가락) */
  | { kind: "curve"; points: Vec3[]; width: number; glow?: number }
  /** 납작한 뼈(골반 날개·견갑골) */
  | { kind: "plate"; points: Vec3[]; glow?: number };

/** 살 윤곽: 겹친 부분이 밝아지지 않도록 한 번에 칠한다 */
export type Flesh = { from: Vec3; to: Vec3; r0: number; r1: number; depth?: number };

const mirror = (v: Vec3): Vec3 => [-v[0], v[1], v[2]];
const mirrorPart = (p: Part): Part =>
  p.kind === "bone" ? { ...p, from: mirror(p.from), to: mirror(p.to) } : p.kind === "ellipsoid" ? { ...p, center: mirror(p.center) } : { ...p, points: p.points.map(mirror) };
const both = (parts: Part[]): Part[] => [...parts, ...parts.map(mirrorPart)];
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** 관절 위치(왼쪽 기준). 강조·측정선 위치에도 사용 */
export const JOINT = {
  ear: [0.074, 1.625, -0.005],
  shoulder: [0.178, 1.432, -0.012],
  elbow: [0.238, 1.128, -0.018],
  wrist: [0.282, 0.872, 0.03],
  hip: [0.09, 0.925, 0],
  knee: [0.088, 0.502, 0.012],
  ankle: [0.082, 0.083, -0.018],
} as const satisfies Record<string, Vec3>;

/** 척추의 앞뒤 굽이(높이 → z) */
export function spineZ(y: number): number {
  const keys: ReadonlyArray<readonly [number, number]> = [[0.96, -0.05], [1.03, -0.028], [1.09, -0.018], [1.16, -0.032], [1.27, -0.07], [1.38, -0.072], [1.47, -0.036], [1.54, -0.014], [1.6, -0.012]];
  if (y <= keys[0]![0]) return keys[0]![1];
  for (let i = 1; i < keys.length; i++) {
    const [y1, z1] = keys[i]!;
    const [y0, z0] = keys[i - 1]!;
    if (y <= y1) {
      const t = (y - y0) / (y1 - y0);
      return lerp(z0, z1, t * t * (3 - 2 * t));
    }
  }
  return keys.at(-1)![1];
}

function spine(): Part[] {
  const out: Part[] = [];
  const n = 24;
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const y = lerp(1.02, 1.553, Math.pow(t, 0.93));
    const z = spineZ(y);
    const w = lerp(0.0265, 0.0125, t);
    out.push({ kind: "ellipsoid", center: [0, y, z], radius: [w, lerp(0.0112, 0.0068, t), w * 0.82], glow: 1.15 });
    // 가시돌기·가로돌기
    out.push({ kind: "curve", points: [[0, y, z - w * 0.8], [0, y - 0.012, z - w * 0.8 - lerp(0.032, 0.02, t)]], width: 0.006, glow: 0.8 });
    out.push({ kind: "curve", points: [[-w * 1.75, y + 0.002, z - 0.018], [0, y, z - 0.008], [w * 1.75, y + 0.002, z - 0.018]], width: 0.005, glow: 0.7 });
  }
  return out;
}

function ribs(): Part[] {
  const out: Part[] = [];
  // [척추 쪽 높이, 가로 반지름, 앞뒤 반지름, 앞쪽으로 내려가는 정도, 앞으로 도는 각도(180 = 가슴뼈)]
  const rows: ReadonlyArray<readonly [number, number, number, number, number]> = [
    [1.462, 0.062, 0.058, 0.03, 168], [1.441, 0.088, 0.074, 0.05, 170], [1.417, 0.106, 0.085, 0.066, 171], [1.391, 0.119, 0.092, 0.079, 171],
    [1.364, 0.128, 0.097, 0.09, 170], [1.337, 0.134, 0.1, 0.099, 168], [1.31, 0.137, 0.101, 0.106, 162], [1.284, 0.136, 0.1, 0.11, 150],
    [1.258, 0.132, 0.097, 0.108, 136], [1.232, 0.125, 0.092, 0.1, 122], [1.207, 0.112, 0.085, 0.078, 92], [1.184, 0.092, 0.075, 0.052, 66],
  ];
  rows.forEach(([y, rx, rz, drop, end]) => {
    const zc = spineZ(y) + rz * 0.86;
    const pts: Vec3[] = [];
    for (let k = 0; k <= 26; k++) {
      const t = k / 26;
      const a = lerp(9, end, t) * (Math.PI / 180);
      const sag = Math.sin(Math.min(1, t * 1.08) * Math.PI * 0.5);
      pts.push([rx * Math.sin(a), y + 0.008 * Math.sin(t * Math.PI) - drop * sag * sag, zc - rz * Math.cos(a)]);
    }
    out.push({ kind: "curve", points: pts, width: 0.0088, glow: 1 });
    // 갈비연골: 가슴뼈로 이어지는 옅은 부분
    if (end > 130) {
      const e = pts.at(-1)!;
      out.push({ kind: "curve", points: [e, [e[0] * 0.55, e[1] + (end < 165 ? 0.03 : 0.008), e[2] + 0.006], [0.014, Math.max(1.262, e[1] + (end < 165 ? 0.062 : 0.012)), 0.108]], width: 0.006, glow: 0.45 });
    }
  });
  return both(out);
}

function skull(): Part[] {
  const eye: Part = { kind: "ellipsoid", center: [0.031, 1.638, 0.07], radius: [0.0195, 0.0175, 0.012], glow: 1.1 };
  const jaw: Vec3[] = [[0.063, 1.615, 0.002], [0.061, 1.572, 0.012], [0.05, 1.546, 0.045], [0.024, 1.531, 0.078], [0, 1.528, 0.084]];
  const cheek: Vec3[] = [[0.066, 1.625, 0.004], [0.065, 1.612, 0.04], [0.048, 1.606, 0.068], [0.024, 1.6, 0.078]];
  const teeth: Part[] = [1.569, 1.561].map((y) => ({ kind: "curve", points: [[-0.03, y + 0.003, 0.064], [-0.016, y, 0.08], [0, y, 0.084], [0.016, y, 0.08], [0.03, y + 0.003, 0.064]], width: 0.0075, glow: 1.2 }));
  return [
    { kind: "ellipsoid", center: [0, 1.672, -0.012], radius: [0.0735, 0.0815, 0.0935], glow: 1.35 },
    { kind: "ellipsoid", center: [0, 1.607, 0.03], radius: [0.0535, 0.062, 0.052], glow: 0.7 },
    ...both([eye, { kind: "curve", points: jaw, width: 0.0125, glow: 1.15 }, { kind: "curve", points: cheek, width: 0.007, glow: 0.9 }]),
    { kind: "plate", points: [[0, 1.632, 0.086], [0.0115, 1.603, 0.083], [0, 1.597, 0.088], [-0.0115, 1.603, 0.083]], glow: 1 },
    ...teeth,
  ];
}

function arm(): Part[] {
  const { shoulder: s, elbow: e, wrist: w } = JOINT;
  const parts: Part[] = [
    { kind: "curve", points: [[0.018, 1.452, 0.062], [0.06, 1.462, 0.056], [0.11, 1.468, 0.024], [0.156, 1.474, -0.012], [0.182, 1.468, -0.024]], width: 0.0125, glow: 1.2 },
    { kind: "plate", points: [[0.176, 1.463, -0.04], [0.142, 1.452, -0.074], [0.076, 1.447, -0.1], [0.07, 1.392, -0.112], [0.093, 1.292, -0.112], [0.13, 1.372, -0.092], [0.162, 1.424, -0.052]], glow: 0.6 },
    { kind: "ellipsoid", center: [s[0] - 0.004, s[1] + 0.006, s[2]], radius: [0.0245, 0.0245, 0.0245], glow: 1.3 },
    { kind: "bone", from: s, to: e, profile: [[0, 0.02], [0.08, 0.0165], [0.2, 0.0112], [0.55, 0.0098], [0.85, 0.0125], [0.95, 0.021], [1, 0.0195]] },
    { kind: "bone", from: [e[0] + 0.009, e[1] - 0.008, e[2] + 0.006], to: [w[0] + 0.012, w[1] + 0.006, w[2] + 0.004], profile: [[0, 0.0105], [0.06, 0.0078], [0.4, 0.0066], [0.85, 0.0085], [1, 0.0135]] },
    { kind: "bone", from: [e[0] - 0.01, e[1] + 0.012, e[2] - 0.012], to: [w[0] - 0.013, w[1] + 0.008, w[2] - 0.004], profile: [[0, 0.0125], [0.1, 0.0092], [0.5, 0.0058], [0.9, 0.0052], [1, 0.0078]] },
  ];
  // 손목뼈·손가락
  for (let i = 0; i < 6; i++) parts.push({ kind: "ellipsoid", center: [w[0] - 0.012 + (i % 3) * 0.0125, w[1] - 0.008 - Math.floor(i / 3) * 0.0125, w[2] + 0.004], radius: [0.0066, 0.0066, 0.0066], glow: 0.9 });
  const tips: ReadonlyArray<readonly [number, number, number]> = [[0.05, 0.1, 0.052], [0.026, 0.176, 0.024], [0.012, 0.188, 0.012], [-0.002, 0.178, 0.002], [-0.015, 0.152, -0.006]];
  tips.forEach(([dx, len, dz], i) => {
    const b: Vec3 = [w[0] + 0.014 - i * 0.0075, w[1] - 0.026, w[2] + 0.008 - i * 0.002];
    const at = (t: number): Vec3 => [b[0] + dx * t, b[1] - (len - 0.026) * t, b[2] + dz * t];
    const cuts = i === 0 ? [0, 0.42, 0.74, 1] : [0, 0.45, 0.72, 0.88, 1];
    for (let k = 1; k < cuts.length; k++) parts.push({ kind: "bone", from: at(cuts[k - 1]! + 0.015), to: at(cuts[k]! - 0.015), profile: [[0, 0.0056], [0.3, 0.0034], [0.75, 0.0032], [1, 0.0048]] });
  });
  return both(parts);
}

function pelvis(): Part[] {
  const wing: Vec3[] = [[0.03, 1.018, -0.066], [0.06, 1.05, -0.066], [0.1, 1.062, -0.038], [0.13, 1.044, 0.006], [0.136, 1.012, 0.04], [0.12, 0.984, 0.044], [0.112, 0.95, 0.03], [0.086, 0.945, 0.012], [0.06, 0.962, -0.02], [0.036, 0.975, -0.056]];
  const ring: Vec3[] = [];
  for (let k = 0; k <= 18; k++) {
    const a = (k / 18) * Math.PI * 2;
    ring.push([0.05 + 0.029 * Math.cos(a), 0.888 + 0.034 * Math.sin(a), 0.026 - 0.028 * Math.cos(a)]);
  }
  return [
    ...both([
      { kind: "plate", points: wing, glow: 1.1 },
      { kind: "curve", points: wing.slice(0, 6), width: 0.012, glow: 1.2 },
      { kind: "curve", points: ring, width: 0.0125, glow: 1 },
      { kind: "curve", points: [[0.086, 0.94, 0.02], [0.05, 0.93, 0.05], [0.012, 0.914, 0.062]], width: 0.0125, glow: 1 },
    ]),
    { kind: "plate", points: [[-0.044, 1.014, -0.06], [0.044, 1.014, -0.06], [0.032, 0.97, -0.085], [0.012, 0.915, -0.088], [0, 0.885, -0.07], [-0.012, 0.915, -0.088], [-0.032, 0.97, -0.085]], glow: 1.2 },
    { kind: "ellipsoid", center: [0, 0.912, 0.063], radius: [0.009, 0.018, 0.009], glow: 0.7 },
  ];
}

function leg(): Part[] {
  const { hip: h, knee: k, ankle: a } = JOINT;
  const parts: Part[] = [
    { kind: "ellipsoid", center: h, radius: [0.0235, 0.0235, 0.0235], glow: 1.4 },
    { kind: "bone", from: h, to: [0.134, 0.876, -0.006], profile: [[0, 0.014], [0.5, 0.0125], [1, 0.02]] },
    { kind: "bone", from: [0.138, 0.892, -0.008], to: [k[0], k[1] + 0.012, k[2] - 0.006], profile: [[0, 0.0115], [0.05, 0.02], [0.13, 0.0165], [0.35, 0.0128], [0.65, 0.0128], [0.86, 0.0178], [0.95, 0.031], [1, 0.0285]] },
    { kind: "ellipsoid", center: [k[0], k[1] + 0.022, k[2] + 0.034], radius: [0.0185, 0.0205, 0.01], glow: 1 },
    { kind: "bone", from: [k[0] - 0.002, k[1] - 0.014, k[2] - 0.004], to: a, profile: [[0, 0.0305], [0.05, 0.028], [0.14, 0.0165], [0.45, 0.0112], [0.82, 0.0108], [0.95, 0.0165], [1, 0.0175]] },
    { kind: "bone", from: [k[0] + 0.034, k[1] - 0.04, k[2] - 0.022], to: [a[0] + 0.024, a[1] - 0.012, a[2] - 0.006], profile: [[0, 0.009], [0.06, 0.0052], [0.85, 0.0052], [0.96, 0.0088], [1, 0.006]] },
    { kind: "ellipsoid", center: [a[0], 0.056, -0.012], radius: [0.0195, 0.017, 0.026], glow: 1 },
    { kind: "ellipsoid", center: [a[0], 0.029, -0.054], radius: [0.0185, 0.021, 0.031], glow: 1 },
    { kind: "ellipsoid", center: [a[0] + 0.002, 0.038, 0.026], radius: [0.0255, 0.0145, 0.022], glow: 0.9 },
  ];
  for (let i = 0; i < 5; i++) {
    const x0 = a[0] - 0.018 + i * 0.0092;
    const x1 = a[0] - 0.024 + i * 0.0148;
    const z1 = 0.118 - i * 0.009;
    parts.push({ kind: "bone", from: [x0, 0.034, 0.046], to: [x1, 0.015, z1], profile: [[0, 0.0062], [0.4, 0.0038], [1, 0.006]] });
    parts.push({ kind: "bone", from: [x1, 0.013, z1 + 0.004], to: [x1 + 0.001 * i, 0.009, z1 + (i === 0 ? 0.046 : 0.034)], profile: [[0, 0.0052], [0.5, 0.0036], [1, 0.0044]] });
  }
  return both(parts);
}

export function buildSkeleton(): Part[] {
  return [
    ...skull(),
    ...spine(),
    ...ribs(),
    { kind: "bone", from: [0, 1.458, 0.074], to: [0, 1.252, 0.112], profile: [[0, 0.0235], [0.2, 0.0185], [0.27, 0.0125], [0.7, 0.0165], [0.86, 0.0125], [1, 0.0045]], glow: 1.2 },
    ...pelvis(),
    ...arm(),
    ...leg(),
  ];
}

export function buildFlesh(): Flesh[] {
  const { shoulder: s, elbow: e, wrist: w, hip: h, knee: k, ankle: a } = JOINT;
  const side: Flesh[] = [
    { from: [0.05, 1.468, -0.02], to: [s[0] + 0.004, s[1] + 0.002, s[2]], r0: 0.05, r1: 0.05 },
    { from: s, to: e, r0: 0.05, r1: 0.036 },
    { from: e, to: [lerp(e[0], w[0], 0.3), lerp(e[1], w[1], 0.3), 0], r0: 0.036, r1: 0.04 },
    { from: [lerp(e[0], w[0], 0.3), lerp(e[1], w[1], 0.3), 0], to: w, r0: 0.04, r1: 0.024 },
    { from: w, to: [w[0] + 0.016, w[1] - 0.12, w[2] + 0.02], r0: 0.026, r1: 0.031 },
    { from: [0.092, 1.4, -0.005], to: [0.072, 1.12, 0], r0: 0.077, r1: 0.066 },
    { from: [0.072, 1.12, 0], to: [0.086, 0.95, 0], r0: 0.066, r1: 0.088 },
    { from: [h[0] + 0.004, h[1], h[2]], to: [k[0], k[1] + 0.03, k[2]], r0: 0.09, r1: 0.054 },
    { from: [k[0], k[1] + 0.03, k[2]], to: [k[0] + 0.002, 0.37, -0.02], r0: 0.054, r1: 0.056 },
    { from: [k[0] + 0.002, 0.37, -0.02], to: a, r0: 0.056, r1: 0.032 },
    { from: [a[0], 0.034, -0.05], to: [a[0] + 0.004, 0.022, 0.12], r0: 0.034, r1: 0.024 },
  ];
  const mirrored = side.map((f) => ({ ...f, from: mirror(f.from), to: mirror(f.to) }));
  return [
    ...side,
    ...mirrored,
    { from: [0, 1.69, -0.008], to: [0, 1.6, 0.012], r0: 0.092, r1: 0.07 },
    { from: [0, 1.6, 0], to: [0, 1.45, -0.02], r0: 0.055, r1: 0.062 },
    { from: [0, 1.42, 0.01], to: [0, 1.0, 0.004], r0: 0.09, r1: 0.09 },
  ];
}
