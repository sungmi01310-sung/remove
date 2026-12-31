-- CreateEnum
CREATE TYPE "agent_run_status" AS ENUM ('CREATED', 'QUEUED', 'PLANNING', 'EXECUTING', 'AGGREGATING', 'GENERATING', 'VALIDATING', 'WAITING_FOR_REVIEW', 'APPROVED', 'REJECTED', 'COMPLETED', 'PARTIAL', 'FAILED', 'CANCELLED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "agent_thread_status" AS ENUM ('ACTIVE', 'CLOSED', 'DELETED');

-- CreateEnum
CREATE TYPE "agent_review_decision" AS ENUM ('APPROVE', 'REQUEST_CHANGES', 'REJECT');

-- AlterTable
ALTER TABLE "ai_jobs" ADD COLUMN     "agent_run_id" UUID;

-- CreateTable
CREATE TABLE "agent_threads" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "patient_id" UUID,
    "status" "agent_thread_status" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_activity_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "purged_at" TIMESTAMPTZ(3),

    CONSTRAINT "agent_threads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_runs" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "thread_id" UUID NOT NULL,
    "status" "agent_run_status" NOT NULL DEFAULT 'CREATED',
    "request_text" VARCHAR(500),
    "request_sha256" CHAR(64) NOT NULL,
    "include_experimental" BOOLEAN NOT NULL DEFAULT false,
    "auth_session_id" UUID NOT NULL,
    "capability_hash" CHAR(64),
    "capability_expires_at" TIMESTAMPTZ(3),
    "consent_revision" CHAR(64),
    "intent" VARCHAR(40),
    "intent_source" VARCHAR(16),
    "route" VARCHAR(16),
    "plan" JSONB,
    "graph_version" VARCHAR(20) NOT NULL,
    "outcome" VARCHAR(32),
    "error_code" VARCHAR(64),
    "current_draft_version" INTEGER NOT NULL DEFAULT 0,
    "result_draft_id" UUID,
    "llm_model_id" VARCHAR(80),
    "llm_model_digest" CHAR(64),
    "is_mock" BOOLEAN NOT NULL DEFAULT false,
    "prompt_hashes" JSONB,
    "usage" JSONB,
    "evidence_counter" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMPTZ(3),
    "review_requested_at" TIMESTAMPTZ(3),
    "review_expires_at" TIMESTAMPTZ(3),
    "completed_at" TIMESTAMPTZ(3),

    CONSTRAINT "agent_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_tool_executions" (
    "id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "tool_call_id" VARCHAR(80) NOT NULL,
    "tool_name" VARCHAR(60) NOT NULL,
    "skill" VARCHAR(24) NOT NULL,
    "arguments_hash" CHAR(64) NOT NULL,
    "status" VARCHAR(16) NOT NULL,
    "result_count" INTEGER,
    "result_summary" JSONB,
    "duration_ms" INTEGER NOT NULL,
    "attempt_count" INTEGER NOT NULL DEFAULT 1,
    "error_code" VARCHAR(64),
    "started_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agent_tool_executions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_trace_spans" (
    "id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "span_key" VARCHAR(120) NOT NULL,
    "parent_key" VARCHAR(120),
    "kind" VARCHAR(8) NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "status" VARCHAR(16) NOT NULL,
    "started_at" TIMESTAMPTZ(3) NOT NULL,
    "ended_at" TIMESTAMPTZ(3),
    "duration_ms" INTEGER,
    "result_count" INTEGER,
    "error_code" VARCHAR(64),
    "model_id" VARCHAR(80),
    "prompt_version" VARCHAR(40),
    "input_tokens" INTEGER,
    "output_tokens" INTEGER,
    "retry_count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "agent_trace_spans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_evidence_references" (
    "id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "evidence_id" VARCHAR(8) NOT NULL,
    "evidence_type" VARCHAR(32) NOT NULL,
    "source_id" UUID NOT NULL,
    "source_version" VARCHAR(80) NOT NULL,
    "dedupe_key" CHAR(64) NOT NULL,
    "content_hash" CHAR(64) NOT NULL,
    "source_state" CHAR(64) NOT NULL,
    "payload" JSONB,
    "recorded_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agent_evidence_references_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_run_artifacts" (
    "id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "key" VARCHAR(80) NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "content" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agent_run_artifacts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_drafts" (
    "id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "schema_version" VARCHAR(10) NOT NULL,
    "output_type" VARCHAR(32) NOT NULL,
    "content" JSONB,
    "content_sha256" CHAR(64) NOT NULL,
    "evidence_snapshot_hash" CHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "purged_at" TIMESTAMPTZ(3),

    CONSTRAINT "agent_drafts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_reviews" (
    "id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "draft_id" UUID NOT NULL,
    "draft_version" INTEGER NOT NULL,
    "draft_content_hash" CHAR(64) NOT NULL,
    "evidence_snapshot_hash" CHAR(64) NOT NULL,
    "reviewer_membership_id" UUID NOT NULL,
    "decision" "agent_review_decision" NOT NULL,
    "comment" VARCHAR(500),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agent_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "agent_threads_membership_id_last_activity_at_idx" ON "agent_threads"("membership_id", "last_activity_at");

-- CreateIndex
CREATE INDEX "agent_threads_organization_id_patient_id_idx" ON "agent_threads"("organization_id", "patient_id");

-- CreateIndex
CREATE INDEX "agent_threads_status_expires_at_idx" ON "agent_threads"("status", "expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "agent_threads_organization_id_id_key" ON "agent_threads"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "agent_runs_result_draft_id_key" ON "agent_runs"("result_draft_id");

-- CreateIndex
CREATE INDEX "agent_runs_organization_id_status_created_at_idx" ON "agent_runs"("organization_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "agent_runs_thread_id_created_at_idx" ON "agent_runs"("thread_id", "created_at");

-- CreateIndex
CREATE INDEX "agent_runs_status_review_expires_at_idx" ON "agent_runs"("status", "review_expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "agent_runs_organization_id_id_key" ON "agent_runs"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "agent_runs_one_open_per_thread_key" ON "agent_runs"("thread_id") WHERE (status = ANY (ARRAY['CREATED'::agent_run_status, 'QUEUED'::agent_run_status, 'PLANNING'::agent_run_status, 'EXECUTING'::agent_run_status, 'AGGREGATING'::agent_run_status, 'GENERATING'::agent_run_status, 'VALIDATING'::agent_run_status, 'WAITING_FOR_REVIEW'::agent_run_status, 'APPROVED'::agent_run_status]));

-- CreateIndex
CREATE INDEX "agent_tool_executions_created_at_tool_name_idx" ON "agent_tool_executions"("created_at", "tool_name");

-- CreateIndex
CREATE UNIQUE INDEX "agent_tool_executions_run_id_tool_call_id_key" ON "agent_tool_executions"("run_id", "tool_call_id");

-- CreateIndex
CREATE UNIQUE INDEX "agent_trace_spans_run_id_span_key_key" ON "agent_trace_spans"("run_id", "span_key");

-- CreateIndex
CREATE INDEX "agent_evidence_references_source_id_idx" ON "agent_evidence_references"("source_id");

-- CreateIndex
CREATE UNIQUE INDEX "agent_evidence_references_run_id_evidence_id_key" ON "agent_evidence_references"("run_id", "evidence_id");

-- CreateIndex
CREATE UNIQUE INDEX "agent_evidence_references_run_id_dedupe_key_key" ON "agent_evidence_references"("run_id", "dedupe_key");

-- CreateIndex
CREATE UNIQUE INDEX "agent_run_artifacts_run_id_key_key" ON "agent_run_artifacts"("run_id", "key");

-- CreateIndex
CREATE UNIQUE INDEX "agent_drafts_run_id_version_key" ON "agent_drafts"("run_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "agent_drafts_id_run_id_key" ON "agent_drafts"("id", "run_id");

-- CreateIndex
CREATE UNIQUE INDEX "agent_reviews_draft_id_key" ON "agent_reviews"("draft_id");

-- CreateIndex
CREATE INDEX "agent_reviews_run_id_created_at_idx" ON "agent_reviews"("run_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "ai_jobs_one_active_per_agent_run_key" ON "ai_jobs"("agent_run_id") WHERE (status = ANY (ARRAY['QUEUED'::ai_job_status, 'RUNNING'::ai_job_status, 'PENDING'::ai_job_status, 'RETRYING'::ai_job_status, 'CANCEL_REQUESTED'::ai_job_status]));

-- AddForeignKey
ALTER TABLE "ai_jobs" ADD CONSTRAINT "ai_jobs_organization_id_agent_run_id_fkey" FOREIGN KEY ("organization_id", "agent_run_id") REFERENCES "agent_runs"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_threads" ADD CONSTRAINT "agent_threads_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_threads" ADD CONSTRAINT "agent_threads_membership_id_user_id_fkey" FOREIGN KEY ("membership_id", "user_id") REFERENCES "memberships"("id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_threads" ADD CONSTRAINT "agent_threads_organization_id_patient_id_fkey" FOREIGN KEY ("organization_id", "patient_id") REFERENCES "patients"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_organization_id_thread_id_fkey" FOREIGN KEY ("organization_id", "thread_id") REFERENCES "agent_threads"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_result_draft_id_fkey" FOREIGN KEY ("result_draft_id") REFERENCES "agent_drafts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_tool_executions" ADD CONSTRAINT "agent_tool_executions_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "agent_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_trace_spans" ADD CONSTRAINT "agent_trace_spans_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "agent_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_evidence_references" ADD CONSTRAINT "agent_evidence_references_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "agent_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_run_artifacts" ADD CONSTRAINT "agent_run_artifacts_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "agent_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_drafts" ADD CONSTRAINT "agent_drafts_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "agent_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_reviews" ADD CONSTRAINT "agent_reviews_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "agent_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_reviews" ADD CONSTRAINT "agent_reviews_draft_id_run_id_fkey" FOREIGN KEY ("draft_id", "run_id") REFERENCES "agent_drafts"("id", "run_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_reviews" ADD CONSTRAINT "agent_reviews_reviewer_membership_id_fkey" FOREIGN KEY ("reviewer_membership_id") REFERENCES "memberships"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ═════════════════════════════════════════════════════════════════════════════
-- Prisma로 표현할 수 없는 제약·트리거 (기존 데이터는 바꾸거나 지우지 않는다)
-- ═════════════════════════════════════════════════════════════════════════════

ALTER TABLE "ai_jobs" DROP CONSTRAINT "ai_jobs_single_target_chk";
ALTER TABLE "ai_jobs" DROP CONSTRAINT "ai_jobs_target_matches_type_chk";
ALTER TABLE "ai_jobs"
  ADD CONSTRAINT "ai_jobs_single_target_chk" CHECK (
    CASE WHEN job_type IN ('PIPELINE_CHECK', 'POSE_ESTIMATION')
      THEN num_nonnulls(assessment_id, motion_session_id, consultation_id, knowledge_document_id, report_id, knowledge_question_id, knowledge_index_id, agent_run_id) = 0
           AND patient_id IS NULL
      ELSE num_nonnulls(assessment_id, motion_session_id, consultation_id, knowledge_document_id, report_id, knowledge_question_id, knowledge_index_id, agent_run_id) = 1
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
      WHEN 'AGENT_WORKFLOW_RUN'      THEN agent_run_id IS NOT NULL
      WHEN 'AGENT_WORKFLOW_RESUME'   THEN agent_run_id IS NOT NULL
      ELSE FALSE
    END
  );

ALTER TABLE "agent_runs"
  ADD CONSTRAINT "agent_runs_failed_chk" CHECK (status <> 'FAILED' OR error_code IS NOT NULL),
  ADD CONSTRAINT "agent_runs_capability_chk" CHECK ((capability_hash IS NULL) = (capability_expires_at IS NULL)),
  ADD CONSTRAINT "agent_runs_mock_chk" CHECK (NOT is_mock OR llm_model_digest IS NULL),
  ADD CONSTRAINT "agent_runs_review_chk" CHECK (status <> 'WAITING_FOR_REVIEW' OR (review_expires_at IS NOT NULL AND current_draft_version >= 1));
ALTER TABLE "agent_drafts"
  ADD CONSTRAINT "agent_drafts_version_chk" CHECK (version >= 1),
  ADD CONSTRAINT "agent_drafts_purged_chk" CHECK ((purged_at IS NULL) = (content IS NOT NULL));
ALTER TABLE "agent_evidence_references"
  ADD CONSTRAINT "agent_evidence_id_chk" CHECK (evidence_id ~ '^E[0-9]{3,6}$');

-- 끝난 실행은 다시 열 수 없고, 결과로 지정한 초안은 그 실행의 초안이어야 한다
CREATE FUNCTION remove_agent_run_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status IN ('COMPLETED', 'PARTIAL', 'FAILED', 'CANCELLED', 'EXPIRED', 'REJECTED') AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'agent run is already finished' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.thread_id <> OLD.thread_id OR NEW.organization_id <> OLD.organization_id OR NEW.request_sha256 <> OLD.request_sha256 THEN
    RAISE EXCEPTION 'agent run scope is immutable' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.result_draft_id IS NOT NULL AND NEW.result_draft_id IS DISTINCT FROM OLD.result_draft_id
     AND NOT EXISTS (
       SELECT 1 FROM agent_drafts d WHERE d.id = NEW.result_draft_id AND d.run_id = NEW.id
         -- 검토가 필요한 초안은 바로 그 초안을 승인한 기록이 있어야 결과가 된다
         AND (d.content -> 'reviewRequired' = 'false'::jsonb
              OR EXISTS (SELECT 1 FROM agent_reviews v WHERE v.draft_id = d.id AND v.decision = 'APPROVE'))
     ) THEN
    RAISE EXCEPTION 'result draft is not from this run or not approved' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "agent_runs_guard" BEFORE UPDATE ON "agent_runs" FOR EACH ROW EXECUTE FUNCTION remove_agent_run_guard();

-- 대화는 만든 사람·기관·환자에 고정된다(다른 환자로 재사용 불가)
CREATE FUNCTION remove_agent_thread_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.organization_id <> OLD.organization_id OR NEW.membership_id <> OLD.membership_id OR NEW.user_id <> OLD.user_id
     OR NEW.patient_id IS DISTINCT FROM OLD.patient_id THEN
    RAISE EXCEPTION 'agent thread scope is immutable' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "agent_threads_guard" BEFORE UPDATE ON "agent_threads" FOR EACH ROW EXECUTE FUNCTION remove_agent_thread_guard();

-- 초안 내용은 바꿀 수 없다. 보관 만료로 본문을 지우는 것만 허용한다
CREATE FUNCTION remove_agent_draft_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.purged_at IS NULL AND NEW.purged_at IS NOT NULL AND NEW.content IS NULL
     AND NEW.run_id = OLD.run_id AND NEW.version = OLD.version AND NEW.content_sha256 = OLD.content_sha256
     AND NEW.evidence_snapshot_hash = OLD.evidence_snapshot_hash THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'agent draft is immutable' USING ERRCODE = 'integrity_constraint_violation';
END $$;
CREATE TRIGGER "agent_drafts_guard" BEFORE UPDATE ON "agent_drafts" FOR EACH ROW EXECUTE FUNCTION remove_agent_draft_guard();

-- 검토 결정은 수정할 수 없다. 보관 만료로 의견 본문을 지우는 것만 허용한다
CREATE FUNCTION remove_agent_review_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.comment IS NULL AND to_jsonb(NEW) - 'comment' = to_jsonb(OLD) - 'comment' THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'agent review is append-only' USING ERRCODE = 'integrity_constraint_violation';
END $$;
CREATE TRIGGER "agent_reviews_guard" BEFORE UPDATE ON "agent_reviews" FOR EACH ROW EXECUTE FUNCTION remove_agent_review_guard();

-- 근거는 등록 후 바꿀 수 없다. 보관 만료로 payload를 지우는 것만 허용한다
CREATE FUNCTION remove_agent_evidence_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.payload IS NULL AND NEW.run_id = OLD.run_id AND NEW.evidence_id = OLD.evidence_id AND NEW.source_id = OLD.source_id
     AND NEW.content_hash = OLD.content_hash AND NEW.source_state = OLD.source_state THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'agent evidence is immutable' USING ERRCODE = 'integrity_constraint_violation';
END $$;
CREATE TRIGGER "agent_evidence_guard" BEFORE UPDATE ON "agent_evidence_references" FOR EACH ROW EXECUTE FUNCTION remove_agent_evidence_guard();
