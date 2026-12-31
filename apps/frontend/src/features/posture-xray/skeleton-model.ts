/**
 * 표준 골격 모형 파일(public/xray/skeleton.bin)의 관절 위치와 읽기. 환자의 뼈나 체형을 나타내지 않는다.
 * 원본: BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International.
 * 좌표: x+ = 사람의 왼쪽(정면에서 화면 오른쪽), y+ = 위, z+ = 앞. 단위는 미터.
 */
export type Vec3 = readonly [x: number, y: number, z: number];

export const MODEL_URL = "/xray/skeleton.bin";

/** 관절 위치(왼쪽 기준). scripts/build-xray-model.mjs --joints 가 모형에서 잰 값 */
export const JOINT = {
  ear: [0.067, 1.601, 0.008],
  shoulder: [0.165, 1.394, 0.002],
  elbow: [0.209, 1.117, -0.007],
  wrist: [0.263, 0.89, 0.04],
  hip: [0.071, 0.89, 0.004],
  knee: [0.072, 0.461, 0.006],
  ankle: [0.07, 0.064, 0.002],
} as const satisfies Record<string, Vec3>;

export type PartName = "bone" | "cartilage" | "skin";
export type ModelPart = { name: PartName; positions: Float32Array<ArrayBuffer>; indices: Uint16Array<ArrayBuffer> };
type Header = { scale: number; parts: { name: PartName; vertices: number; indices: number }[] };

/** 압축을 푼 모형 파일을 부위별 좌표와 삼각형 번호로 나눈다 */
export function parseModel(buf: ArrayBuffer): ModelPart[] {
  const headLength = new DataView(buf).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, headLength))) as Header;
  let at = 4 + headLength;
  const positions = head.parts.map((p) => {
    const raw = new Int16Array(buf, at, p.vertices * 3);
    at += raw.byteLength;
    return Float32Array.from(raw, (v) => v * head.scale);
  });
  return head.parts.map((p, i) => {
    const indices = new Uint16Array(buf, at, p.indices);
    at += indices.byteLength;
    return { name: p.name, positions: positions[i]!, indices };
  });
}

let pending: Promise<ModelPart[]> | null = null;
/** 한 번만 내려받는다. 실패하면 다음에 다시 시도한다 */
export function loadModel(): Promise<ModelPart[]> {
  pending ??= fetch(MODEL_URL)
    .then((res) => {
      if (!res.ok || !res.body) throw new Error(`XRAY_MODEL_${res.status}`);
      return new Response(res.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
    })
    .then(parseModel)
    .catch((e: unknown) => {
      pending = null;
      throw e;
    });
  return pending;
}
