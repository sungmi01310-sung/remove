import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { referenceChecksumPayload, validateExerciseDefinitionConfig } from '../src/exercise-analysis.js';

const root = path.resolve(import.meta.dirname, '..', 'contracts');
const fixture = JSON.parse(readFileSync(path.join(root, 'fixtures/exercise-definition-validation.json'), 'utf8')) as {
  cases: { name: string; valid: boolean; config: unknown }[];
  referenceChecksums: { angleMetric: string; samples: number[]; samplingIntervalMs: number; checksum: string }[];
};
const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

describe('분석 정의 검증 — Python registry와 같은 판정', () => {
  it('Fixture에 유효·무효 사례가 모두 있다(빈 Fixture로 통과하지 않음)', () => {
    expect(fixture.cases.filter((c) => c.valid).length).toBeGreaterThanOrEqual(4);
    expect(fixture.cases.filter((c) => !c.valid).length).toBeGreaterThanOrEqual(15);
  });

  it.each(fixture.cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const errors = validateExerciseDefinitionConfig(c.config);
    if (c.valid) expect(errors).toEqual([]);
    else expect(errors.length).toBeGreaterThan(0);
  });

  it('객체가 아니면 거부', () => {
    expect(validateExerciseDefinitionConfig(null)).toEqual(['NOT_AN_OBJECT']);
    expect(validateExerciseDefinitionConfig([1, 2])).toEqual(['NOT_AN_OBJECT']);
  });
});

describe('Reference 체크섬 — Python reference_checksum과 같은 값', () => {
  it.each(fixture.referenceChecksums.map((r, i) => [i, r] as const))('case %i', (_i, r) => {
    expect(sha256(referenceChecksumPayload(r.angleMetric, r.samples, r.samplingIntervalMs))).toBe(r.checksum);
  });
});
