import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import { CONTRACT_KEYS as DATA_CONTRACT_KEYS } from '../src/ai-contract.js';
import { AI_ENGINE_ANALYSIS_TYPES, ANALYSIS_CONTRACT_KEYS } from '../src/analysis-contract.js';
import { CLASSIFICATION_CONTRACT_KEYS } from '../src/exercise-classification.js';
import { EXERCISE_CONTRACT_KEYS } from '../src/exercise-motion.js';
import { GAIT_CONTRACT_KEYS } from '../src/gait.js';
import { TRANSCRIPTION_CONTRACT_KEYS } from '../src/transcription.js';
import { THERAPY_NOTE_CONTRACT_KEYS } from '../src/therapy-note.js';
import { KNOWLEDGE_CONTRACT_KEYS } from '../src/knowledge.js';
import { AGENT_CONTRACT_KEYS } from '../src/agent.js';
import { BODY_SIDES, CAPTURE_DIRECTIONS, MEASUREMENT_UNITS, METRIC_STATUSES, REPETITION_QUALITIES, SERIES_FORMATS } from '../src/enums.js';

const CONTRACT_KEYS: Record<string, readonly string[]> = { ...DATA_CONTRACT_KEYS, ...ANALYSIS_CONTRACT_KEYS, ...EXERCISE_CONTRACT_KEYS, ...CLASSIFICATION_CONTRACT_KEYS, ...GAIT_CONTRACT_KEYS, ...TRANSCRIPTION_CONTRACT_KEYS, ...THERAPY_NOTE_CONTRACT_KEYS, ...KNOWLEDGE_CONTRACT_KEYS, ...AGENT_CONTRACT_KEYS };

const root = path.resolve(import.meta.dirname, '..', 'contracts');
const schema = JSON.parse(readFileSync(path.join(root, 'ai-contract.schema.json'), 'utf8')) as {
  $defs: Record<string, { properties: Record<string, unknown>; required?: string[] }>;
  'x-models': string[];
};

const ajv = new Ajv2020({ strict: false, allErrors: true });
ajv.addSchema(schema, 'contract');
const validatorFor = (model: string) => {
  const validate = ajv.getSchema(`contract#/$defs/${model}`);
  if (!validate) throw new Error(`no schema for ${model}`);
  return validate;
};

const fixtureFiles = (kind: 'valid' | 'invalid') =>
  readdirSync(path.join(root, 'fixtures', kind)).filter((f) => f.endsWith('.json')).map((f) => path.join(root, 'fixtures', kind, f));

describe('AI 데이터 계약 (TS ↔ Pydantic JSON Schema)', () => {
  it.each(fixtureFiles('valid'))('정상 fixture는 스키마를 통과한다: %s', (file) => {
    const fixture = JSON.parse(readFileSync(file, 'utf8'));
    const validate = validatorFor(fixture.model);
    expect(validate(fixture.payload), JSON.stringify(validate.errors)).toBe(true);
  });

  const invalid = fixtureFiles('invalid');
  it.each(invalid.filter((f) => !f.endsWith('pose-frame-nan.json')))('오류 fixture 처리: %s', (file) => {
    const fixture = JSON.parse(readFileSync(file, 'utf8'));
    const valid = validatorFor(fixture.model)(fixture.payload);
    // 필드 간 규칙(schemaDetectable=false)은 Pydantic model_validator에서만 거부된다(Python 테스트에서 검증)
    expect(valid).toBe(!fixture.schemaDetectable);
  });

  it('NaN이 포함된 비표준 JSON은 파싱 단계에서 거부된다', () => {
    const text = readFileSync(path.join(root, 'fixtures', 'invalid', 'pose-frame-nan.json'), 'utf8');
    expect(() => JSON.parse(text)).toThrow();
  });

  it('스키마에 정의된 모델 목록과 TS 키 목록이 일치한다', () => {
    for (const model of schema['x-models']) {
      expect(Object.keys(CONTRACT_KEYS), model).toContain(model);
    }
  });

  it.each(Object.entries(CONTRACT_KEYS))('%s: TS 필드 이름이 스키마 properties와 정확히 일치한다', (model, keys) => {
    const props = Object.keys(schema.$defs[model]?.properties ?? {}).sort();
    expect([...keys].sort()).toEqual(props);
  });

  it('스키마 enum 값이 shared-types enum과 일치한다', () => {
    const enumOf = (model: string, prop: string): string[] => {
      const node = schema.$defs[model].properties[prop] as { enum?: string[]; anyOf?: Array<{ enum?: string[] }>; default?: unknown };
      return (node.enum ?? node.anyOf?.flatMap((a) => a.enum ?? []) ?? []).slice().sort();
    };
    expect(enumOf('MetricResult', 'unit')).toEqual([...MEASUREMENT_UNITS].sort());
    expect(enumOf('MetricResult', 'status')).toEqual([...METRIC_STATUSES].sort());
    expect(enumOf('MetricResult', 'bodySide')).toEqual([...BODY_SIDES].sort());
    expect(enumOf('PostureAnalysisRequest', 'captureDirection')).toEqual([...CAPTURE_DIRECTIONS].sort());
    expect(enumOf('RepetitionResult', 'qualityStatus')).toEqual([...REPETITION_QUALITIES].sort());
    expect(enumOf('SeriesReference', 'format')).toEqual([...SERIES_FORMATS].sort());
    expect(enumOf('AnalysisExecuteRequest', 'analysisType')).toEqual([...AI_ENGINE_ANALYSIS_TYPES].sort());
  });
});
