/**
 * 시연(Demo) 픽스처 공통 상수.
 * - 모든 값은 가상의 시연 데이터이며 실제 사람·기관·측정과 무관하다.
 * - 이름 규칙은 Prisma Seed와 같다(가상 환자 NN / DEMO-P-NNN / 데모 치료사 A1).
 * - 날짜는 고정 값을 사용한다(프리렌더·하이드레이션 결과가 매번 같도록).
 */
export const DEMO_TODAY = "2026-12-28";
export const DEMO_NOW = "2026-12-28T09:30:00+09:00";
export const DEMO_ORG_ID = "0de30000-0000-7000-8001-000000000001";
export const DEMO_SOURCE = "시연용 가상 데이터";

/** 시연 고정 UUID (Seed와 같은 0de3 접두사) */
export const demoId = (group: number, n: number) =>
  `0de30000-0000-7000-8${group.toString(16).padStart(3, "0")}-${n.toString(16).padStart(12, "0")}`;

export const origin = (file: string) => ({ synthetic: true as const, source: `${DEMO_SOURCE} · ${file}` });

/** 결정적 의사 난수(mulberry32) — 시계열을 매 빌드 동일하게 생성 */
export function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const round = (v: number, d = 1) => Math.round(v * 10 ** d) / 10 ** d;

/** DEMO_TODAY 기준 n일 전/후 ISO 날짜 */
export function dayOffset(days: number, time = "09:00"): string {
  const base = new Date(`${DEMO_TODAY}T${time}:00+09:00`);
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString();
}

export const dateOnly = (iso: string) => {
  const d = new Date(new Date(iso).getTime() + 9 * 3600_000);
  return d.toISOString().slice(0, 10);
};
