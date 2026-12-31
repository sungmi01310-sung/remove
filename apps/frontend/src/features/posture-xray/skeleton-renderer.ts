import { buildFlesh, buildSkeleton, type Flesh, type Part, type Vec3 } from "./skeleton-model";

/** 측정 각도를 그대로 그린 선(과장 없음)과 기준선 */
export type MeasureLine = { from: Vec3; to: Vec3; refFrom: Vec3; refTo: Vec3 };
export type RenderOptions = { width: number; height: number; dpr: number; yaw: number; highlight: Vec3[]; line: MeasureLine | null };
type P2 = { x: number; y: number; s: number; z: number };

const ICE = "190,238,255";
const GOLD = "255,222,120";
const PARTS: Part[] = buildSkeleton();
const FLESH: Flesh[] = buildFlesh();
const CAMERA = 4.2;
const TOP = 1.79;

/** yaw 0 = 정면, 90° = 사람의 왼쪽 측면이 보임 */
export function createProjector(width: number, height: number, yaw: number) {
  const unit = Math.min((height * 0.9) / TOP, width / 0.86);
  const cx = width / 2;
  const floor = height * 0.5 + (unit * TOP) / 2;
  const c = Math.cos(yaw);
  const n = Math.sin(yaw);
  const project = ([x, y, z]: Vec3): P2 => {
    const depth = x * n + z * c;
    const s = (unit * CAMERA) / (CAMERA - depth);
    return { x: cx + (x * c - z * n) * s, y: floor - unit * 0.9 - (y - 0.9) * s, s, z: depth };
  };
  return { project, unit, floor, cx, cos: c, sin: n };
}
type Projector = ReturnType<typeof createProjector>;

/** 뒤쪽일수록 어둡게 */
const shade = (z: number) => Math.max(0.42, Math.min(1, 0.76 + z * 1.9));

function capsulePath(path: Path2D, a: P2, b: P2, ra: number, rb: number) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  for (const [p, r] of [[a, ra], [b, rb]] as const) {
    path.moveTo(p.x + r, p.y);
    path.arc(p.x, p.y, r, 0, Math.PI * 2);
  }
  // 원(시계 방향)과 같은 감김 방향이어야 겹친 부분이 비지 않는다
  path.moveTo(a.x - nx * ra, a.y - ny * ra);
  path.lineTo(b.x - nx * rb, b.y - ny * rb);
  path.lineTo(b.x + nx * rb, b.y + ny * rb);
  path.lineTo(a.x + nx * ra, a.y + ny * ra);
  path.closePath();
}

function smoothPath(ctx: CanvasRenderingContext2D, pts: P2[], close = false) {
  ctx.beginPath();
  const n = pts.length;
  if (close) {
    const mid = (i: number) => ({ x: (pts[i % n]!.x + pts[(i + 1) % n]!.x) / 2, y: (pts[i % n]!.y + pts[(i + 1) % n]!.y) / 2 });
    const m0 = mid(n - 1);
    ctx.moveTo(m0.x, m0.y);
    for (let i = 0; i < n; i++) {
      const m = mid(i);
      ctx.quadraticCurveTo(pts[i]!.x, pts[i]!.y, m.x, m.y);
    }
    ctx.closePath();
    return;
  }
  ctx.moveTo(pts[0]!.x, pts[0]!.y);
  for (let i = 1; i < n - 1; i++) ctx.quadraticCurveTo(pts[i]!.x, pts[i]!.y, (pts[i]!.x + pts[i + 1]!.x) / 2, (pts[i]!.y + pts[i + 1]!.y) / 2);
  ctx.lineTo(pts[n - 1]!.x, pts[n - 1]!.y);
}

function profileRadius(profile: ReadonlyArray<readonly [number, number]>, t: number): number {
  for (let i = 1; i < profile.length; i++) {
    const [t1, r1] = profile[i]!;
    const [t0, r0] = profile[i - 1]!;
    if (t <= t1) {
      const u = (t - t0) / (t1 - t0 || 1);
      return r0 + (r1 - r0) * u * u * (3 - 2 * u);
    }
  }
  return profile.at(-1)![1];
}

function drawPart(ctx: CanvasRenderingContext2D, part: Part, pj: Projector) {
  const g = part.glow ?? 1;
  if (part.kind === "ellipsoid") {
    const p = pj.project(part.center);
    const [rx, ry, rz] = part.radius;
    const w = Math.hypot(rx * pj.cos, rz * pj.sin) * p.s;
    const h = ry * p.s;
    const a = g * shade(p.z);
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.scale(w, h);
    const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, 1.08);
    grad.addColorStop(0, `rgba(${ICE},${0.15 * a})`);
    grad.addColorStop(0.62, `rgba(${ICE},${0.24 * a})`);
    grad.addColorStop(0.89, `rgba(${ICE},${Math.min(0.72, 0.56 * a)})`);
    grad.addColorStop(1, `rgba(${ICE},0)`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, 1.08, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }
  if (part.kind === "bone") {
    const a = pj.project(part.from);
    const b = pj.project(part.to);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const steps = part.profile.length > 4 ? 22 : 8;
    const left: P2[] = [];
    const right: P2[] = [];
    let max = 0;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const s = a.s + (b.s - a.s) * t;
      const r = profileRadius(part.profile, t) * s * (i === 0 || i === steps ? 0.72 : 1);
      max = Math.max(max, r);
      const x = a.x + dx * t;
      const y = a.y + dy * t;
      left.push({ x: x + nx * r, y: y + ny * r, s, z: 0 });
      right.push({ x: x - nx * r, y: y - ny * r, s, z: 0 });
    }
    const alpha = g * shade((a.z + b.z) / 2);
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const grad = ctx.createLinearGradient(mx + nx * max, my + ny * max, mx - nx * max, my - ny * max);
    grad.addColorStop(0, `rgba(${ICE},${0.5 * alpha})`);
    grad.addColorStop(0.5, `rgba(${ICE},${0.34 * alpha})`);
    grad.addColorStop(1, `rgba(${ICE},${0.5 * alpha})`);
    smoothPath(ctx, [...left, ...right.reverse()], true);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.strokeStyle = `rgba(${ICE},${Math.min(0.85, 0.62 * alpha)})`;
    ctx.lineWidth = Math.max(0.6, 0.0026 * a.s);
    ctx.stroke();
    return;
  }
  const pts = part.points.map(pj.project);
  if (part.kind === "plate") {
    const alpha = g * shade(pts.reduce((m, p) => m + p.z, 0) / pts.length);
    smoothPath(ctx, pts, true);
    ctx.fillStyle = `rgba(${ICE},${0.2 * alpha})`;
    ctx.fill();
    ctx.strokeStyle = `rgba(${ICE},${0.5 * alpha})`;
    ctx.lineWidth = Math.max(0.6, 0.0034 * pts[0]!.s);
    ctx.stroke();
    return;
  }
  // 곡선: 앞뒤 밝기가 다르게 보이도록 나누어 그린다(굵고 옅은 층 + 가늘고 밝은 층)
  const chunk = pts.length > 12 ? 6 : pts.length;
  ctx.lineCap = "round";
  for (let i = 0; i < pts.length - 1; i += chunk - 1) {
    const seg = pts.slice(i, i + chunk);
    if (seg.length < 2) break;
    const alpha = g * shade(seg.reduce((m, p) => m + p.z, 0) / seg.length);
    const w = part.width * seg[0]!.s;
    smoothPath(ctx, seg);
    ctx.lineCap = pts.length > 12 ? "butt" : "round";
    ctx.strokeStyle = `rgba(${ICE},${0.34 * alpha})`;
    ctx.lineWidth = w;
    ctx.stroke();
    ctx.strokeStyle = `rgba(${ICE},${0.4 * alpha})`;
    ctx.lineWidth = Math.max(0.5, w * 0.42);
    ctx.stroke();
  }
}

function drawFloor(ctx: CanvasRenderingContext2D, pj: Projector) {
  ctx.lineWidth = 1;
  // 바닥은 카메라 높이에서 살짝 내려다본 듯한 타원으로 단순하게 표시한다
  for (const [r, alpha] of [[0.17, 0.3], [0.27, 0.2], [0.37, 0.12]] as const) {
    ctx.strokeStyle = `rgba(120,200,225,${alpha})`;
    ctx.beginPath();
    ctx.ellipse(pj.cx, pj.floor + 2, r * pj.unit, r * pj.unit * 0.15, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  // 정면 방향 표시(모형이 바라보는 쪽)
  const k = 0.15;
  const tip = { x: pj.cx - pj.sin * 0.4 * pj.unit, y: pj.floor + 2 + pj.cos * 0.4 * pj.unit * k };
  ctx.fillStyle = "rgba(120,200,225,0.75)";
  ctx.beginPath();
  ctx.arc(tip.x, tip.y, 3, 0, Math.PI * 2);
  ctx.fill();
}

/** 배경은 투명하게 두고 모형만 그린다 */
export function renderSkeleton(ctx: CanvasRenderingContext2D, o: RenderOptions) {
  const pj = createProjector(o.width, o.height, o.yaw);
  ctx.setTransform(o.dpr, 0, 0, o.dpr, 0, 0);
  ctx.clearRect(0, 0, o.width, o.height);
  ctx.globalCompositeOperation = "source-over";
  drawFloor(ctx, pj);

  // 살 윤곽: 가장자리만 밝게(X-ray의 연부 조직처럼)
  const body = new Path2D();
  for (const f of FLESH) {
    const a = pj.project(f.from);
    const b = pj.project(f.to);
    capsulePath(body, a, b, f.r0 * a.s, f.r1 * b.s);
  }
  const layer = document.createElement("canvas");
  layer.width = Math.round(o.width * o.dpr);
  layer.height = Math.round(o.height * o.dpr);
  const lc = layer.getContext("2d");
  if (lc) {
    lc.scale(o.dpr, o.dpr);
    lc.fillStyle = `rgb(${ICE})`;
    lc.fill(body);
    const copy = document.createElement("canvas");
    copy.width = layer.width;
    copy.height = layer.height;
    copy.getContext("2d")?.drawImage(layer, 0, 0);
    lc.setTransform(1, 0, 0, 1, 0, 0);
    if ("filter" in lc) {
      lc.globalCompositeOperation = "destination-out";
      lc.filter = `blur(${0.017 * pj.unit * o.dpr}px)`;
      lc.drawImage(copy, 0, 0);
      lc.filter = "none";
    }
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 0.085;
    ctx.drawImage(copy, 0, 0);
    ctx.globalAlpha = "filter" in lc ? 0.42 : 0.06;
    ctx.drawImage(layer, 0, 0);
    ctx.restore();
  }

  ctx.globalCompositeOperation = "lighter";
  for (const p of PARTS) drawPart(ctx, p, pj);

  // 번짐(지원하는 브라우저에서만)
  if ("filter" in ctx) {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 0.5;
    ctx.filter = `blur(${0.011 * pj.unit * o.dpr}px)`;
    ctx.drawImage(ctx.canvas, 0, 0);
    ctx.restore();
  }

  for (const h of o.highlight) {
    const p = pj.project(h);
    const r = 0.062 * p.s;
    const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
    grad.addColorStop(0, `rgba(${GOLD},0.85)`);
    grad.addColorStop(0.35, `rgba(${GOLD},0.42)`);
    grad.addColorStop(1, `rgba(${GOLD},0)`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalCompositeOperation = "source-over";
  if (o.line) {
    const seg = (from: Vec3, to: Vec3, color: string, dash: number[], width: number) => {
      const a = pj.project(from);
      const b = pj.project(to);
      ctx.strokeStyle = color;
      ctx.setLineDash(dash);
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    };
    ctx.lineCap = "round";
    seg(o.line.refFrom, o.line.refTo, "rgba(214,236,245,0.75)", [3, 6], 1.25);
    seg(o.line.from, o.line.to, `rgb(${GOLD})`, [], 2.5);
    ctx.setLineDash([]);
  }
}
