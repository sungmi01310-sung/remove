import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CONSENT_TYPES } from '../src/enums.js';
import { CONSULTATION_AUDIO_CONSENTS, STT_MODEL_IDS, STT_MODEL_REVISIONS } from '../src/transcription.js';

describe('STEP 14 전사 계약', () => {
  it('모델 Revision이 설치 스크립트 manifest와 같다(작업 생성 시 고정하는 값)', () => {
    const manifest = JSON.parse(readFileSync(path.resolve(import.meta.dirname, '../../../scripts/stt-models.manifest.json'), 'utf8')) as { models: Record<string, { modelRevision: string }> };
    for (const id of STT_MODEL_IDS) expect(STT_MODEL_REVISIONS[id]).toBe(manifest.models[id]!.modelRevision);
    expect(Object.keys(manifest.models).sort()).toEqual([...STT_MODEL_IDS].sort());
  });
  it('상담 음성 동의 4종이 동의 enum에 있다(AUDIO_RECORDING은 기존 값 재사용)', () => {
    for (const t of CONSULTATION_AUDIO_CONSENTS) expect(CONSENT_TYPES).toContain(t);
  });
});
