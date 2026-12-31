/**
 * 자세 결과 화면의 표준 골격 모형 파일(apps/frontend/public/xray/skeleton.bin)을 만든다.
 *
 *   node scripts/build-xray-model.mjs <BodyParts3D OBJ 폴더>
 *
 * 원본: BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International
 *   https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/partof_BP3D_4.0_obj_99.zip
 *   sha256 1fba9424c85fafa28ccebf939fd4a6b36cce216f51ae5936f790b0419cccee11
 * 바꾼 점: 뼈·연골·피부만 골라 삼각형 수를 줄이고, 피부는 세부가 남지 않게 매끈하게 만들고, 축과 단위를 바꿨다.
 *
 * 형식(gzip): uint32 머리말 길이 → JSON 머리말 → 부위별 int16 좌표(x,y,z) → 부위별 uint16 삼각형 번호
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { MeshoptSimplifier } from "three/examples/jsm/libs/meshopt_simplifier.module.js";

const SRC = process.argv[2];
if (!SRC) throw new Error("사용법: node scripts/build-xray-model.mjs <OBJ 폴더>");
const OUT = join(import.meta.dirname, "../apps/frontend/public/xray/skeleton.bin");
const SKIN = "FJ2810";
const SCALE = 1 / 16000; // int16 한 칸 = 0.0625 mm

/** OBJ(mm, x+ = 왼쪽, y- = 앞, z+ = 위) → 미터, x+ = 왼쪽, y+ = 위, z+ = 앞. 같은 자리의 점은 합친다 */
function load(id) {
  const text = readFileSync(join(SRC, `${id}.obj`), "utf8");
  const at = new Map();
  const remap = [];
  const pos = [];
  const idx = [];
  for (const line of text.split("\n")) {
    if (line.startsWith("v ")) {
      const [x, y, z] = line.slice(2).trim().split(/\s+/).map(Number);
      const key = `${x},${y},${z}`;
      if (!at.has(key)) {
        at.set(key, pos.length / 3);
        pos.push(x / 1000, z / 1000 + 0.078, -(y + 75) / 1000);
      }
      remap.push(at.get(key));
    } else if (line.startsWith("f ")) {
      const f = line.slice(2).trim().split(/\s+/).map((s) => remap[parseInt(s, 10) - 1]);
      for (let k = 2; k < f.length; k++) if (f[0] !== f[k - 1] && f[k - 1] !== f[k] && f[0] !== f[k]) idx.push(f[0], f[k - 1], f[k]);
    }
  }
  return { name: /English name : (.*)/.exec(text)?.[1].trim() ?? id, pos: new Float32Array(pos), idx: new Uint32Array(idx) };
}

function neighbours({ pos, idx }) {
  const adj = Array.from({ length: pos.length / 3 }, () => new Set());
  for (let i = 0; i < idx.length; i += 3) for (let k = 0; k < 3; k++) adj[idx[i + k]].add(idx[i + ((k + 1) % 3)]).add(idx[i + ((k + 2) % 3)]);
  return adj;
}

/** 이어진 덩어리 중 가장 큰 것(바깥 피부)만 남긴다 */
function largest(mesh) {
  const adj = neighbours(mesh);
  const group = new Int32Array(adj.length).fill(-1);
  const count = [];
  for (let s = 0; s < adj.length; s++) {
    if (group[s] >= 0) continue;
    const g = count.push(0) - 1;
    const stack = [s];
    group[s] = g;
    while (stack.length) {
      const v = stack.pop();
      count[g]++;
      for (const n of adj[v]) if (group[n] < 0) stack.push(((group[n] = g), n));
    }
  }
  const best = count.indexOf(Math.max(...count));
  const idx = [];
  for (let i = 0; i < mesh.idx.length; i += 3) if (group[mesh.idx[i]] === best) idx.push(...mesh.idx.subarray(i, i + 3));
  return { ...mesh, idx: new Uint32Array(idx) };
}

/** 라플라시안 평활화. weight(x,y,z)로 부위별 세기를 정한다 */
function smooth(mesh, rounds, weight) {
  const adj = neighbours(mesh).map((s) => [...s]);
  const p = mesh.pos;
  const w = Float32Array.from(adj, (_, i) => weight(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]));
  for (let r = 0; r < rounds; r++) {
    const old = p.slice();
    for (let i = 0; i < adj.length; i++) {
      if (!adj[i].length || !w[i]) continue;
      for (let k = 0; k < 3; k++) {
        let m = 0;
        for (const n of adj[i]) m += old[n * 3 + k];
        p[i * 3 + k] = old[i * 3 + k] + w[i] * (m / adj[i].length - old[i * 3 + k]);
      }
    }
  }
}

function simplify(mesh, targetTriangles, error) {
  const [idx] = MeshoptSimplifier.simplify(mesh.idx, mesh.pos, 3, Math.min(mesh.idx.length, targetTriangles * 3), error, ["ErrorAbsolute"]);
  const map = new Map();
  const pos = [];
  const out = Array.from(idx, (v) => {
    if (!map.has(v)) {
      map.set(v, pos.length / 3);
      pos.push(...mesh.pos.subarray(v * 3, v * 3 + 3));
    }
    return map.get(v);
  });
  return { pos, idx: out };
}

await MeshoptSimplifier.ready;
const parts = { bone: { pos: [], idx: [] }, cartilage: { pos: [], idx: [] }, skin: { pos: [], idx: [] } };
const add = (name, m) => {
  const base = parts[name].pos.length / 3;
  for (const v of m.pos) parts[name].pos.push(v);
  for (const i of m.idx) parts[name].idx.push(i + base);
};
const source = {};
for (let n = 3152; n <= 3395; n++) {
  let mesh;
  try {
    mesh = load(`FJ${n}`);
  } catch (e) {
    if (e.code === "ENOENT") continue;
    throw e;
  }
  source[mesh.name.toLowerCase()] = mesh.pos;
  const soft = /costal cartilage|intervertebral/i.test(mesh.name);
  add(soft ? "cartilage" : "bone", simplify(mesh, soft ? 160 : 200, soft ? 0.0012 : 0.00045));
}
const skin = largest(load(SKIN));
// 몸은 옅은 윤곽으로만 쓴다: 얼굴·몸의 세부가 드러나지 않게 전체를 고르고, 골반 앞쪽은 더 평평하게 만든다
smooth(skin, 60, () => 0.6);
smooth(skin, 900, (x, y) => (y > 0.68 && y < 0.98 && Math.abs(x) < 0.13 ? 0.8 : 0));
smooth(skin, 40, () => 0.6);
add("skin", simplify(skin, 9000, 0.02));

const header = { scale: SCALE, parts: [] };
const chunks = [];
for (const [name, m] of Object.entries(parts)) {
  if (m.pos.length / 3 > 65535) throw new Error(`${name}: 점이 너무 많음(${m.pos.length / 3})`);
  header.parts.push({ name, vertices: m.pos.length / 3, indices: m.idx.length });
  chunks.push([Int16Array.from(m.pos, (v) => Math.round(v / SCALE)), Uint16Array.from(m.idx)]);
}
const json = Buffer.from(JSON.stringify(header).padEnd(Math.ceil((JSON.stringify(header).length + 4) / 4) * 4 - 0, " "));
const len = Buffer.alloc(4);
len.writeUInt32LE(json.length);
const bytes = (a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength);
const raw = Buffer.concat([len, json, ...chunks.map((c) => bytes(c[0])), ...chunks.map((c) => bytes(c[1]))]);
const gz = gzipSync(raw, { level: 9 });
writeFileSync(OUT, gz);
console.log(JSON.stringify(header), `${(raw.length / 1024).toFixed(0)} KB → ${(gz.length / 1024).toFixed(0)} KB`);

// skeleton-model.ts의 관절 위치·척추 굽이를 정할 때 참고하는 값
const box = (pos, keep = () => true) => {
  const lo = [9, 9, 9];
  const hi = [-9, -9, -9];
  for (let i = 0; i < pos.length; i += 3) {
    if (!keep(pos[i], pos[i + 1], pos[i + 2])) continue;
    for (let k = 0; k < 3; k++) ((lo[k] = Math.min(lo[k], pos[i + k])), (hi[k] = Math.max(hi[k], pos[i + k])));
  }
  return { lo, hi, mid: lo.map((v, k) => (v + hi[k]) / 2) };
};
const find = (n) => source[n] ?? (() => { throw new Error(`${n} 없음: ${Object.keys(source).join(", ")}`); })();
if (process.argv.includes("--joints")) {
  for (const s of ["left", "right"]) {
    const h = find(`${s} humerus`), f = find(`${s} femur`), r = find(`${s} radius`), a = find(`${s} talus`), t = find(`${s} temporal bone`);
    const H = box(h), F = box(f), R = box(r), T = box(t), sign = s === "left" ? 1 : -1;
    const inner = Math.min(Math.abs(F.lo[0]), Math.abs(F.hi[0]));
    const show = (n, b) => console.log(s, n, b.mid.map((v) => v.toFixed(3)).join(", "));
    show("shoulder", box(h, (_, y) => y > H.hi[1] - 0.042));
    show("elbow", box(h, (_, y) => y < H.lo[1] + 0.02));
    show("wrist", box(r, (_, y) => y < R.lo[1] + 0.012));
    show("hip", box(f, (x, y) => y > F.hi[1] - 0.06 && x * sign < inner + 0.046));
    show("knee", box(f, (_, y) => y < F.lo[1] + 0.03));
    show("ankle", box(a));
    show("ear", box(t, (x) => Math.abs(x) > Math.max(Math.abs(T.lo[0]), Math.abs(T.hi[0])) - 0.012));
  }
  for (const [n, p] of Object.entries(source)) if (/intervertebral|sacrum|atlas/.test(n)) console.log(n, box(p).mid.map((v) => v.toFixed(3)).join(", "));
}
