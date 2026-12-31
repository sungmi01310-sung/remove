import { Injectable } from '@nestjs/common';
import type { KnowledgeCategory, KnowledgeVisibility } from '@remove/shared-types';
import { PrismaService } from '../database/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { HNSW_EF_SEARCH, embeddingModelByKey, type EmbeddingModel } from './knowledge.constants.js';
import { lexicalTokens, toTsQuery } from './lexical-query.js';

/** 서버가 인증 컨텍스트로 만든 검색 범위. 요청 본문에서 만들지 않는다. */
export interface SearchScope {
  organizationId: string;
  category?: KnowledgeCategory | null;
}
export interface ScoredChunk {
  chunkId: string;
  score: number;
}
export interface ChunkRow {
  chunkId: string;
  documentId: string;
  documentVersionId: string;
  title: string;
  versionNumber: number;
  versionLabel: string | null;
  category: KnowledgeCategory;
  visibility: KnowledgeVisibility;
  content: string;
  sectionPath: string[];
  sourceStart: number;
  sourceEnd: number;
  pageStart: number | null;
  pageEnd: number | null;
}

/** 검색 가능한 문서 조건. 모든 검색 SQL이 이 조건을 직접 포함한다(전체 검색 후 거르지 않는다). */
function searchable(scope: SearchScope): Prisma.Sql {
  const category = scope.category ? Prisma.sql`AND d.category = ${scope.category}::knowledge_category` : Prisma.empty;
  return Prisma.sql`d.active_version_id = v.id AND v.status = 'PUBLISHED' AND d.deleted_at IS NULL
    AND (d.organization_id = ${scope.organizationId}::uuid OR d.visibility = 'GLOBAL') ${category}`;
}
const JOIN = Prisma.sql`JOIN knowledge_document_versions v ON v.id = c.document_version_id JOIN knowledge_documents d ON d.id = v.document_id`;

export const vectorLiteral = (v: readonly number[]) => `[${v.join(',')}]`;

@Injectable()
export class KnowledgeSearchRepository {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * 벡터 검색(코사인 유사도).
   * - exact: 허용된 조각을 모두 비교한다. 열 타입에 차원이 없어 HNSW 식 색인이 쓰이지 않는다.
   * - hnsw: 모델별 부분 색인을 쓴다. 권한 조건으로 결과가 모자라면 더 탐색한다(iterative_scan).
   * modelKey·차원은 코드의 허용 목록에서만 가져와 SQL에 넣는다(부분 색인은 상수여야 쓰인다).
   */
  async dense(scope: SearchScope, model: EmbeddingModel, query: readonly number[], limit: number, mode: 'exact' | 'hnsw' = 'exact', efSearch = HNSW_EF_SEARCH): Promise<ScoredChunk[]> {
    const known = embeddingModelByKey(model.modelKey);
    if (!known || query.length !== known.dimension || !query.every(Number.isFinite)) throw new Error('INVALID_QUERY_VECTOR');
    const vec = vectorLiteral(query);
    const key = Prisma.raw(`'${known.modelKey}'`);
    if (mode === 'exact') {
      return this.prisma.$queryRaw<ScoredChunk[]>`
        SELECT c.id AS "chunkId", (1 - (e.embedding <=> ${vec}::vector))::float8 AS score
        FROM knowledge_embeddings e JOIN knowledge_chunks c ON c.id = e.chunk_id ${JOIN}
        WHERE e.model_key = ${key} AND ${searchable(scope)}
        ORDER BY e.embedding <=> ${vec}::vector, c.id LIMIT ${limit}`;
    }
    const typed = Prisma.raw(`vector(${known.dimension})`);
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('hnsw.iterative_scan', 'strict_order', true), set_config('hnsw.ef_search', ${String(efSearch)}, true)`;
      return tx.$queryRaw<ScoredChunk[]>`
        SELECT c.id AS "chunkId", (1 - ((e.embedding::${typed}) <=> ${vec}::${typed}))::float8 AS score
        FROM knowledge_embeddings e JOIN knowledge_chunks c ON c.id = e.chunk_id ${JOIN}
        WHERE e.model_key = ${key} AND ${searchable(scope)}
        ORDER BY (e.embedding::${typed}) <=> ${vec}::${typed} LIMIT ${limit}`;
    });
  }

  /** 키워드 검색: 접두어 전문 검색 점수(ts_rank_cd) + 글자 3개 단위 유사도(pg_trgm). BM25가 아니다. */
  async lexical(scope: SearchScope, question: string, limit: number): Promise<ScoredChunk[]> {
    const tokens = lexicalTokens(question);
    const tsq = toTsQuery(tokens);
    if (!tsq) return [];
    const text = tokens.join(' ');
    return this.prisma.$queryRaw<ScoredChunk[]>`
      SELECT c.id AS "chunkId",
        (ts_rank_cd(to_tsvector('simple', c.search_text), to_tsquery('simple', ${tsq}), 1) + word_similarity(${text}, c.search_text))::float8 AS score
      FROM knowledge_chunks c ${JOIN}
      WHERE ${searchable(scope)}
        AND (to_tsvector('simple', c.search_text) @@ to_tsquery('simple', ${tsq}) OR ${text} <% c.search_text)
      ORDER BY score DESC, c.id LIMIT ${limit}`;
  }

  /** 조각 본문. 같은 권한 조건을 다시 적용하므로, 그 사이 철회된 문서는 빠진다. */
  async load(scope: SearchScope, chunkIds: readonly string[]): Promise<Map<string, ChunkRow>> {
    if (!chunkIds.length) return new Map();
    const rows = await this.prisma.$queryRaw<ChunkRow[]>`
      SELECT c.id AS "chunkId", d.id AS "documentId", v.id AS "documentVersionId", d.title, v.version_number AS "versionNumber", v.version_label AS "versionLabel",
        d.category::text AS category, d.visibility::text AS visibility, c.content, c.section_path AS "sectionPath",
        c.source_start AS "sourceStart", c.source_end AS "sourceEnd", c.page_start AS "pageStart", c.page_end AS "pageEnd"
      FROM knowledge_chunks c ${JOIN}
      WHERE c.id = ANY(${[...chunkIds]}::uuid[]) AND ${searchable(scope)}`;
    return new Map(rows.map((r) => [r.chunkId, r]));
  }

  /** 결과를 돌려주기 직전의 재확인: 지금도 검색 가능한 조각 ID */
  async stillSearchable(scope: SearchScope, chunkIds: readonly string[]): Promise<Set<string>> {
    if (!chunkIds.length) return new Set();
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT c.id FROM knowledge_chunks c ${JOIN} WHERE c.id = ANY(${[...chunkIds]}::uuid[]) AND ${searchable(scope)}`;
    return new Set(rows.map((r) => r.id));
  }
}
