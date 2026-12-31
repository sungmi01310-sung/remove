import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  EqualDepth,
  Group,
  Mesh,
  MeshBasicMaterial,
  NormalBlending,
  PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  Scene,
  ShaderMaterial,
  Vector3,
  WebGLRenderer,
} from "three";
import type { ModelPart, Vec3 } from "./skeleton-model";

/** 측정 각도를 그대로 그린 선(과장 없음)과 기준선 */
export type MeasureLine = { from: Vec3; to: Vec3; refFrom: Vec3; refTo: Vec3 };
export type SceneState = { width: number; height: number; dpr: number; yaw: number; highlight: Vec3[]; line: MeasureLine | null };

const ICE = new Color("#c9f3ff");
const GOLD = new Color("#ffdc6e");
const MAX_HIGHLIGHT = 4;
const HEIGHT = 1.72;
const FOV = 22;

const VERTEX = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vView;
  varying vec3 vPos;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalMatrix * normal;
    vView = -mv.xyz;
    vPos = position;
    gl_Position = projectionMatrix * mv;
  }`;

/** 가장자리가 밝은 X-ray 느낌. 앞쪽 면은 음영을 넣어 입체로 보이게 하고, 측정 관절 근처는 노랗게 밝힌다 */
const BONE_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uGold;
  uniform vec3 uSpots[${MAX_HIGHLIGHT}];
  uniform int uSpotCount;
  uniform float uSolid;
  uniform float uStrength;
  varying vec3 vNormal;
  varying vec3 vView;
  varying vec3 vPos;
  void main() {
    vec3 n = normalize(vNormal);
    vec3 v = normalize(vView);
    float facing = abs(dot(n, v));
    float rim = pow(1.0 - facing, 1.6);
    float light = 0.5 + 0.5 * dot(n, normalize(vec3(-0.35, 0.65, 0.7)));
    float spot = 0.0;
    for (int i = 0; i < ${MAX_HIGHLIGHT}; i++) {
      if (i >= uSpotCount) break;
      spot = max(spot, 1.0 - smoothstep(0.035, 0.085, distance(vPos, uSpots[i])));
    }
    vec3 base = mix(uColor, uGold, spot);
    vec3 deep = mix(vec3(0.05, 0.25, 0.37), vec3(0.62, 0.45, 0.12), spot);
    vec3 solid = mix(deep, base, clamp(0.12 + 0.78 * light * light + 0.6 * rim, 0.0, 1.0));
    vec3 color = mix(base, solid, uSolid);
    float alpha = mix(0.12 + 0.6 * rim, 0.74 + 0.2 * rim, uSolid) * uStrength;
    gl_FragColor = vec4(color, alpha);
    #include <colorspace_fragment>
  }`;

const SKIN_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  varying vec3 vNormal;
  varying vec3 vView;
  void main() {
    float rim = pow(1.0 - abs(dot(normalize(vNormal), normalize(vView))), 2.2);
    gl_FragColor = vec4(uColor, 0.09 + 0.62 * rim);
    #include <colorspace_fragment>
  }`;

const FLOOR_FRAGMENT = /* glsl */ `
  varying vec3 vPos;
  void main() {
    vec2 cell = vPos.xy / 0.2;
    vec2 d = abs(fract(cell - 0.5) - 0.5) / fwidth(cell);
    float line = 1.0 - min(min(d.x, d.y), 1.0);
    float fade = 1.0 - smoothstep(0.2, 0.95, length(vPos.xy));
    gl_FragColor = vec4(vec3(0.42, 0.78, 0.9), line * fade * 0.5);
    #include <colorspace_fragment>
  }`;

const GLOW_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  varying vec3 vPos;
  void main() {
    float a = max(0.0, 1.0 - length(vPos.xy) * 2.0);
    gl_FragColor = vec4(uColor, a * a * 0.62);
    #include <colorspace_fragment>
  }`;

/** yaw 0 = 정면, 90° = 사람의 왼쪽 측면이 카메라를 향한다 */
export const modelRotation = (yaw: number) => -yaw;

/** 키 전체와 벌린 팔이 모두 들어오는 카메라 거리 */
export function cameraDistance(aspect: number): number {
  const half = Math.tan((FOV * Math.PI) / 360);
  return Math.max((HEIGHT / 2 + 0.07) / half, 0.4 / (half * aspect)) + 0.12;
}

/** 표준 골격 모형 장면. 상태가 바뀔 때만 다시 그린다 */
export class SkeletonScene {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(FOV, 1, 0.5, 12);
  private readonly body = new Group();
  private readonly glows: Mesh[] = [];
  private readonly lines = new Group();
  private readonly spots = { uSpots: { value: Array.from({ length: MAX_HIGHLIGHT }, () => new Vector3()) }, uSpotCount: { value: 0 } };
  private readonly rod = new CylinderGeometry(1, 1, 1, 8);
  private readonly gold = new MeshBasicMaterial({ color: GOLD, depthTest: false, transparent: true });
  private readonly pale = new MeshBasicMaterial({ color: "#d6ecf5", depthTest: false, transparent: true, opacity: 0.75 });

  /** WebGL을 쓸 수 없으면 예외를 던진다 */
  constructor(canvas: HTMLCanvasElement, parts: ModelPart[]) {
    this.renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true });
    this.scene.add(this.body);
    this.body.add(this.lines);

    const floor = new Mesh(new PlaneGeometry(3.2, 3.2), this.shader(FLOOR_FRAGMENT, {}));
    floor.rotation.x = -Math.PI / 2;
    floor.renderOrder = 0;
    this.body.add(floor);

    for (const part of parts) {
      const geometry = new BufferGeometry();
      geometry.setAttribute("position", new BufferAttribute(part.positions, 3));
      geometry.setIndex(new BufferAttribute(part.indices, 1));
      geometry.computeVertexNormals();
      if (part.name === "skin") this.addSkin(geometry);
      else if (part.name === "cartilage") this.addCartilage(geometry);
      else this.addBone(geometry);
    }
    const quad = new PlaneGeometry(1, 1);
    for (let i = 0; i < MAX_HIGHLIGHT; i++) {
      const glow = new Mesh(quad, this.shader(GLOW_FRAGMENT, { uColor: { value: GOLD } }, { blending: AdditiveBlending, depthTest: false }));
      glow.scale.setScalar(0.2);
      glow.renderOrder = 6;
      this.glows.push(glow);
      this.body.add(glow);
    }
  }

  private shader(fragmentShader: string, uniforms: ShaderMaterial["uniforms"], extra: Partial<ShaderMaterial> = {}) {
    const material = new ShaderMaterial({ vertexShader: VERTEX, fragmentShader, uniforms, transparent: true, depthWrite: false, blending: NormalBlending });
    return Object.assign(material, extra);
  }

  private put(geometry: BufferGeometry, material: ShaderMaterial | MeshBasicMaterial, order: number) {
    const mesh = new Mesh(geometry, material);
    mesh.renderOrder = order;
    this.body.add(mesh);
    return mesh;
  }

  /** 몸 윤곽: 가장 앞쪽 면만 옅게 칠한 뒤 깊이를 지워 안쪽 뼈를 가리지 않게 한다 */
  private addSkin(geometry: BufferGeometry) {
    this.put(geometry, new MeshBasicMaterial({ colorWrite: false, transparent: true }), 1);
    const outline = this.put(geometry, this.shader(SKIN_FRAGMENT, { uColor: { value: new Color("#6fc4e4") } }, { depthFunc: EqualDepth }), 2);
    outline.onAfterRender = (renderer) => renderer.clearDepth();
  }

  private boneUniforms(solid: number, strength: number) {
    return { uColor: { value: ICE }, uGold: { value: GOLD }, uSolid: { value: solid }, uStrength: { value: strength }, ...this.spots };
  }

  /** 갈비연골·추간판: 뒤쪽 뼈를 가리지 않고 옅게만 비친다 */
  private addCartilage(geometry: BufferGeometry) {
    this.put(geometry, this.shader(BONE_FRAGMENT, this.boneUniforms(0, 0.4), { blending: AdditiveBlending, depthTest: false }), 5);
  }

  /** 뼈: 앞쪽 면의 음영을 그리고, 그 위에 겹쳐 비치는 층을 더한다. */
  private addBone(geometry: BufferGeometry) {
    this.put(geometry, new MeshBasicMaterial({ colorWrite: false, transparent: true }), 3);
    this.put(geometry, this.shader(BONE_FRAGMENT, this.boneUniforms(1, 1), { depthFunc: EqualDepth }), 4);
    this.put(geometry, this.shader(BONE_FRAGMENT, this.boneUniforms(0, 0.34), { blending: AdditiveBlending, depthTest: false }), 5);
  }

  private segment(from: Vec3, to: Vec3, radius: number, material: MeshBasicMaterial) {
    const a = new Vector3(...from);
    const d = new Vector3(...to).sub(a);
    const mesh = new Mesh(this.rod, material);
    mesh.position.copy(a).addScaledVector(d, 0.5);
    mesh.scale.set(radius, d.length(), radius);
    mesh.quaternion.copy(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), d.normalize()));
    mesh.renderOrder = 7;
    this.lines.add(mesh);
  }

  render(s: SceneState) {
    this.renderer.setPixelRatio(s.dpr);
    this.renderer.setSize(s.width, s.height, false);
    const aspect = s.width / s.height;
    this.camera.aspect = aspect;
    const distance = cameraDistance(aspect);
    this.camera.position.set(0, HEIGHT / 2 + 0.16, distance);
    this.camera.lookAt(0, HEIGHT / 2 - 0.01, 0);
    this.camera.updateProjectionMatrix();
    this.body.rotation.y = modelRotation(s.yaw);

    this.spots.uSpotCount.value = Math.min(MAX_HIGHLIGHT, s.highlight.length);
    this.glows.forEach((glow, i) => {
      const at = s.highlight[i];
      glow.visible = Boolean(at);
      if (!at) return;
      this.spots.uSpots.value[i]!.set(...at);
      glow.position.set(...at);
      glow.rotation.y = -this.body.rotation.y; // 항상 화면을 향한다
    });

    this.lines.clear();
    if (s.line) {
      const { from, to, refFrom, refTo } = s.line;
      const mix = (t: number): Vec3 => [0, 1, 2].map((k) => refFrom[k]! + (refTo[k]! - refFrom[k]!) * t) as unknown as Vec3;
      for (let i = 0; i < 20; i++) this.segment(mix(i / 20), mix((i + 0.45) / 20), 0.0016, this.pale);
      this.segment(from, to, 0.0034, this.gold);
    }
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.scene.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      o.geometry.dispose();
      (o.material as ShaderMaterial).dispose();
    });
    this.gold.dispose();
    this.pale.dispose();
    this.renderer.dispose();
  }
}
