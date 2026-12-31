import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { KnowledgeAnswerRequest, KnowledgeAnswerResponse } from '@remove/shared-types';
import { AiServerError } from '../integrations/ai/ai-integration.types.js';
import { verifyAnswer } from './knowledge-ai.client.js';
import { EMBEDDING_MODELS, embeddingModel, embeddingModelByKey } from './knowledge.constants.js';
import { MAX_LEXICAL_TOKENS, lexicalTokens, toTsQuery } from './lexical-query.js';
import { personalDataReason } from './question-privacy.js';
import { pageAt, sliceByCodePoint } from './text-offsets.js';

describe('키워드 질의', () => {
  it('조사·의문 표현을 덜어 내고 숫자·약어는 남긴다', () => {
    expect(lexicalTokens('통증 점수는 어떻게 기록하나요? NRS 0-10')).toEqual(['통증', '점수', '기록하나요', 'nrs', '0-10']);
    expect(lexicalTokens('버전 2.1의 변경은 무엇인가요')).toEqual(['버전', '2.1', '변경']);
    expect(lexicalTokens('NRS는 PDF로 30프레임')).toEqual(['nrs', 'pdf', '30프레임']);
  });

  it('두 글자 낱말은 조사처럼 끝나도 자르지 않는다', () => {
    expect(lexicalTokens('나이 무게')).toEqual(['나이', '무게']);
  });

  it('토큰 수를 제한하고 같은 토큰은 한 번만 쓴다', () => {
    expect(lexicalTokens(Array.from({ length: 40 }, (_, i) => `낱말${i}`).join(' '))).toHaveLength(MAX_LEXICAL_TOKENS);
    expect(lexicalTokens('기록 기록 기록을')).toEqual(['기록']);
  });

  it.each(["'); DROP TABLE x; --", "a' | 'b", 'a & !b <-> c:*', '\\ \u0000 %'])('질의 연산자·따옴표가 tsquery에 들어가지 않는다: %j', (q) => {
    const ts = toTsQuery(lexicalTokens(q));
    if (ts !== null) for (const part of ts.split(' | ')) expect(part).toMatch(/^'[\p{L}\p{N}._-]+':\*$/u);
  });

  it('의미 있는 토큰이 없으면 null', () => {
    expect(toTsQuery(lexicalTokens('무엇인가요?'))).toBeNull();
    expect(toTsQuery(["a'b"])).toBeNull();
  });
});

describe('질문 식별정보 점검', () => {
  it.each([
    ['900101-1234567 환자 기록', 'RESIDENT_NUMBER'],
    ['연락처 010-1234-5678', 'PHONE_NUMBER'],
    ['01012345678', 'PHONE_NUMBER'],
    ['user@example.test 로 보내기', 'EMAIL_ADDRESS'],
  ])('%s → %s', (t, r) => expect(personalDataReason(t)).toBe(r));

  it.each(['무릎 굽힘 0-10 척도', '2026-12-31 기록', '초당 30프레임, 33개 지점'])('일반 질문은 통과: %s', (t) => expect(personalDataReason(t)).toBeNull());
});

describe('원문 위치', () => {
  it('코드 포인트로 자른다', () => {
    expect(sliceByCodePoint('가😀나다', 2, 4)).toBe('나다');
  });
  it('쪽 번호', () => {
    const spans = [[1, 0, 10], [2, 12, 20]];
    expect([pageAt(spans, 0), pageAt(spans, 9), pageAt(spans, 11), pageAt(spans, 12), pageAt(spans, 20), pageAt([], 0), pageAt(null, 0), pageAt(['x'], 0)]).toEqual([1, 1, null, 2, null, null, null, null]);
  });
});

describe('임베딩 모델 허용 목록', () => {
  const manifest = JSON.parse(readFileSync(path.resolve(import.meta.dirname, '../../../ai-server/app/rag/model_manifest.json'), 'utf8')) as {
    models: Record<string, { kind: string; revision: string; embeddingDimension?: number }>;
  };
  it('AI 서버 manifest와 같다', () => {
    const fromManifest = Object.entries(manifest.models)
      .filter(([, m]) => m.kind === 'EMBEDDING')
      .map(([id, m]) => ({ modelId: id, modelKey: `${id}@${m.revision.slice(0, 12)}`, dimension: m.embeddingDimension }));
    expect(Object.values(EMBEDDING_MODELS).toSorted((a, b) => a.modelId.localeCompare(b.modelId))).toEqual(fromManifest.toSorted((a, b) => a.modelId.localeCompare(b.modelId)));
  });
  it('목록에 없는 이름·키는 null', () => {
    expect([embeddingModel('constructor'), embeddingModel("x'; --"), embeddingModelByKey('bge-m3@other')]).toEqual([null, null, null]);
  });
});

describe('답변 재검증', () => {
  const fixture = (JSON.parse(readFileSync(path.resolve(import.meta.dirname, '../../../../packages/shared-types/contracts/fixtures/valid/knowledge-answer-response.json'), 'utf8')) as { payload: KnowledgeAnswerResponse }).payload;
  const quote = fixture.claims[0]!.citations[0]!.quote;
  const c0 = fixture.claims[0]!.citations[0]!;
  const content = `기록 원칙: 😀 ${quote} 끝.`;
  const at = Array.from(content.slice(0, content.indexOf(quote))).length;
  const len = Array.from(quote).length;
  const req = {
    schemaVersion: '1.0', question: 'q', organizationId: 'o', questionId: fixture.questionId, llmModelId: 'mock-rule-extractor', promptVersion: 'rag-answer-v1',
    candidates: [{ chunkId: c0.chunkId, documentId: c0.documentId, documentVersionId: c0.documentVersionId, title: 't', sectionPath: [], content, sourceStart: 100, sourceEnd: 100 + Array.from(content).length }],
  } satisfies KnowledgeAnswerRequest;
  const make = (edit: (r: KnowledgeAnswerResponse) => void = () => undefined) => {
    const r = structuredClone(fixture);
    const c = r.claims[0]!.citations[0]!;
    c.sourceStart = 100 + at;
    c.sourceEnd = 100 + at + len;
    edit(r);
    return r;
  };
  const run = (r: KnowledgeAnswerResponse, allowMock = true) => () => verifyAnswer(r, req, { allowMock });

  it('원문 위치와 글자가 같은 인용은 통과', () => {
    expect(run(make())).not.toThrow();
  });

  it.each<[string, (r: KnowledgeAnswerResponse) => void]>([
    ['보내지 않은 조각', (r) => (r.claims[0]!.citations[0]!.chunkId = '00000000-0000-4000-8000-0000000000ff')],
    ['다른 문서 버전', (r) => (r.claims[0]!.citations[0]!.documentVersionId = c0.documentId)],
    ['원문과 다른 인용문', (r) => (r.claims[0]!.citations[0]!.quote = quote.replace('0', '1'))],
    ['한 글자 어긋난 위치', (r) => (r.claims[0]!.citations[0]!.sourceStart! += 1)],
    ['인용 없는 주장', (r) => (r.claims[0]!.citations = [])],
    ['확인된 인용이 하나도 없는 주장', (r) => Object.assign(r.claims[0]!.citations[0]!, { integrity: 'AMBIGUOUS', sourceStart: null, sourceEnd: null })],
    ['다른 질문의 답변', (r) => (r.questionId = c0.documentId)],
    ['다른 Prompt', (r) => (r.promptVersion = 'rag-answer-v0')],
    ['계약에 없는 필드', (r) => Object.assign(r, { debug: 'x' })],
    ['주장이 있는 근거 부족 상태', (r) => (r.status = 'INSUFFICIENT_EVIDENCE')],
    ['주장 없는 답변 상태', (r) => (r.claims = [])],
    ['Mock에 실제 모델 digest', (r) => (r.provider!.modelDigest = createHash('sha256').update('x').digest('hex'))],
    ['요청과 다른 모델', (r) => (r.provider!.modelId = 'other')],
  ])('거부: %s', (_n, edit) => {
    expect(run(make(edit))).toThrow(AiServerError);
  });

  it('운영 환경에서는 Mock 답변을 거부한다', () => {
    expect(run(make(), false)).toThrow(AiServerError);
  });
});
