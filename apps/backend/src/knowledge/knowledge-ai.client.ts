import { Injectable } from '@nestjs/common';
import {
  KNOWLEDGE_ANSWER_STATUSES,
  KNOWLEDGE_CONTRACT_KEYS,
  THERAPY_NOTE_CONTRACT_KEYS,
  type KnowledgeAnswerRequest,
  type KnowledgeAnswerResponse,
  type KnowledgeCitationOut,
  type KnowledgeEmbeddingRequest,
  type KnowledgeModelsResponse,
  type KnowledgeProcessRequest,
  type KnowledgeProcessResponse,
  type KnowledgeRankRequest,
  type KnowledgeRankResponse,
  type RankedItem,
} from '@remove/shared-types';
import { AppConfigService } from '../config/app-config.service.js';
import { AiIntegrationService } from '../integrations/ai/ai-integration.service.js';
import { AiServerError } from '../integrations/ai/ai-integration.types.js';
import { MAX_CHUNKS_PER_VERSION, type EmbeddingModel } from './knowledge.constants.js';
import { sliceByCodePoint } from './text-offsets.js';

const BASE = '/internal/v1/knowledge';
const SHA = /^[0-9a-f]{64}$/;
const CODE = /^[A-Z][A-Z0-9_]{1,63}$/;
type Model = keyof typeof KNOWLEDGE_CONTRACT_KEYS;

export interface CallOptions {
  requestId: string;
  signal?: AbortSignal;
}

const invalid = () => new AiServerError('INVALID_OUTPUT');
function check(cond: unknown): asserts cond {
  if (!cond) throw invalid();
}
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
/** 계약에 없는 필드·빠진 필드를 거부한다 */
function shapeKeys(v: unknown, keys: readonly string[]): void {
  check(isObj(v));
  check(Object.keys(v).length === keys.length && keys.every((k) => k in v));
}
const shape = (v: unknown, model: Model): void => shapeKeys(v, KNOWLEDGE_CONTRACT_KEYS[model]);
const isInt = (v: unknown, min = 0): v is number => Number.isInteger(v) && (v as number) >= min;
const codes = (v: unknown) => Array.isArray(v) && v.every((x) => typeof x === 'string' && CODE.test(x));

/** AI 서버 Knowledge API 호출. 응답은 저장·표시 전에 계약과 요청 값에 맞는지 다시 확인한다. */
@Injectable()
export class KnowledgeAiClient {
  constructor(
    private readonly ai: AiIntegrationService,
    private readonly config: AppConfigService,
  ) {}

  private async post(path: string, body: unknown, timeoutMs: number, o: CallOptions): Promise<unknown> {
    const { data } = await this.ai.request<unknown>(`${BASE}${path}`, { method: 'POST', body, internal: true, timeoutMs, requestId: o.requestId, signal: o.signal });
    return data;
  }

  async models(requestId: string): Promise<KnowledgeModelsResponse> {
    const { data } = await this.ai.request<KnowledgeModelsResponse>(`${BASE}/models`, { internal: true, requestId });
    shape(data, 'KnowledgeModelsResponse');
    for (const m of data.models) shape(m, 'KnowledgeModelState');
    return data;
  }

  async process(req: KnowledgeProcessRequest, o: CallOptions): Promise<KnowledgeProcessResponse> {
    const r = (await this.post('/documents/process', req, this.config.knowledgeProcessTimeoutMs, o)) as KnowledgeProcessResponse;
    shape(r, 'KnowledgeProcessResponse');
    check(r.documentVersionId === req.documentVersionId && SHA.test(r.sourceTextSha256) && SHA.test(r.chunkingConfigHash));
    check(isInt(r.characterCount, 1) && (r.pageCount === null || isInt(r.pageCount, 1)) && codes(r.warnings));
    check(Array.isArray(r.chunks) && r.chunks.length >= 1 && r.chunks.length <= MAX_CHUNKS_PER_VERSION);
    check(Array.isArray(r.pages) && r.pages.every((p) => isInt(p.pageNumber, 1) && isInt(p.start) && isInt(p.end) && p.end >= p.start));
    r.chunks.forEach((c, i) => {
      shape(c, 'KnowledgeChunkOut');
      check(c.index === i && typeof c.content === 'string' && c.content.length > 0 && typeof c.searchText === 'string' && c.searchText.length > 0);
      check(isInt(c.sourceStart) && isInt(c.sourceEnd) && c.sourceEnd > c.sourceStart && c.sourceEnd <= r.characterCount && isInt(c.tokenCount, 1) && SHA.test(c.contentHash));
      check((c.pageStart === null) === (c.pageEnd === null) && Array.isArray(c.sectionPath));
    });
    return r;
  }

  async embed(model: EmbeddingModel, purpose: KnowledgeEmbeddingRequest['purpose'], texts: string[], o: CallOptions): Promise<number[][]> {
    const body: KnowledgeEmbeddingRequest = { schemaVersion: '1.0', requestId: o.requestId, modelId: model.modelId, expectedModelKey: model.modelKey, purpose, texts };
    const r = (await this.post('/embeddings', body, purpose === 'QUERY' ? this.config.knowledgeSearchTimeoutMs : this.config.knowledgeProcessTimeoutMs, o)) as {
      modelKey: string;
      dimension: number;
      vectors: number[][];
    };
    shape(r, 'KnowledgeEmbeddingResponse');
    check(r.modelKey === model.modelKey && r.dimension === model.dimension && Array.isArray(r.vectors) && r.vectors.length === texts.length);
    for (const v of r.vectors) {
      check(Array.isArray(v) && v.length === model.dimension && v.every(Number.isFinite));
      const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
      check(Math.abs(norm - 1) < 1e-3);
    }
    return r.vectors;
  }

  async rank(req: KnowledgeRankRequest, o: CallOptions): Promise<KnowledgeRankResponse> {
    const r = (await this.post('/rank', req, this.config.knowledgeSearchTimeoutMs, o)) as KnowledgeRankResponse;
    shape(r, 'KnowledgeRankResponse');
    this.items(r.items, req);
    shape(r.retrieval, 'RetrievalMetadata');
    return r;
  }

  private items(items: RankedItem[], req: KnowledgeRankRequest): void {
    const known = new Set(req.candidates.map((c) => c.chunkId));
    check(Array.isArray(items));
    const seen = new Set<string>();
    for (const i of items) {
      shape(i, 'RankedItem');
      check(known.has(i.chunkId) && !seen.has(i.chunkId) && isInt(i.rank, 1));
      seen.add(i.chunkId);
    }
  }

  async answer(req: KnowledgeAnswerRequest, o: CallOptions): Promise<KnowledgeAnswerResponse> {
    const r = (await this.post('/answers', req, this.config.aiLlmTimeoutMs, o)) as KnowledgeAnswerResponse;
    verifyAnswer(r, req, { allowMock: !this.config.isProduction });
    return r;
  }
}

/**
 * 답변 재검증(AI 서버를 그대로 믿지 않는다).
 * 인용은 보낸 후보에만 속해야 하고, 인용문은 그 위치의 원문과 글자까지 같아야 하며, 주장마다 확인된 인용이 있어야 한다.
 */
export function verifyAnswer(r: KnowledgeAnswerResponse, req: KnowledgeAnswerRequest, o: { allowMock: boolean }): void {
  shape(r, 'KnowledgeAnswerResponse');
  check(r.schemaVersion === '1.0' && r.questionId === req.questionId && r.pipelineName === 'knowledge-answer-generation');
  check((KNOWLEDGE_ANSWER_STATUSES as readonly string[]).includes(r.status) && (r.statusReason === null || CODE.test(r.statusReason)));
  check(r.promptVersion === req.promptVersion && SHA.test(r.promptHash));
  if (r.provider) {
    shapeKeys(r.provider, THERAPY_NOTE_CONTRACT_KEYS.LlmProviderInfo);
    check(r.provider.modelId === req.llmModelId);
    if (r.provider.isMock) check(o.allowMock && r.provider.modelDigest === null);
    else check(typeof r.provider.modelDigest === 'string' && SHA.test(r.provider.modelDigest));
  }
  const byId = new Map(req.candidates.map((c) => [c.chunkId, c]));
  const citation = (c: KnowledgeCitationOut) => {
    shape(c, 'KnowledgeCitationOut');
    const src = byId.get(c.chunkId);
    check(src && src.documentId === c.documentId && src.documentVersionId === c.documentVersionId && typeof c.quote === 'string' && c.quote.length > 0);
    if (c.integrity === 'VERIFIED') {
      check(isInt(c.sourceStart) && isInt(c.sourceEnd) && c.sourceStart >= src.sourceStart && c.sourceEnd <= src.sourceEnd && c.sourceEnd > c.sourceStart);
      check(sliceByCodePoint(src.content, c.sourceStart - src.sourceStart, c.sourceEnd - src.sourceStart) === c.quote);
    } else check(c.integrity === 'AMBIGUOUS' && c.sourceStart === null && c.sourceEnd === null);
  };
  check(Array.isArray(r.claims) && r.claims.length <= 6 && new Set(r.claims.map((c) => c.claimId)).size === r.claims.length);
  const answered = r.status === 'ANSWERED' || r.status === 'PARTIAL_ANSWER' || r.status === 'CONFLICTING_EVIDENCE';
  check(answered === r.claims.length > 0 && (!answered || r.provider !== null));
  for (const c of r.claims) {
    shape(c, 'KnowledgeClaimOut');
    check(/^claim-[1-9]\d?$/.test(c.claimId) && typeof c.text === 'string' && c.text.length > 0 && c.text.length <= 400 && codes(c.reviewFlags));
    check(c.citations.length >= 1 && c.citations.length <= 3);
    c.citations.forEach(citation);
    check(c.citations.some((x) => x.integrity === 'VERIFIED'));
  }
  for (const c of r.conflicts) {
    shape(c, 'KnowledgeConflictOut');
    check(c.sides.length === 2);
    c.sides.forEach(citation);
  }
  check(Array.isArray(r.rejectedClaims) && r.rejectedClaims.every((x) => codes(x.reasons)) && Array.isArray(r.limitations) && r.limitations.length <= 3);
}
