import { Injectable } from '@nestjs/common';
import type { KnowledgeRetrievalDebug, KnowledgeSearchResponse, RankedItem, RetrievalMetadata } from '@remove/shared-types';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { AuthErrors } from '../common/errors/auth-errors.js';
import { AppConfigService } from '../config/app-config.service.js';
import { AiServerError } from '../integrations/ai/ai-integration.types.js';
import { MetricsService } from '../metrics/metrics.service.js';
import { RateLimitService } from '../rate-limit/rate-limit.service.js';
import type { SearchKnowledgeDto } from './dto/knowledge.dto.js';
import { KnowledgeAccessPolicy } from './knowledge-access.policy.js';
import { KnowledgeAiClient } from './knowledge-ai.client.js';
import { KnowledgeErrors } from './knowledge-errors.js';
import { KnowledgeRetrievalService, type RetrievedCandidates } from './knowledge-retrieval.service.js';
import { KnowledgeSearchRepository } from './knowledge-search.repository.js';
import { personalDataReason } from './question-privacy.js';

export function retrievalDebug(r: Pick<RetrievedCandidates, 'model' | 'queryEmbeddingMs' | 'databaseMs'>, meta: RetrievalMetadata, items: RankedItem[], totalMs: number): KnowledgeRetrievalDebug {
  return {
    strategy: meta.retrievalStrategy,
    configVersion: meta.retrievalConfigVersion,
    embeddingModel: r.model.modelKey,
    embeddingDimension: r.model.dimension,
    rerankerModel: meta.rerankerModelKey,
    contextTokenEstimate: meta.contextTokenEstimate,
    timings: { queryEmbeddingMs: r.queryEmbeddingMs, databaseMs: r.databaseMs, fusionMs: meta.fusionMs, rerankMs: meta.rerankingMs, totalMs: Math.round(totalMs) },
    items,
  };
}

@Injectable()
export class KnowledgeSearchService {
  constructor(
    private readonly access: KnowledgeAccessPolicy,
    private readonly retrieval: KnowledgeRetrievalService,
    private readonly repo: KnowledgeSearchRepository,
    private readonly ai: KnowledgeAiClient,
    private readonly config: AppConfigService,
    private readonly rateLimit: RateLimitService,
    private readonly metrics: MetricsService,
  ) {}

  /** 검색·질문 공통 점검: 기능 사용 여부, 역할, 요청 제한, 식별정보 */
  async guard(ctx: AuthContext, text: string): Promise<void> {
    this.access.assertEnabled();
    if (ctx.role !== 'THERAPIST') throw AuthErrors.roleForbidden();
    if (!(await this.rateLimit.consumeMember('knowledge', ctx.membershipId, this.config.knowledgeRequestsPerMinute, 60_000))) throw KnowledgeErrors.rateLimited();
    const reason = personalDataReason(text);
    if (reason) throw KnowledgeErrors.questionRejected(reason);
  }

  async search(ctx: AuthContext, dto: SearchKnowledgeDto, requestId: string): Promise<KnowledgeSearchResponse> {
    await this.guard(ctx, dto.query);
    const debug = this.config.knowledgeDebugEnabled;
    const strategy = debug ? dto.strategy : undefined;
    const scope = { organizationId: ctx.organizationId, category: dto.category ?? null };
    const started = performance.now();
    try {
      const r = await this.retrieval.candidates(scope, dto.query, { requestId }, strategy);
      const ranked = await this.ai.rank(
        { schemaVersion: '1.0', requestId, question: dto.query, strategy: strategy ?? null, embeddingModelKey: r.model.modelKey, finalTop: dto.limit ?? 5, candidates: r.candidates },
        { requestId },
      );
      const chosen = ranked.items.filter((i) => !i.excludedReason).toSorted((a, b) => a.rank - b.rank).slice(0, dto.limit ?? 5);
      // 순위를 매기는 동안 철회된 문서는 결과에서 뺀다
      const allowed = await this.repo.stillSearchable(scope, chosen.map((i) => i.chunkId));
      const hits = chosen
        .filter((i) => allowed.has(i.chunkId))
        .map((i, n) => {
          const c = r.rows.get(i.chunkId)!;
          return {
            rank: n + 1,
            chunkId: c.chunkId,
            documentId: c.documentId,
            documentVersionId: c.documentVersionId,
            title: c.title,
            versionLabel: c.versionLabel,
            versionNumber: c.versionNumber,
            category: c.category,
            visibility: c.visibility,
            pageStart: c.pageStart,
            pageEnd: c.pageEnd,
            sectionPath: c.sectionPath,
            content: c.content,
          };
        });
      const totalMs = performance.now() - started;
      await this.retrieval.log('SEARCH', ctx.organizationId, r, ranked.retrieval, hits.length, totalMs);
      this.metrics.ragSearches.inc({ strategy: ranked.retrieval.retrievalStrategy, outcome: hits.length ? 'hit' : 'empty' });
      this.metrics.ragStageDuration.observe({ stage: 'search_total' }, totalMs / 1000);
      return {
        hits,
        corpusVersion: r.corpusVersion,
        strategy: ranked.retrieval.retrievalStrategy,
        evidenceWeak: ranked.retrieval.evidenceWeak,
        warnings: ranked.retrieval.warnings,
        debug: debug ? retrievalDebug(r, ranked.retrieval, ranked.items.filter((i) => r.rows.has(i.chunkId)), totalMs) : null,
      };
    } catch (error) {
      if (error instanceof AiServerError) {
        this.metrics.ragSearches.inc({ strategy: strategy ?? 'default', outcome: 'error' });
        throw KnowledgeErrors.searchUnavailable(error.code ?? error.reason);
      }
      throw error;
    }
  }
}
