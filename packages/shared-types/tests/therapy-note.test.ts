import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { noteInputCanonical, validateNoteSections, type NoteSegmentIn, type TherapyNoteSections } from '../src/therapy-note.js';

const fixture = JSON.parse(readFileSync(path.resolve(import.meta.dirname, '..', 'contracts', 'fixtures', 'therapy-note-input-hash.json'), 'utf8')) as {
  cases: Array<{ segments: NoteSegmentIn[]; inputHash: string }>;
};

const empty = (): TherapyNoteSections => ({
  subjective: { status: 'NOT_DOCUMENTED', items: [] },
  objective: { status: 'NOT_DOCUMENTED', items: [] },
  assessment: { status: 'NOT_DOCUMENTED', items: [] },
  plan: { status: 'NOT_DOCUMENTED', items: [] },
});

describe('STEP 15 치료 일지 공용 규칙', () => {
  it.each(fixture.cases.map((c, i) => [i, c] as const))('입력 해시가 Python(AI 서버)과 일치한다 #%s', (_i, c) => {
    expect(createHash('sha256').update(noteInputCanonical(c.segments), 'utf8').digest('hex')).toBe(c.inputHash);
  });

  it('정상 편집 본문은 통과한다', () => {
    const s = empty();
    s.subjective = { status: 'DOCUMENTED', items: [{ text: '왼쪽 무릎 통증', factIds: ['F001'], origin: 'AI', needsReview: false }] };
    s.plan = { status: 'DOCUMENTED', items: [{ text: '치료사 직접 기록', factIds: [], origin: 'THERAPIST', needsReview: false }] };
    expect(validateNoteSections(s, new Set(['F001']))).toEqual([]);
  });

  it('없는 사실 참조·근거 위장·상태 불일치를 거부한다', () => {
    const s = empty();
    s.subjective = { status: 'DOCUMENTED', items: [{ text: 'x', factIds: ['F999'], origin: 'AI', needsReview: false }] };
    s.objective = { status: 'DOCUMENTED', items: [{ text: 'y', factIds: ['F001'], origin: 'THERAPIST', needsReview: false }] };
    s.assessment = { status: 'DOCUMENTED', items: [] };
    s.plan = { status: 'DOCUMENTED', items: [{ text: 'z', factIds: [], origin: 'AI', needsReview: false }] };
    const errors = validateNoteSections(s, new Set(['F001']));
    expect(errors).toEqual(
      expect.arrayContaining(['ITEM_UNKNOWN_FACT:subjective', 'THERAPIST_ITEM_WITH_FACTS:objective', 'SECTION_STATUS_MISMATCH:assessment', 'AI_ITEM_WITHOUT_FACTS:plan']),
    );
    expect(validateNoteSections({ ...empty(), extra: {} }, new Set())).toContain('UNKNOWN_SECTION');
    expect(validateNoteSections(null, new Set())).toEqual(['SECTIONS_REQUIRED']);
  });
});
