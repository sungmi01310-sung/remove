import { Injectable } from '@nestjs/common';
import type { KnowledgeCandidateIn, KnowledgeRetrievalKind, KnowledgeRetrievalStrategy, RetrievalMetadata } from '@remove/shared-types';
import { AppConfigService } from '../config/app-config.service.js';
import { PrismaService } from '../database/prisma.service.js';
import { MetricsService } from '../metrics/metrics.service.js';
import { KnowledgeAiClient, type CallOptions } from './knowledge-ai.client.js';
import { KnowledgeCorpusService } from './knowledge-corpus.service.js';
import { KnowledgeSearchRepository, type ChunkRow, type SearchScope } from './knowledge-search.repository.js';
import { DENSE_TOP, LEXICAL_TOP, type EmbeddingModel } from './knowledge.constants.js';

export interface RetrievedCandidates {
  model: EmbeddingModel;
  corpusVersion: string;
  candidates: KnowledgeCandidateIn[];
  rows: Map<string, ChunkRow>;
  queryEmbeddingMs: number;
  databaseMs: number;
}

/** 후보 검색(질문 임베딩 → 벡터·키워드 SQL). 검색 화면과 답변 생성 Worker가 같은 경로를 쓴다. */
@Injectable()
export class KnowledgeRetrievalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repo: KnowledgeSearchRepository,
    private readonly corpus: KnowledgeCorpusService,
    private readonly ai: KnowledgeAiClient,
    private readonly config: AppConfigService,
    private readonly metrics: MetricsService,
  ) {}

  async candidates(scope: SearchScope, question: string, o: CallOptions, strategy?: KnowledgeRetrievalStrategy): Promise<RetrievedCandidates> {
    const [model, corpusVersion] = await Promise.all([this.corpus.activeModel(scope.organizationId), this.corpus.corpusVersion(scope.organizationId)]);
    const t0 = performance.now();
    const vector = strategy === 'LEXICAL_ONLY' ? null : (await this.ai.embed(model, 'QUERY', [question], o))[0]!;
    const t1 = performance.now();
    const [dense, lexical] = await Promise.all([
      vector ? this.repo.dense(scope, model, vector, DENSE_TOP, this.config.knowledgeVectorSearch) : Promise.resolve([]),
      strategy === 'DENSE_ONLY' ? Promise.resolve([]) : this.repo.lexical(scope, question, LEXICAL_TOP),
    ]);
    const merged = new Map<string, Pick<KnowledgeCandidateIn, 'denseRank' | 'denseScore' | 'lexicalRank' | 'lexicalScore'>>();
    dense.forEach((d, i) => merged.set(d.chunkId, { denseRank: i + 1, denseScore: d.score }));
    lexical.forEach((l, i) => merged.set(l.chunkId, { ...merged.get(l.chunkId), lexicalRank: i + 1, lexicalScore: l.score }));
    const rows = await this.repo.load(scope, [...merged.keys()]);
    const t2 = performance.now();
    const candidates: KnowledgeCandidateIn[] = [];
    for (const [id, ranks] of merged) {
      const r = rows.get(id);
      if (!r) continue;
      candidates.push({
        chunkId: id,
        documentId: r.documentId,
        documentVersionId: r.documentVersionId,
        title: r.title,
        sectionPath: r.sectionPath.map((s) => s.slice(0, 300)).slice(0, 10),
        content: r.content,
        sourceStart: r.sourceStart,
        sourceEnd: r.sourceEnd,
        pageStart: r.pageStart,
        pageEnd: r.pageEnd,
        denseRank: ranks.denseRank ?? null,
        denseScore: ranks.denseScore ?? null,
        lexicalRank: ranks.lexicalRank ?? null,
        lexicalScore: ranks.lexicalScore ?? null,
      });
    }
    this.metrics.ragStageDuration.observe({ stage: 'query_embedding' }, (t1 - t0) / 1000);
    this.metrics.ragStageDuration.observe({ stage: 'database' }, (t2 - t1) / 1000);
    return { model, corpusVersion, candidates, rows, queryEmbeddingMs: Math.round(t1 - t0), databaseMs: Math.round(t2 - t1) };
  }

  /** 운영 기록: 건수·시간만(질문·문서·사용자 없음) */
  async log(kind: KnowledgeRetrievalKind, organizationId: string, r: RetrievedCandidates, meta: RetrievalMetadata, resultCount: number, totalMs: number): Promise<void> {
    await this.prisma.knowledgeRetrievalLog.create({
      data: {
        organizationId,
        kind,
        strategy: meta.retrievalStrategy,
        configVersion: meta.retrievalConfigVersion,
        embeddingModel: r.model.modelKey,
        rerankerModel: meta.rerankerModelKey,
        corpusVersion: r.corpusVersion,
        denseCount: meta.denseCandidateCount,
        lexicalCount: meta.lexicalCandidateCount,
        fusedCount: meta.fusedCandidateCount,
        resultCount,
        queryEmbeddingMs: r.queryEmbeddingMs,
        databaseMs: r.databaseMs,
        rerankMs: Math.round(meta.rerankingMs),
        totalMs: Math.round(totalMs),
      },
    });
  }
}
