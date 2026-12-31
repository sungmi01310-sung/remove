import { Injectable } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service.js';
import { PrismaService } from '../database/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { GLOBAL_CORPUS_LOCK, embeddingModel, embeddingModelByKey, type EmbeddingModel } from './knowledge.constants.js';

type Tx = Prisma.TransactionClient;

/** 기관별 활성 임베딩 모델과 corpusVersion. 공개·철회·모델 전환은 기관 행을 잠그고 진행한다. */
@Injectable()
export class KnowledgeCorpusService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
  ) {}

  private defaultModel(): EmbeddingModel {
    return embeddingModel(this.config.knowledgeEmbeddingModelId)!;
  }

  /** 검색에 쓸 모델. 색인을 만든 적이 없는 기관은 기본 모델 */
  async activeModel(organizationId: string, db: Tx | PrismaService = this.prisma): Promise<EmbeddingModel> {
    const s = await db.knowledgeCorpusState.findUnique({ where: { organizationId }, select: { activeModelKey: true } });
    return (s && embeddingModelByKey(s.activeModelKey)) ?? this.defaultModel();
  }

  /** 기관 행을 만들고 잠근다 */
  async lock(tx: Tx, organizationId: string): Promise<{ activeModelKey: string; revision: number }> {
    const m = this.defaultModel();
    await tx.$executeRaw`
      INSERT INTO knowledge_corpus_states (organization_id, active_model_id, active_model_key, revision, updated_at)
      VALUES (${organizationId}::uuid, ${m.modelId}, ${m.modelKey}, 0, now()) ON CONFLICT (organization_id) DO NOTHING`;
    const [row] = await tx.$queryRaw<{ activeModelKey: string; revision: number }[]>`
      SELECT active_model_key AS "activeModelKey", revision FROM knowledge_corpus_states WHERE organization_id = ${organizationId}::uuid FOR UPDATE`;
    return row!;
  }

  async lockGlobal(tx: Tx): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${GLOBAL_CORPUS_LOCK})`;
  }

  async bump(tx: Tx, organizationId: string): Promise<void> {
    await tx.knowledgeCorpusState.update({ where: { organizationId }, data: { revision: { increment: 1 } } });
  }

  /** 기관 개정 번호 + 공용 문서 공개 이력 수. 공개 구성이 바뀌면 반드시 바뀐다. */
  async corpusVersion(organizationId: string, db: Tx | PrismaService = this.prisma): Promise<string> {
    const [r] = await db.$queryRaw<{ org: number | null; global: bigint }[]>`
      SELECT (SELECT revision FROM knowledge_corpus_states WHERE organization_id = ${organizationId}::uuid) AS org,
        (SELECT count(*) FROM knowledge_publication_history h JOIN knowledge_document_versions v ON v.id = h.document_version_id
           JOIN knowledge_documents d ON d.id = v.document_id WHERE d.visibility = 'GLOBAL') AS global`;
    return `${r?.org ?? 0}.${r?.global ?? 0}`;
  }

  /**
   * 이 문서에 필요한 임베딩 모델.
   * 기관 문서: 그 기관의 활성 모델 + 만드는 중인 색인. 공용 문서: 모든 기관의 활성 모델까지.
   */
  async requiredModels(document: { organizationId: string; visibility: string }, db: Tx | PrismaService = this.prisma, includeBuilding = true): Promise<EmbeddingModel[]> {
    const isGlobal = document.visibility === 'GLOBAL';
    const keys = new Set<string>([this.defaultModelKeyIfNeeded(isGlobal), (await this.activeModel(document.organizationId, db)).modelKey].filter((k): k is string => k !== null));
    if (isGlobal) for (const s of await db.knowledgeCorpusState.findMany({ distinct: ['activeModelKey'], select: { activeModelKey: true } })) keys.add(s.activeModelKey);
    if (includeBuilding) {
      const building = await db.knowledgeEmbeddingIndex.findMany({
        where: { status: { in: ['BUILDING', 'READY'] }, ...(isGlobal ? {} : { organizationId: document.organizationId }) },
        distinct: ['modelKey'],
        select: { modelKey: true },
      });
      for (const b of building) keys.add(b.modelKey);
    }
    return [...keys].map((k) => embeddingModelByKey(k)).filter((m): m is EmbeddingModel => m !== null);
  }

  /** 공용 문서는 아직 색인이 없는 기관(기본 모델 사용)에서도 검색되어야 한다 */
  private defaultModelKeyIfNeeded(isGlobal: boolean): string | null {
    return isGlobal ? this.defaultModel().modelKey : null;
  }

  async missingEmbeddings(versionId: string, modelKey: string, db: Tx | PrismaService = this.prisma): Promise<number> {
    const [r] = await db.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM knowledge_chunks c WHERE c.document_version_id = ${versionId}::uuid
        AND NOT EXISTS (SELECT 1 FROM knowledge_embeddings e WHERE e.chunk_id = c.id AND e.model_key = ${modelKey})`;
    return Number(r?.n ?? 0);
  }

  /** 모델을 바꿔도 검색되어야 하는 조각(기관의 공개·검토 대기 문서 + 공개된 공용 문서) */
  indexTarget(organizationId: string): Prisma.Sql {
    return Prisma.sql`FROM knowledge_chunks c JOIN knowledge_document_versions v ON v.id = c.document_version_id JOIN knowledge_documents d ON d.id = v.document_id
      WHERE d.deleted_at IS NULL AND ((d.organization_id = ${organizationId}::uuid AND v.status IN ('PUBLISHED', 'READY_FOR_REVIEW')) OR (d.visibility = 'GLOBAL' AND v.status = 'PUBLISHED'))`;
  }

  async indexCounts(organizationId: string, modelKey: string, db: Tx | PrismaService = this.prisma): Promise<{ target: number; missing: number }> {
    const [r] = await db.$queryRaw<{ target: bigint; missing: bigint }[]>`
      SELECT count(*) AS target, count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM knowledge_embeddings e WHERE e.chunk_id = c.id AND e.model_key = ${modelKey})) AS missing
      ${this.indexTarget(organizationId)}`;
    return { target: Number(r?.target ?? 0), missing: Number(r?.missing ?? 0) };
  }
}
