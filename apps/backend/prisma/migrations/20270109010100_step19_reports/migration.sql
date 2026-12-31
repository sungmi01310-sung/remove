-- STEP 19 임상 리포트·PDF. 새 표와 ai_jobs 열 하나만 추가한다. 기존 행은 바꾸거나 지우지 않는다.
-- CreateEnum
CREATE TYPE "report_kind" AS ENUM ('COMPREHENSIVE_REPORT', 'POSTURE_REPORT', 'MOTION_REPORT', 'GAIT_REPORT', 'EXERCISE_ACTIVITY_REPORT', 'CONSULTATION_REPORT', 'CONSULTATION_BRIEF', 'PERIODIC_SUMMARY');

-- CreateEnum
CREATE TYPE "report_version_status" AS ENUM ('DRAFT', 'WAITING_FOR_REVIEW', 'APPROVED', 'QUEUED', 'GENERATING', 'VALIDATING', 'READY', 'FAILED', 'REVOKED', 'DELETING', 'DELETED');

-- CreateEnum
CREATE TYPE "report_publication_status" AS ENUM ('NOT_PUBLISHED', 'PUBLISHED', 'REVOKED');

-- CreateEnum
CREATE TYPE "report_review_decision" AS ENUM ('APPROVE', 'REQUEST_CHANGES', 'REJECT');


-- AlterTable
ALTER TABLE "ai_jobs" ADD COLUMN     "report_version_id" UUID;

-- CreateTable
CREATE TABLE "reports" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "therapist_id" UUID NOT NULL,
    "report_number" VARCHAR(20) NOT NULL,
    "kind" "report_kind" NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "latest_version" INTEGER NOT NULL DEFAULT 1,
    "publication_status" "report_publication_status" NOT NULL DEFAULT 'NOT_PUBLISHED',
    "published_version_id" UUID,
    "created_by_membership_id" UUID NOT NULL,
    "client_request_id" UUID NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "report_versions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "report_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "report_version_status" NOT NULL DEFAULT 'DRAFT',
    "period_from" DATE,
    "period_to" DATE NOT NULL,
    "request" JSONB NOT NULL,
    "snapshot" JSONB,
    "snapshot_hash" CHAR(64) NOT NULL,
    "content" JSONB,
    "content_hash" CHAR(64) NOT NULL,
    "comment" VARCHAR(2000),
    "template_version" VARCHAR(20) NOT NULL,
    "metric_version" VARCHAR(20) NOT NULL,
    "required_consents" TEXT[],
    "submitted_at" TIMESTAMPTZ(3),
    "approved_at" TIMESTAMPTZ(3),
    "ready_at" TIMESTAMPTZ(3),
    "error_code" VARCHAR(64),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "report_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "report_evidence_references" (
    "id" UUID NOT NULL,
    "report_version_id" UUID NOT NULL,
    "ref_no" INTEGER NOT NULL,
    "kind" VARCHAR(16) NOT NULL,
    "source_id" UUID NOT NULL,
    "source_version" VARCHAR(80) NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "report_evidence_references_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "report_artifacts" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "report_version_id" UUID NOT NULL,
    "media_asset_id" UUID NOT NULL,
    "idempotency_key" CHAR(64) NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "page_count" INTEGER NOT NULL,
    "template_version" VARCHAR(20) NOT NULL,
    "renderer_version" VARCHAR(60) NOT NULL,
    "font_version" VARCHAR(40) NOT NULL,
    "render_ms" INTEGER NOT NULL,
    "validation_ms" INTEGER NOT NULL,
    "upload_ms" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "report_artifacts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "report_reviews" (
    "id" UUID NOT NULL,
    "report_version_id" UUID NOT NULL,
    "reviewer_membership_id" UUID NOT NULL,
    "decision" "report_review_decision" NOT NULL,
    "comment" VARCHAR(1000),
    "snapshot_hash" CHAR(64) NOT NULL,
    "content_hash" CHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "report_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "report_publication_history" (
    "id" UUID NOT NULL,
    "report_id" UUID NOT NULL,
    "report_version_id" UUID NOT NULL,
    "status" "report_publication_status" NOT NULL,
    "actor_membership_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "report_publication_history_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "reports_report_number_key" ON "reports"("report_number");

-- CreateIndex
CREATE INDEX "reports_organization_id_patient_id_created_at_idx" ON "reports"("organization_id", "patient_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "reports_organization_id_created_at_idx" ON "reports"("organization_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "reports_organization_id_id_key" ON "reports"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "reports_created_by_membership_id_client_request_id_key" ON "reports"("created_by_membership_id", "client_request_id");

-- CreateIndex
CREATE INDEX "report_versions_organization_id_status_created_at_idx" ON "report_versions"("organization_id", "status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "report_versions_organization_id_id_key" ON "report_versions"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "report_versions_report_id_version_key" ON "report_versions"("report_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "report_versions_id_report_id_key" ON "report_versions"("id", "report_id");

-- CreateIndex
CREATE INDEX "report_evidence_references_source_id_idx" ON "report_evidence_references"("source_id");

-- CreateIndex
CREATE UNIQUE INDEX "report_evidence_references_report_version_id_ref_no_key" ON "report_evidence_references"("report_version_id", "ref_no");

-- CreateIndex
CREATE UNIQUE INDEX "report_evidence_references_report_version_id_kind_source_id_key" ON "report_evidence_references"("report_version_id", "kind", "source_id");

-- CreateIndex
CREATE UNIQUE INDEX "report_artifacts_idempotency_key_key" ON "report_artifacts"("idempotency_key");

-- CreateIndex
CREATE INDEX "report_artifacts_organization_id_created_at_idx" ON "report_artifacts"("organization_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "report_artifacts_organization_id_report_version_id_key" ON "report_artifacts"("organization_id", "report_version_id");

-- CreateIndex
CREATE UNIQUE INDEX "report_artifacts_organization_id_media_asset_id_key" ON "report_artifacts"("organization_id", "media_asset_id");

-- CreateIndex
CREATE INDEX "report_reviews_report_version_id_created_at_idx" ON "report_reviews"("report_version_id", "created_at");

-- CreateIndex
CREATE INDEX "report_publication_history_report_id_created_at_idx" ON "report_publication_history"("report_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "ai_jobs_one_active_per_report_version_key" ON "ai_jobs"("report_version_id") WHERE (status = ANY (ARRAY['QUEUED'::ai_job_status, 'RUNNING'::ai_job_status, 'PENDING'::ai_job_status, 'RETRYING'::ai_job_status, 'CANCEL_REQUESTED'::ai_job_status]));

-- AddForeignKey
ALTER TABLE "ai_jobs" ADD CONSTRAINT "ai_jobs_organization_id_report_version_id_fkey" FOREIGN KEY ("organization_id", "report_version_id") REFERENCES "report_versions"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reports" ADD CONSTRAINT "reports_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reports" ADD CONSTRAINT "reports_organization_id_patient_id_fkey" FOREIGN KEY ("organization_id", "patient_id") REFERENCES "patients"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reports" ADD CONSTRAINT "reports_organization_id_therapist_id_fkey" FOREIGN KEY ("organization_id", "therapist_id") REFERENCES "therapists"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reports" ADD CONSTRAINT "reports_published_version_id_id_fkey" FOREIGN KEY ("published_version_id", "id") REFERENCES "report_versions"("id", "report_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "report_versions" ADD CONSTRAINT "report_versions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_versions" ADD CONSTRAINT "report_versions_organization_id_report_id_fkey" FOREIGN KEY ("organization_id", "report_id") REFERENCES "reports"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_evidence_references" ADD CONSTRAINT "report_evidence_references_report_version_id_fkey" FOREIGN KEY ("report_version_id") REFERENCES "report_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_artifacts" ADD CONSTRAINT "report_artifacts_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_artifacts" ADD CONSTRAINT "report_artifacts_organization_id_report_version_id_fkey" FOREIGN KEY ("organization_id", "report_version_id") REFERENCES "report_versions"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_artifacts" ADD CONSTRAINT "report_artifacts_organization_id_media_asset_id_fkey" FOREIGN KEY ("organization_id", "media_asset_id") REFERENCES "media_assets"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_reviews" ADD CONSTRAINT "report_reviews_report_version_id_fkey" FOREIGN KEY ("report_version_id") REFERENCES "report_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_reviews" ADD CONSTRAINT "report_reviews_reviewer_membership_id_fkey" FOREIGN KEY ("reviewer_membership_id") REFERENCES "memberships"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_publication_history" ADD CONSTRAINT "report_publication_history_report_id_fkey" FOREIGN KEY ("report_id") REFERENCES "reports"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_publication_history" ADD CONSTRAINT "report_publication_history_report_version_id_report_id_fkey" FOREIGN KEY ("report_version_id", "report_id") REFERENCES "report_versions"("id", "report_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_publication_history" ADD CONSTRAINT "report_publication_history_actor_membership_id_fkey" FOREIGN KEY ("actor_membership_id") REFERENCES "memberships"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ═════════════════════════════════════════════════════════════════════════════
-- Prisma로 표현할 수 없는 제약
-- ═════════════════════════════════════════════════════════════════════════════

ALTER TABLE "ai_jobs" DROP CONSTRAINT "ai_jobs_single_target_chk";
ALTER TABLE "ai_jobs" DROP CONSTRAINT "ai_jobs_target_matches_type_chk";
ALTER TABLE "ai_jobs"
  ADD CONSTRAINT "ai_jobs_single_target_chk" CHECK (
    CASE WHEN job_type IN ('PIPELINE_CHECK', 'POSE_ESTIMATION')
      THEN num_nonnulls(assessment_id, motion_session_id, consultation_id, knowledge_document_id, report_id, knowledge_question_id, knowledge_index_id, agent_run_id, report_version_id) = 0
           AND patient_id IS NULL
      ELSE num_nonnulls(assessment_id, motion_session_id, consultation_id, knowledge_document_id, report_id, knowledge_question_id, knowledge_index_id, agent_run_id, report_version_id) = 1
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
      -- 이전 단계에서 잡아 둔 report_id(ai_reports)도 계속 허용한다
      WHEN 'REPORT_GENERATION'       THEN report_version_id IS NOT NULL OR report_id IS NOT NULL
      WHEN 'PIPELINE_CHECK'          THEN TRUE
      WHEN 'POSE_ESTIMATION'         THEN input_file_id IS NOT NULL
      WHEN 'EXERCISE_CLASSIFICATION' THEN motion_session_id IS NOT NULL
      WHEN 'AGENT_WORKFLOW_RUN'      THEN agent_run_id IS NOT NULL
      WHEN 'AGENT_WORKFLOW_RESUME'   THEN agent_run_id IS NOT NULL
      ELSE FALSE
    END
  );

ALTER TABLE "reports"
  ADD CONSTRAINT "reports_number_chk" CHECK (report_number ~ '^RM-[0-9]{4}-[0-9A-HJKMNP-TV-Z]{8}$'),
  ADD CONSTRAINT "reports_version_chk" CHECK (latest_version >= 1),
  ADD CONSTRAINT "reports_publication_chk" CHECK ((publication_status = 'PUBLISHED') = (published_version_id IS NOT NULL)),
  ADD CONSTRAINT "reports_deleted_chk" CHECK (deleted_at IS NULL OR publication_status <> 'PUBLISHED');
ALTER TABLE "report_versions"
  ADD CONSTRAINT "report_versions_version_chk" CHECK (version >= 1),
  ADD CONSTRAINT "report_versions_period_chk" CHECK (period_from IS NULL OR period_from <= period_to),
  ADD CONSTRAINT "report_versions_hash_chk" CHECK (snapshot_hash ~ '^[0-9a-f]{64}$' AND content_hash ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "report_versions_failed_chk" CHECK (status <> 'FAILED' OR error_code IS NOT NULL),
  ADD CONSTRAINT "report_versions_body_chk" CHECK (status IN ('DELETING', 'DELETED') OR (snapshot IS NOT NULL AND content IS NOT NULL)),
  ADD CONSTRAINT "report_versions_approved_chk" CHECK (status NOT IN ('APPROVED', 'QUEUED', 'GENERATING', 'VALIDATING', 'READY') OR approved_at IS NOT NULL);
ALTER TABLE "report_evidence_references"
  ADD CONSTRAINT "report_evidence_kind_chk" CHECK (kind IN ('ANALYSIS', 'SOAP', 'COPILOT_DRAFT') AND ref_no >= 1);
ALTER TABLE "report_artifacts"
  ADD CONSTRAINT "report_artifacts_file_chk" CHECK (size_bytes > 0 AND page_count > 0 AND sha256 ~ '^[0-9a-f]{64}$');

-- 상태 순서, 승인 뒤 내용 고정, 승인 기록과 파일이 있어야 다음 단계로 간다
CREATE FUNCTION remove_report_version_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  removing boolean := NEW.status IN ('DELETING', 'DELETED');
BEGIN
  IF NEW.organization_id <> OLD.organization_id OR NEW.report_id <> OLD.report_id OR NEW.version <> OLD.version THEN
    RAISE EXCEPTION 'REMOVE_REPORT_IMMUTABLE' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.snapshot_hash <> OLD.snapshot_hash OR NEW.request IS DISTINCT FROM OLD.request OR NEW.template_version <> OLD.template_version
     OR NEW.metric_version <> OLD.metric_version OR NEW.required_consents IS DISTINCT FROM OLD.required_consents
     OR (NEW.snapshot IS DISTINCT FROM OLD.snapshot AND NOT (removing AND NEW.snapshot IS NULL)) THEN
    RAISE EXCEPTION 'REMOVE_REPORT_IMMUTABLE' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.status <> 'DRAFT' AND (NEW.content_hash <> OLD.content_hash
     OR (NEW.content IS DISTINCT FROM OLD.content AND NOT (removing AND NEW.content IS NULL))
     OR (NEW.comment IS DISTINCT FROM OLD.comment AND NOT (removing AND NEW.comment IS NULL))) THEN
    RAISE EXCEPTION 'REMOVE_REPORT_IMMUTABLE' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT (
      (NEW.status = 'DELETING' AND OLD.status <> 'DELETED')
      OR (OLD.status::text, NEW.status::text) IN (
        ('DRAFT', 'WAITING_FOR_REVIEW'), ('WAITING_FOR_REVIEW', 'DRAFT'), ('WAITING_FOR_REVIEW', 'APPROVED'), ('WAITING_FOR_REVIEW', 'REVOKED'),
        ('APPROVED', 'QUEUED'), ('QUEUED', 'GENERATING'), ('QUEUED', 'FAILED'), ('GENERATING', 'VALIDATING'), ('GENERATING', 'FAILED'),
        ('VALIDATING', 'GENERATING'), ('VALIDATING', 'READY'), ('VALIDATING', 'FAILED'), ('FAILED', 'QUEUED'), ('DELETING', 'DELETED'))
    ) THEN
      RAISE EXCEPTION 'REMOVE_REPORT_TRANSITION %->%', OLD.status, NEW.status USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    IF NEW.status = 'APPROVED' AND NOT EXISTS (
      SELECT 1 FROM report_reviews r WHERE r.report_version_id = NEW.id AND r.decision = 'APPROVE' AND r.content_hash = NEW.content_hash AND r.snapshot_hash = NEW.snapshot_hash
    ) THEN
      RAISE EXCEPTION 'REMOVE_REPORT_NOT_REVIEWED' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    IF NEW.status = 'READY' AND NOT EXISTS (SELECT 1 FROM report_artifacts a WHERE a.report_version_id = NEW.id) THEN
      RAISE EXCEPTION 'REMOVE_REPORT_NO_ARTIFACT' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "report_versions_guard" BEFORE UPDATE ON "report_versions" FOR EACH ROW EXECUTE FUNCTION remove_report_version_guard();

-- 환자·번호·종류는 고정이고, 파일이 준비된 버전만 공개할 수 있다
CREATE FUNCTION remove_report_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.organization_id <> OLD.organization_id OR NEW.patient_id <> OLD.patient_id OR NEW.report_number <> OLD.report_number OR NEW.kind <> OLD.kind
     OR (OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NULL) THEN
    RAISE EXCEPTION 'REMOVE_REPORT_IMMUTABLE' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.published_version_id IS NOT NULL AND NEW.published_version_id IS DISTINCT FROM OLD.published_version_id
     AND NOT EXISTS (SELECT 1 FROM report_versions v WHERE v.id = NEW.published_version_id AND v.status = 'READY') THEN
    RAISE EXCEPTION 'REMOVE_REPORT_NOT_READY' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "reports_guard" BEFORE UPDATE ON "reports" FOR EACH ROW EXECUTE FUNCTION remove_report_guard();

CREATE FUNCTION remove_report_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'REMOVE_REPORT_APPEND_ONLY' USING ERRCODE = 'integrity_constraint_violation';
END $$;
CREATE TRIGGER "report_reviews_append_only" BEFORE UPDATE OR DELETE ON "report_reviews" FOR EACH ROW EXECUTE FUNCTION remove_report_append_only();
CREATE TRIGGER "report_publication_history_append_only" BEFORE UPDATE OR DELETE ON "report_publication_history" FOR EACH ROW EXECUTE FUNCTION remove_report_append_only();
CREATE TRIGGER "report_evidence_references_immutable" BEFORE UPDATE ON "report_evidence_references" FOR EACH ROW EXECUTE FUNCTION remove_report_append_only();
CREATE TRIGGER "report_artifacts_immutable" BEFORE UPDATE OR DELETE ON "report_artifacts" FOR EACH ROW EXECUTE FUNCTION remove_report_append_only();
