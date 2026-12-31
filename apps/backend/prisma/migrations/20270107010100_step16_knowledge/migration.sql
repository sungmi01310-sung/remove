-- STEP 16 Knowledge AI: 버전 있는 지식 문서, Chunk, pgvector 임베딩, 질문·인용, 공개 이력.
--
-- 안전 조건: STEP 04에서 만든 knowledge_documents·knowledge_chunks는 어떤 기능도 쓰지 않아 비어 있어야 한다.
-- 한 행이라도 있으면 열을 지우기 전에 전체 마이그레이션을 중단한다(데이터 손실 방지).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "knowledge_documents") OR EXISTS (SELECT 1 FROM "knowledge_chunks") THEN
    RAISE EXCEPTION 'STEP 16 migration stopped: knowledge_documents/knowledge_chunks contain rows. Back up and convert them first.';
  END IF;
END $$;

-- pgvector(벡터 검색), pg_trgm(부분 문자열 유사도). 서버에 확장 파일이 있어야 한다(infrastructure/postgres/Dockerfile)
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- CreateEnum
CREATE TYPE "knowledge_version_status" AS ENUM ('DRAFT', 'UPLOADED', 'VALIDATING', 'PARSING', 'CHUNKING', 'EMBEDDING', 'INDEXING', 'READY_FOR_REVIEW', 'PUBLISHED', 'SUPERSEDED', 'FAILED', 'REVOKED', 'DELETING', 'DELETED');

-- CreateEnum
CREATE TYPE "knowledge_visibility" AS ENUM ('ORGANIZATION', 'GLOBAL');

-- CreateEnum
CREATE TYPE "knowledge_category" AS ENUM ('CAPTURE', 'RECORD', 'ANALYSIS', 'QUALITY', 'PRIVACY', 'OPERATION', 'TRAINING', 'GLOSSARY', 'OTHER');

-- CreateEnum
CREATE TYPE "knowledge_source_format" AS ENUM ('PDF', 'MARKDOWN', 'TXT');

-- CreateEnum
CREATE TYPE "knowledge_publication_action" AS ENUM ('PUBLISH', 'SUPERSEDE', 'REVOKE', 'DELETE');

-- CreateEnum
CREATE TYPE "knowledge_index_status" AS ENUM ('BUILDING', 'READY', 'ACTIVE', 'FAILED', 'RETIRED');

-- CreateEnum
CREATE TYPE "knowledge_answer_status" AS ENUM ('ANSWERED', 'PARTIAL_ANSWER', 'INSUFFICIENT_EVIDENCE', 'CONFLICTING_EVIDENCE', 'UNSUPPORTED_QUESTION', 'GENERATION_FAILED');

-- CreateEnum
CREATE TYPE "knowledge_citation_integrity" AS ENUM ('VERIFIED', 'AMBIGUOUS');

-- CreateEnum
CREATE TYPE "knowledge_retrieval_kind" AS ENUM ('SEARCH', 'ANSWER');

-- DropForeignKey
ALTER TABLE "knowledge_chunks" DROP CONSTRAINT "knowledge_chunks_embedding_model_version_id_fkey";

-- DropForeignKey
ALTER TABLE "knowledge_chunks" DROP CONSTRAINT "knowledge_chunks_organization_id_document_id_fkey";

-- DropForeignKey
ALTER TABLE "knowledge_documents" DROP CONSTRAINT "knowledge_documents_approved_by_user_id_fkey";

-- DropForeignKey
ALTER TABLE "knowledge_documents" DROP CONSTRAINT "knowledge_documents_organization_id_media_asset_id_fkey";

-- DropForeignKey
ALTER TABLE "knowledge_documents" DROP CONSTRAINT "knowledge_documents_uploaded_by_user_id_fkey";

-- DropIndex
DROP INDEX "knowledge_chunks_document_id_chunk_index_key";

-- DropIndex
DROP INDEX "knowledge_chunks_organization_id_index_status_idx";

-- DropIndex
DROP INDEX "knowledge_chunks_vector_point_id_key";

-- DropIndex
DROP INDEX "knowledge_documents_organization_id_status_idx";

-- AlterTable
ALTER TABLE "ai_jobs" ADD COLUMN     "knowledge_index_id" UUID,
ADD COLUMN     "knowledge_question_id" UUID;

-- AlterTable
ALTER TABLE "knowledge_chunks" DROP COLUMN "document_id",
DROP COLUMN "embedding_model_version_id",
DROP COLUMN "index_status",
DROP COLUMN "page_number",
DROP COLUMN "updated_at",
DROP COLUMN "vector_point_id",
ADD COLUMN     "content" TEXT NOT NULL,
ADD COLUMN     "document_version_id" UUID NOT NULL,
ADD COLUMN     "page_end" INTEGER,
ADD COLUMN     "page_start" INTEGER,
ADD COLUMN     "search_text" TEXT NOT NULL,
ADD COLUMN     "section_path" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "source_end" INTEGER NOT NULL,
ADD COLUMN     "source_start" INTEGER NOT NULL,
ADD COLUMN     "token_count" INTEGER NOT NULL,
ALTER COLUMN "content_hash" SET DATA TYPE CHAR(64);

-- AlterTable
ALTER TABLE "knowledge_documents" DROP COLUMN "approved_at",
DROP COLUMN "approved_by_user_id",
DROP COLUMN "audience",
DROP COLUMN "checksum",
DROP COLUMN "document_version",
DROP COLUMN "indexed_at",
DROP COLUMN "media_asset_id",
DROP COLUMN "source_uri",
DROP COLUMN "status",
DROP COLUMN "uploaded_by_user_id",
ADD COLUMN     "active_version_id" UUID,
ADD COLUMN     "category" "knowledge_category" NOT NULL DEFAULT 'OTHER',
ADD COLUMN     "created_by_user_id" UUID NOT NULL,
ADD COLUMN     "description" VARCHAR(1000),
ADD COLUMN     "license" VARCHAR(200),
ADD COLUMN     "publisher" VARCHAR(200),
ADD COLUMN     "source_url" VARCHAR(2048),
ADD COLUMN     "visibility" "knowledge_visibility" NOT NULL DEFAULT 'ORGANIZATION',
ALTER COLUMN "title" SET DATA TYPE VARCHAR(200),
ALTER COLUMN "source_type" SET DEFAULT 'UPLOAD';

-- DropEnum
DROP TYPE "document_status";

-- DropEnum
DROP TYPE "index_status";

-- DropEnum
DROP TYPE "knowledge_audience";

-- CreateTable
CREATE TABLE "knowledge_document_versions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "version_number" INTEGER NOT NULL,
    "version_label" VARCHAR(40),
    "media_asset_id" UUID NOT NULL,
    "source_format" "knowledge_source_format" NOT NULL,
    "file_sha256" CHAR(64) NOT NULL,
    "status" "knowledge_version_status" NOT NULL DEFAULT 'UPLOADED',
    "progress" INTEGER NOT NULL DEFAULT 0,
    "error_code" VARCHAR(64),
    "extracted_text_sha256" CHAR(64),
    "parser_version" VARCHAR(80),
    "normalizer_version" VARCHAR(40),
    "chunker_version" VARCHAR(40),
    "chunking_config" JSONB,
    "chunking_config_hash" CHAR(64),
    "page_spans" JSONB,
    "page_count" INTEGER,
    "character_count" INTEGER,
    "chunk_count" INTEGER,
    "warnings" VARCHAR(64)[] DEFAULT ARRAY[]::VARCHAR(64)[],
    "created_by_user_id" UUID NOT NULL,
    "reviewed_by_user_id" UUID,
    "reviewed_at" TIMESTAMPTZ(3),
    "published_at" TIMESTAMPTZ(3),
    "revoked_at" TIMESTAMPTZ(3),
    "deleted_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "knowledge_document_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "knowledge_embeddings" (
    "chunk_id" UUID NOT NULL,
    "model_key" VARCHAR(120) NOT NULL,
    "dimension" INTEGER NOT NULL,
    "embedding" vector NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "knowledge_embeddings_pkey" PRIMARY KEY ("chunk_id","model_key")
);

-- CreateTable
CREATE TABLE "knowledge_corpus_states" (
    "organization_id" UUID NOT NULL,
    "active_model_id" VARCHAR(80) NOT NULL,
    "active_model_key" VARCHAR(120) NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "knowledge_corpus_states_pkey" PRIMARY KEY ("organization_id")
);

-- CreateTable
CREATE TABLE "knowledge_embedding_indexes" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "model_id" VARCHAR(80) NOT NULL,
    "model_key" VARCHAR(120) NOT NULL,
    "dimension" INTEGER NOT NULL,
    "status" "knowledge_index_status" NOT NULL DEFAULT 'BUILDING',
    "snapshot_revision" INTEGER NOT NULL DEFAULT 0,
    "target_chunks" INTEGER NOT NULL DEFAULT 0,
    "embedded_chunks" INTEGER NOT NULL DEFAULT 0,
    "error_code" VARCHAR(64),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "activated_at" TIMESTAMPTZ(3),

    CONSTRAINT "knowledge_embedding_indexes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "knowledge_publication_history" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "document_version_id" UUID NOT NULL,
    "actor_user_id" UUID NOT NULL,
    "action" "knowledge_publication_action" NOT NULL,
    "previous_status" "knowledge_version_status" NOT NULL,
    "new_status" "knowledge_version_status" NOT NULL,
    "reason" VARCHAR(500),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "knowledge_publication_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "knowledge_permissions" (
    "membership_id" UUID NOT NULL,
    "can_manage" BOOLEAN NOT NULL DEFAULT false,
    "can_publish" BOOLEAN NOT NULL DEFAULT false,
    "can_publish_global" BOOLEAN NOT NULL DEFAULT false,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "knowledge_permissions_pkey" PRIMARY KEY ("membership_id")
);

-- CreateTable
CREATE TABLE "knowledge_questions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "asked_by_user_id" UUID NOT NULL,
    "asked_by_membership_id" UUID NOT NULL,
    "question_text" VARCHAR(500),
    "category" "knowledge_category",
    "answer_status" "knowledge_answer_status",
    "status_reason" VARCHAR(64),
    "claims" JSONB,
    "limitations" VARCHAR(300)[] DEFAULT ARRAY[]::VARCHAR(300)[],
    "rejected_claim_count" INTEGER NOT NULL DEFAULT 0,
    "retrieval" JSONB,
    "corpus_version" VARCHAR(80),
    "llm_model_id" VARCHAR(80),
    "llm_model_digest" CHAR(64),
    "is_mock" BOOLEAN NOT NULL DEFAULT false,
    "prompt_version" VARCHAR(40),
    "prompt_hash" CHAR(64),
    "generation_ms" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(3),
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "purged_at" TIMESTAMPTZ(3),

    CONSTRAINT "knowledge_questions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "knowledge_citations" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "question_id" UUID NOT NULL,
    "ordinal" INTEGER NOT NULL,
    "claim_ref" VARCHAR(20) NOT NULL,
    "document_version_id" UUID NOT NULL,
    "chunk_id" UUID,
    "integrity" "knowledge_citation_integrity" NOT NULL,
    "source_start" INTEGER,
    "source_end" INTEGER,
    "quote_sha256" CHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "knowledge_citations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "knowledge_retrieval_logs" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "kind" "knowledge_retrieval_kind" NOT NULL,
    "strategy" VARCHAR(40) NOT NULL,
    "config_version" VARCHAR(40) NOT NULL,
    "embedding_model" VARCHAR(120),
    "reranker_model" VARCHAR(120),
    "corpus_version" VARCHAR(80) NOT NULL,
    "dense_count" INTEGER NOT NULL,
    "lexical_count" INTEGER NOT NULL,
    "fused_count" INTEGER NOT NULL,
    "result_count" INTEGER NOT NULL,
    "query_embedding_ms" INTEGER NOT NULL,
    "database_ms" INTEGER NOT NULL,
    "rerank_ms" INTEGER NOT NULL,
    "total_ms" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "knowledge_retrieval_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_document_versions_media_asset_id_key" ON "knowledge_document_versions"("media_asset_id");

-- CreateIndex
CREATE INDEX "knowledge_document_versions_organization_id_status_idx" ON "knowledge_document_versions"("organization_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_document_versions_organization_id_id_key" ON "knowledge_document_versions"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_document_versions_document_id_version_number_key" ON "knowledge_document_versions"("document_id", "version_number");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_versions_one_published_key" ON "knowledge_document_versions"("document_id") WHERE (status = 'PUBLISHED'::knowledge_version_status);

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_embedding_indexes_organization_id_id_key" ON "knowledge_embedding_indexes"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_embedding_indexes_organization_id_model_key_key" ON "knowledge_embedding_indexes"("organization_id", "model_key");

-- CreateIndex
CREATE INDEX "knowledge_publication_history_document_version_id_created_a_idx" ON "knowledge_publication_history"("document_version_id", "created_at");

-- CreateIndex
CREATE INDEX "knowledge_questions_organization_id_asked_by_user_id_create_idx" ON "knowledge_questions"("organization_id", "asked_by_user_id", "created_at");

-- CreateIndex
CREATE INDEX "knowledge_questions_expires_at_idx" ON "knowledge_questions"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_questions_organization_id_id_key" ON "knowledge_questions"("organization_id", "id");

-- CreateIndex
CREATE INDEX "knowledge_citations_document_version_id_idx" ON "knowledge_citations"("document_version_id");

-- CreateIndex
CREATE INDEX "knowledge_citations_chunk_id_idx" ON "knowledge_citations"("chunk_id");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_citations_question_id_ordinal_key" ON "knowledge_citations"("question_id", "ordinal");

-- CreateIndex
CREATE INDEX "knowledge_retrieval_logs_organization_id_created_at_idx" ON "knowledge_retrieval_logs"("organization_id", "created_at");

-- CreateIndex
CREATE INDEX "knowledge_retrieval_logs_created_at_idx" ON "knowledge_retrieval_logs"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "ai_jobs_one_active_per_knowledge_question_key" ON "ai_jobs"("job_type", "knowledge_question_id") WHERE (status = ANY (ARRAY['QUEUED'::ai_job_status, 'RUNNING'::ai_job_status, 'PENDING'::ai_job_status, 'RETRYING'::ai_job_status, 'CANCEL_REQUESTED'::ai_job_status]));

-- CreateIndex
CREATE UNIQUE INDEX "ai_jobs_one_active_per_knowledge_index_key" ON "ai_jobs"("job_type", "knowledge_index_id") WHERE (status = ANY (ARRAY['QUEUED'::ai_job_status, 'RUNNING'::ai_job_status, 'PENDING'::ai_job_status, 'RETRYING'::ai_job_status, 'CANCEL_REQUESTED'::ai_job_status]));

-- CreateIndex
CREATE INDEX "knowledge_chunks_search_trgm_idx" ON "knowledge_chunks" USING GIN ("search_text" gin_trgm_ops);

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_chunks_document_version_id_chunk_index_key" ON "knowledge_chunks"("document_version_id", "chunk_index");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_documents_active_version_id_key" ON "knowledge_documents"("active_version_id");

-- CreateIndex
CREATE INDEX "knowledge_documents_organization_id_updated_at_idx" ON "knowledge_documents"("organization_id", "updated_at");

-- CreateIndex
CREATE INDEX "knowledge_documents_visibility_idx" ON "knowledge_documents"("visibility");

-- AddForeignKey
ALTER TABLE "knowledge_documents" ADD CONSTRAINT "knowledge_documents_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_documents" ADD CONSTRAINT "knowledge_documents_active_version_id_fkey" FOREIGN KEY ("active_version_id") REFERENCES "knowledge_document_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_document_versions" ADD CONSTRAINT "knowledge_document_versions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_document_versions" ADD CONSTRAINT "knowledge_document_versions_organization_id_document_id_fkey" FOREIGN KEY ("organization_id", "document_id") REFERENCES "knowledge_documents"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_document_versions" ADD CONSTRAINT "knowledge_document_versions_organization_id_media_asset_id_fkey" FOREIGN KEY ("organization_id", "media_asset_id") REFERENCES "media_assets"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_document_versions" ADD CONSTRAINT "knowledge_document_versions_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_document_versions" ADD CONSTRAINT "knowledge_document_versions_reviewed_by_user_id_fkey" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_chunks" ADD CONSTRAINT "knowledge_chunks_organization_id_document_version_id_fkey" FOREIGN KEY ("organization_id", "document_version_id") REFERENCES "knowledge_document_versions"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_embeddings" ADD CONSTRAINT "knowledge_embeddings_chunk_id_fkey" FOREIGN KEY ("chunk_id") REFERENCES "knowledge_chunks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_corpus_states" ADD CONSTRAINT "knowledge_corpus_states_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_embedding_indexes" ADD CONSTRAINT "knowledge_embedding_indexes_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_publication_history" ADD CONSTRAINT "knowledge_publication_history_organization_id_document_ver_fkey" FOREIGN KEY ("organization_id", "document_version_id") REFERENCES "knowledge_document_versions"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_publication_history" ADD CONSTRAINT "knowledge_publication_history_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_permissions" ADD CONSTRAINT "knowledge_permissions_membership_id_fkey" FOREIGN KEY ("membership_id") REFERENCES "memberships"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_questions" ADD CONSTRAINT "knowledge_questions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_questions" ADD CONSTRAINT "knowledge_questions_asked_by_user_id_fkey" FOREIGN KEY ("asked_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_citations" ADD CONSTRAINT "knowledge_citations_organization_id_question_id_fkey" FOREIGN KEY ("organization_id", "question_id") REFERENCES "knowledge_questions"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_citations" ADD CONSTRAINT "knowledge_citations_document_version_id_fkey" FOREIGN KEY ("document_version_id") REFERENCES "knowledge_document_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_citations" ADD CONSTRAINT "knowledge_citations_chunk_id_fkey" FOREIGN KEY ("chunk_id") REFERENCES "knowledge_chunks"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_retrieval_logs" ADD CONSTRAINT "knowledge_retrieval_logs_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_jobs" ADD CONSTRAINT "ai_jobs_organization_id_knowledge_question_id_fkey" FOREIGN KEY ("organization_id", "knowledge_question_id") REFERENCES "knowledge_questions"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_jobs" ADD CONSTRAINT "ai_jobs_organization_id_knowledge_index_id_fkey" FOREIGN KEY ("organization_id", "knowledge_index_id") REFERENCES "knowledge_embedding_indexes"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ═════════════════════════════════════════════════════════════════════════════
-- Prisma로 표현할 수 없는 제약·인덱스·트리거
-- ═════════════════════════════════════════════════════════════════════════════

ALTER TABLE "ai_jobs" DROP CONSTRAINT "ai_jobs_single_target_chk";
ALTER TABLE "ai_jobs" DROP CONSTRAINT "ai_jobs_target_matches_type_chk";
ALTER TABLE "ai_jobs"
  ADD CONSTRAINT "ai_jobs_single_target_chk" CHECK (
    CASE WHEN job_type IN ('PIPELINE_CHECK', 'POSE_ESTIMATION')
      THEN num_nonnulls(assessment_id, motion_session_id, consultation_id, knowledge_document_id, report_id, knowledge_question_id, knowledge_index_id) = 0
           AND patient_id IS NULL
      ELSE num_nonnulls(assessment_id, motion_session_id, consultation_id, knowledge_document_id, report_id, knowledge_question_id, knowledge_index_id) = 1
    END
  ),
  ADD CONSTRAINT "ai_jobs_target_matches_type_chk" CHECK (
    CASE job_type
      WHEN 'POSTURE_ANALYSIS'        THEN assessment_id IS NOT NULL OR motion_session_id IS NOT NULL
      WHEN 'GAIT_ANALYSIS'           THEN assessment_id IS NOT NULL OR motion_session_id IS NOT NULL
      WHEN 'MOTION_ANALYSIS'         THEN motion_session_id IS NOT NULL
      WHEN 'TRANSCRIPTION'           THEN consultation_id IS NOT NULL
      WHEN 'NOTE_GENERATION'         THEN consultation_id IS NOT NULL
      WHEN 'KNOWLEDGE_INDEXING'      THEN knowledge_document_id IS NOT NULL
      WHEN 'KNOWLEDGE_EMBEDDING_REBUILD' THEN knowledge_index_id IS NOT NULL
      WHEN 'KNOWLEDGE_ANSWER_GENERATION' THEN knowledge_question_id IS NOT NULL
      WHEN 'REPORT_GENERATION'       THEN report_id IS NOT NULL
      WHEN 'PIPELINE_CHECK'          THEN TRUE
      WHEN 'POSE_ESTIMATION'         THEN input_file_id IS NOT NULL
      WHEN 'EXERCISE_CLASSIFICATION' THEN motion_session_id IS NOT NULL
      ELSE FALSE
    END
  );

ALTER TABLE "knowledge_document_versions"
  ADD CONSTRAINT "knowledge_versions_progress_chk" CHECK (progress BETWEEN 0 AND 100),
  ADD CONSTRAINT "knowledge_versions_number_chk" CHECK (version_number >= 1),
  -- 검토자·공개 시각·Chunk가 없는 버전은 공개 상태가 될 수 없다
  ADD CONSTRAINT "knowledge_versions_published_chk" CHECK (
    status <> 'PUBLISHED' OR (reviewed_by_user_id IS NOT NULL AND published_at IS NOT NULL AND chunk_count > 0)
  ),
  ADD CONSTRAINT "knowledge_versions_failed_chk" CHECK (status <> 'FAILED' OR error_code IS NOT NULL);

ALTER TABLE "knowledge_chunks"
  ADD CONSTRAINT "knowledge_chunks_span_chk" CHECK (source_start >= 0 AND source_end > source_start),
  ADD CONSTRAINT "knowledge_chunks_page_chk" CHECK ((page_start IS NULL) = (page_end IS NULL) AND (page_start IS NULL OR (page_start >= 1 AND page_end >= page_start))),
  ADD CONSTRAINT "knowledge_chunks_token_chk" CHECK (token_count > 0 AND chunk_index >= 0);

ALTER TABLE "knowledge_embeddings"
  ADD CONSTRAINT "knowledge_embeddings_dimension_chk" CHECK (dimension = vector_dims(embedding));

ALTER TABLE "knowledge_citations"
  ADD CONSTRAINT "knowledge_citations_located_chk" CHECK (
    (integrity = 'VERIFIED') = (source_start IS NOT NULL AND source_end IS NOT NULL) AND (source_start IS NULL OR source_end > source_start)
  );

ALTER TABLE "knowledge_questions"
  ADD CONSTRAINT "knowledge_questions_purged_chk" CHECK (purged_at IS NULL OR (question_text IS NULL AND claims IS NULL)),
  ADD CONSTRAINT "knowledge_questions_mock_chk" CHECK (NOT is_mock OR llm_model_digest IS NULL);

-- 키워드 검색: 'simple' 설정(형태소 분석 없음). 질의와 같은 식을 써야 인덱스를 쓴다
CREATE INDEX "knowledge_chunks_search_fts_idx" ON "knowledge_chunks" USING GIN (to_tsvector('simple', search_text));

-- 모델별 HNSW(코사인). 허용 목록(app/rag/model_manifest.json)의 모델마다 하나 — 차원이 달라 부분 인덱스로 나눈다
CREATE INDEX "knowledge_embeddings_hnsw_e5_small_idx" ON "knowledge_embeddings"
  USING hnsw ((embedding::vector(384)) vector_cosine_ops) WITH (m = 16, ef_construction = 64)
  WHERE model_key = 'multilingual-e5-small@614241f622f5';
CREATE INDEX "knowledge_embeddings_hnsw_e5_base_idx" ON "knowledge_embeddings"
  USING hnsw ((embedding::vector(768)) vector_cosine_ops) WITH (m = 16, ef_construction = 64)
  WHERE model_key = 'multilingual-e5-base@d12875059715';
CREATE INDEX "knowledge_embeddings_hnsw_bge_m3_idx" ON "knowledge_embeddings"
  USING hnsw ((embedding::vector(1024)) vector_cosine_ops) WITH (m = 16, ef_construction = 64)
  WHERE model_key = 'bge-m3@5617a9f61b02';

-- Chunk 본문은 인용 위치의 기준이므로 수정할 수 없다(삭제는 문서 삭제 절차에서만)
CREATE FUNCTION remove_knowledge_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'integrity_constraint_violation';
END $$;
CREATE TRIGGER "knowledge_chunks_immutable_guard" BEFORE UPDATE ON "knowledge_chunks"
  FOR EACH ROW EXECUTE FUNCTION remove_knowledge_immutable();
CREATE TRIGGER "knowledge_publication_history_immutable_guard" BEFORE UPDATE OR DELETE ON "knowledge_publication_history"
  FOR EACH ROW EXECUTE FUNCTION remove_knowledge_immutable();
