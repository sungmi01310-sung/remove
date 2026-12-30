import type { LiveFrame, PoseLandmarkTuple } from '@remove/shared-types';

/**
 * 합성 팔꿈치 굴곡 동작(테스트·재생·부하 도구 공용). 굴곡 Proxy 각도 primary = 180 − 내각.
 * 픽셀 공간에서 만든 뒤 정규화하므로 가로세로 비율이 달라도 같은 각도가 나온다. 실제 사람 동작이 아니다.
 */
export function elbowPose(primary: number, w = 1280, h = 720): PoseLandmarkTuple[] {
  const interior = ((180 - primary) * Math.PI) / 180;
  const lm: PoseLandmarkTuple[] = Array.from({ length: 33 }, () => [0.5, 0.5, -0.1, 0.95, 0.95]);
  const ex = w * 0.5;
  const ey = h * 0.5;
  const r = Math.min(w, h) * 0.25;
  lm[11] = [ex / w, (ey - r) / h, -0.1, 0.95, 0.95];
  lm[13] = [ex / w, ey / h, -0.1, 0.95, 0.95];
  lm[15] = [(ex + r * Math.sin(interior)) / w, (ey - r * Math.cos(interior)) / h, -0.1, 0.95, 0.95];
  return lm;
}

/** 휴지 rest ms → lo~hi 왕복 n회(주기 period ms) → 휴지 */
export function repsAngle(n: number, period = 2000, rest = 1000, lo = 10, hi = 120) {
  return (t: number): number | null => {
    if (t < rest) return lo;
    const k = (t - rest) / period;
    if (k >= n) return lo;
    const ph = k - Math.floor(k);
    return lo + ((hi - lo) * (1 - Math.cos(2 * Math.PI * ph))) / 2;
  };
}

/** 각도 궤적을 fps로 샘플링해 batchSize씩 묶는다(captureTimestampMs는 t0부터) */
export function frameBatches(angleAt: (t: number) => number | null, durationMs: number, fps = 10, batchSize = 5, t0 = 1000, seq0 = 0): LiveFrame[][] {
  const dt = 1000 / fps;
  const frames: LiveFrame[] = [];
  let seq = seq0;
  for (let t = 0; t <= durationMs; t += dt) {
    const a = angleAt(t);
    frames.push({ frameSequence: seq++, captureTimestampMs: t0 + t, frameWidth: 1280, frameHeight: 720, landmarks: a === null ? null : elbowPose(a) });
  }
  const out: LiveFrame[][] = [];
  for (let i = 0; i < frames.length; i += batchSize) out.push(frames.slice(i, i + batchSize));
  return out;
}
