import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { EXERCISE_METRICS, EXERCISE_TYPES, canonicalJson } from '../src/exercise-motion.js';

const root = path.resolve(import.meta.dirname, '..', 'contracts');
const read = <T>(rel: string): T => JSON.parse(readFileSync(path.join(root, rel), 'utf8')) as T;
const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

describe('운동 분석 정의 canonical JSON·해시 (Python registry와 동일)', () => {
  const { cases } = read<{ cases: { value: unknown; canonical: string; sha256: string }[] }>('fixtures/exercise-canonical-hash.json');

  it.each(cases.map((c, i) => [i, c] as const))('case %i: 같은 문자열·같은 SHA-256', (_i, c) => {
    expect(canonicalJson(c.value)).toBe(c.canonical);
    expect(sha256(canonicalJson(c.value))).toBe(c.sha256);
  });

  it('비유한 숫자와 안전 정수 범위 밖 값은 거부', () => {
    expect(() => canonicalJson({ a: Number.NaN })).toThrow();
    expect(() => canonicalJson({ a: Number.POSITIVE_INFINITY })).toThrow();
    expect(() => canonicalJson({ a: 2 ** 60 })).toThrow();
  });

  it('키 순서·undefined 키와 무관', () => {
    expect(canonicalJson({ b: 1, a: { d: undefined, c: [1, 2.5] } })).toBe('{"a":{"c":[1,2.5]},"b":1}');
  });
});

describe('DEMO_ENGINEERING_CONFIG 정의 스냅샷', () => {
  const { definitions } = read<{ definitions: { exerciseType: string; configurationHash: string; config: Record<string, unknown> }[] }>(
    'exercise-demo-definitions.json',
  );

  it('세 운동의 정의가 있고 해시가 일치한다', () => {
    expect(definitions.map((d) => d.exerciseType).sort()).toEqual([...EXERCISE_TYPES].sort());
    for (const d of definitions) expect(sha256(canonicalJson(d.config))).toBe(d.configurationHash);
  });

  it('정의의 Metric·Landmark·촬영 방향이 TS 상수와 같고, 기준 출처가 엔지니어링 설정이다', () => {
    for (const d of definitions) {
      const m = EXERCISE_METRICS[d.exerciseType as keyof typeof EXERCISE_METRICS];
      expect(d.config.primaryMetric).toBe(m.metric);
      expect(d.config.angleConvention).toBe(m.convention);
      expect(d.config.requiredLandmarks).toEqual(m.landmarks);
      expect(d.config.supportedCaptureViews).toEqual(m.views);
      expect(d.config.thresholdSource).toBe('DEMO_ENGINEERING_CONFIG');
      const t = [d.config.lowerEnterThreshold, d.config.lowerExitThreshold, d.config.upperExitThreshold, d.config.upperEnterThreshold] as number[];
      expect([...t].sort((a, b) => a - b)).toEqual(t);
    }
  });
});
