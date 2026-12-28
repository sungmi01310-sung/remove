-- CreateEnum
CREATE TYPE "user_role" AS ENUM ('PATIENT', 'THERAPIST', 'ADMIN');

-- CreateEnum
CREATE TYPE "user_status" AS ENUM ('ACTIVE', 'INACTIVE', 'SUSPENDED');

-- CreateEnum
CREATE TYPE "membership_status" AS ENUM ('ACTIVE', 'INVITED', 'INACTIVE');

-- CreateEnum
CREATE TYPE "assignment_status" AS ENUM ('ACTIVE', 'ENDED');

-- CreateEnum
CREATE TYPE "consent_type" AS ENUM ('CAMERA', 'AUDIO_RECORDING', 'OPTIONAL_MEDIA_STORAGE', 'AI_PROCESSING', 'EXTERNAL_LLM_PROCESSING');

-- CreateEnum
CREATE TYPE "consent_status" AS ENUM ('GRANTED', 'REVOKED');

-- CreateEnum
CREATE TYPE "assessment_type" AS ENUM ('POSTURE', 'GAIT', 'MOTION');

-- CreateEnum
CREATE TYPE "assessment_status" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "capture_direction" AS ENUM ('FRONT', 'SIDE', 'BACK');

-- CreateEnum
CREATE TYPE "rehab_plan_status" AS ENUM ('DRAFT', 'ACTIVE', 'COMPLETED', 'CANCELLED', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "motion_session_status" AS ENUM ('CREATED', 'IN_PROGRESS', 'COMPLETED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "exercise_category" AS ENUM ('UPPER_BODY', 'LOWER_BODY', 'BALANCE', 'MOBILITY', 'OTHER');

-- CreateEnum
CREATE TYPE "exercise_analysis_type" AS ENUM ('REPETITION_COUNT', 'HOLD_DURATION', 'GAIT_SEQUENCE');

-- CreateEnum
CREATE TYPE "therapy_note_status" AS ENUM ('DRAFT', 'PENDING_REVIEW', 'APPROVED', 'REJECTED', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "ai_job_type" AS ENUM ('POSTURE_ANALYSIS', 'MOTION_ANALYSIS', 'GAIT_ANALYSIS', 'TRANSCRIPTION', 'NOTE_GENERATION', 'KNOWLEDGE_INDEXING', 'REPORT_GENERATION');

-- CreateEnum
CREATE TYPE "ai_job_status" AS ENUM ('QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "model_type" AS ENUM ('POSE_ESTIMATION', 'MOTION_CLASSIFICATION', 'SPEECH_RECOGNITION', 'EMBEDDING', 'LLM', 'RERANKER');

-- CreateEnum
CREATE TYPE "model_status" AS ENUM ('EXPERIMENTAL', 'VALIDATED', 'RETIRED');

-- CreateEnum
CREATE TYPE "model_origin" AS ENUM ('THIRD_PARTY_PRETRAINED', 'EXTERNAL_API', 'SELF_TRAINED');

-- CreateEnum
CREATE TYPE "document_status" AS ENUM ('DRAFT', 'APPROVED', 'ARCHIVED', 'FAILED');

-- CreateEnum
CREATE TYPE "knowledge_audience" AS ENUM ('THERAPIST', 'PATIENT', 'ALL');

-- CreateEnum
CREATE TYPE "knowledge_source_type" AS ENUM ('UPLOAD', 'URL', 'INTERNAL');

-- CreateEnum
CREATE TYPE "index_status" AS ENUM ('PENDING', 'INDEXED', 'FAILED', 'DELETED');

-- CreateEnum
CREATE TYPE "report_status" AS ENUM ('DRAFT', 'PENDING_REVIEW', 'APPROVED', 'FAILED');

-- CreateEnum
CREATE TYPE "report_type" AS ENUM ('ASSESSMENT', 'MOTION_PROGRESS', 'GAIT', 'CONSULTATION', 'COMPREHENSIVE');

-- CreateEnum
CREATE TYPE "notification_type" AS ENUM ('EXERCISE_REMINDER', 'THERAPIST_FEEDBACK', 'REPORT_READY', 'NOTE_REVIEW', 'SYSTEM');

-- CreateEnum
CREATE TYPE "media_type" AS ENUM ('VIDEO', 'AUDIO', 'DOCUMENT', 'IMAGE', 'REPORT_PDF');

-- CreateEnum
CREATE TYPE "body_side" AS ENUM ('LEFT', 'RIGHT', 'BILATERAL', 'NONE');

-- CreateEnum
CREATE TYPE "metric_status" AS ENUM ('VALID', 'LOW_CONFIDENCE', 'UNAVAILABLE');

-- CreateEnum
CREATE TYPE "measurement_unit" AS ENUM ('deg', 'ratio', 'normalized_coordinate', 'count', 'ms', 'steps_per_min', 'score');

-- CreateEnum
CREATE TYPE "repetition_quality" AS ENUM ('VALID', 'PARTIAL', 'LOW_CONFIDENCE');

-- CreateEnum
CREATE TYPE "coordinate_system" AS ENUM ('IMAGE_NORMALIZED', 'WORLD_ESTIMATED', 'JOINT_ANGLE');

-- CreateEnum
CREATE TYPE "series_format" AS ENUM ('JSON_GZ', 'PARQUET', 'NPZ');

-- CreateEnum
CREATE TYPE "consultation_status" AS ENUM ('SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "processing_status" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "transcript_origin" AS ENUM ('STT', 'MANUAL_EDIT', 'SYNTHETIC');

-- CreateEnum
CREATE TYPE "schedule_status" AS ENUM ('SCHEDULED', 'COMPLETED', 'MISSED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "audit_action" AS ENUM ('READ', 'CREATE', 'UPDATE', 'DELETE', 'APPROVE', 'EXPORT', 'ACCESS_DENIED', 'LOGIN', 'LOGIN_FAILED', 'CONSENT_REVOKE', 'DELETION_REQUEST', 'ROLE_CHANGE');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "password_hash" VARCHAR(255),
    "display_name" VARCHAR(100) NOT NULL,
    "status" "user_status" NOT NULL DEFAULT 'ACTIVE',
    "is_platform_admin" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organizations" (
    "id" UUID NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "slug" VARCHAR(80) NOT NULL,
    "description" VARCHAR(1000),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "is_demo" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "organizations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "memberships" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role" "user_role" NOT NULL,
    "status" "membership_status" NOT NULL DEFAULT 'INVITED',
    "joined_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "memberships_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "patients" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "membership_role" "user_role" NOT NULL DEFAULT 'PATIENT',
    "patient_code" VARCHAR(40) NOT NULL,
    "display_name" VARCHAR(100) NOT NULL,
    "birth_year" SMALLINT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "patients_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "therapists" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "membership_role" "user_role" NOT NULL DEFAULT 'THERAPIST',
    "therapist_code" VARCHAR(40) NOT NULL,
    "display_name" VARCHAR(100) NOT NULL,
    "specialization" VARCHAR(100),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "therapists_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "care_assignments" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "therapist_id" UUID NOT NULL,
    "status" "assignment_status" NOT NULL DEFAULT 'ACTIVE',
    "assigned_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "care_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "consents" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "consent_type" "consent_type" NOT NULL,
    "status" "consent_status" NOT NULL DEFAULT 'GRANTED',
    "policy_version" VARCHAR(40) NOT NULL,
    "granted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "consents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_assets" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "owner_user_id" UUID NOT NULL,
    "patient_id" UUID,
    "media_type" "media_type" NOT NULL,
    "bucket" VARCHAR(63) NOT NULL,
    "storage_key" VARCHAR(1024) NOT NULL,
    "mime_type" VARCHAR(127) NOT NULL,
    "size_bytes" BIGINT NOT NULL,
    "checksum" VARCHAR(128),
    "duration_ms" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3),
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "media_assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assessments" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "therapist_id" UUID,
    "assessment_type" "assessment_type" NOT NULL,
    "capture_direction" "capture_direction",
    "status" "assessment_status" NOT NULL DEFAULT 'PENDING',
    "captured_at" TIMESTAMPTZ(3) NOT NULL,
    "completed_at" TIMESTAMPTZ(3),
    "model_version_id" UUID,
    "algorithm_version" VARCHAR(40),
    "processing_time_ms" INTEGER,
    "quality_score" DOUBLE PRECISION,
    "capture_metadata" JSONB,
    "error_code" VARCHAR(64),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "assessments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assessment_metrics" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "assessment_id" UUID NOT NULL,
    "metric_code" VARCHAR(64) NOT NULL,
    "body_side" "body_side" NOT NULL DEFAULT 'NONE',
    "value" DOUBLE PRECISION,
    "unit" "measurement_unit" NOT NULL,
    "status" "metric_status" NOT NULL,
    "confidence" DOUBLE PRECISION,
    "sample_count" INTEGER,
    "measurement_method" VARCHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assessment_metrics_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exercise_templates" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "created_by_user_id" UUID NOT NULL,
    "exercise_code" VARCHAR(64) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "name" VARCHAR(120) NOT NULL,
    "description" VARCHAR(2000),
    "category" "exercise_category" NOT NULL,
    "reference_media_id" UUID,
    "analysis_type" "exercise_analysis_type" NOT NULL,
    "required_landmarks" SMALLINT[],
    "analysis_config" JSONB NOT NULL,
    "is_demo" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "exercise_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rehab_plans" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "therapist_id" UUID NOT NULL,
    "parent_plan_id" UUID,
    "title" VARCHAR(200) NOT NULL,
    "description" VARCHAR(2000),
    "status" "rehab_plan_status" NOT NULL DEFAULT 'DRAFT',
    "start_date" DATE,
    "end_date" DATE,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "rehab_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rehab_plan_items" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "rehab_plan_id" UUID NOT NULL,
    "exercise_template_id" UUID NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "target_repetitions" INTEGER,
    "target_sets" INTEGER,
    "target_duration_seconds" INTEGER,
    "therapist_instruction" VARCHAR(1000),
    "analysis_config_snapshot" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "rehab_plan_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rehab_schedules" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "therapist_id" UUID,
    "rehab_plan_item_id" UUID NOT NULL,
    "scheduled_at" TIMESTAMPTZ(3) NOT NULL,
    "completed_at" TIMESTAMPTZ(3),
    "status" "schedule_status" NOT NULL DEFAULT 'SCHEDULED',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "rehab_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "motion_sessions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "rehab_plan_item_id" UUID,
    "exercise_template_id" UUID NOT NULL,
    "model_version_id" UUID,
    "algorithm_version" VARCHAR(40),
    "status" "motion_session_status" NOT NULL DEFAULT 'CREATED',
    "started_at" TIMESTAMPTZ(3),
    "ended_at" TIMESTAMPTZ(3),
    "duration_ms" INTEGER,
    "detected_repetitions" INTEGER,
    "target_repetitions_snapshot" INTEGER,
    "rehab_plan_version_snapshot" INTEGER,
    "valid_frame_count" INTEGER,
    "total_frame_count" INTEGER,
    "analysis_config_snapshot" JSONB NOT NULL,
    "idempotency_key" VARCHAR(100) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "motion_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "motion_metrics" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "motion_session_id" UUID NOT NULL,
    "metric_code" VARCHAR(64) NOT NULL,
    "value" DOUBLE PRECISION,
    "unit" "measurement_unit" NOT NULL,
    "status" "metric_status" NOT NULL,
    "confidence" DOUBLE PRECISION,
    "metadata" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "motion_metrics_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "motion_repetitions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "motion_session_id" UUID NOT NULL,
    "repetition_index" INTEGER NOT NULL,
    "start_offset_ms" INTEGER NOT NULL,
    "end_offset_ms" INTEGER NOT NULL,
    "observed_min_angle" DOUBLE PRECISION,
    "observed_max_angle" DOUBLE PRECISION,
    "similarity_score" DOUBLE PRECISION,
    "confidence" DOUBLE PRECISION,
    "quality_status" "repetition_quality" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "motion_repetitions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "motion_series_artifacts" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "motion_session_id" UUID NOT NULL,
    "storage_key" VARCHAR(1024) NOT NULL,
    "format" "series_format" NOT NULL,
    "schema_version" VARCHAR(20) NOT NULL,
    "coordinate_system" "coordinate_system" NOT NULL,
    "sample_rate" DOUBLE PRECISION NOT NULL,
    "frame_count" INTEGER NOT NULL,
    "checksum" VARCHAR(128),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "motion_series_artifacts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gait_results" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "assessment_id" UUID NOT NULL,
    "assessment_type" "assessment_type" NOT NULL DEFAULT 'GAIT',
    "assessed_step_count" INTEGER,
    "cadence_estimate" DOUBLE PRECISION,
    "average_cycle_duration_ms" INTEGER,
    "left_cycle_duration_ms" INTEGER,
    "right_cycle_duration_ms" INTEGER,
    "temporal_asymmetry" DOUBLE PRECISION,
    "observed_knee_angle_range" DOUBLE PRECISION,
    "quality_score" DOUBLE PRECISION,
    "model_version_id" UUID,
    "algorithm_version" VARCHAR(40),
    "metadata" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "gait_results_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "consultations" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "therapist_id" UUID NOT NULL,
    "media_asset_id" UUID,
    "consent_id" UUID,
    "consent_type" "consent_type" NOT NULL DEFAULT 'AUDIO_RECORDING',
    "started_at" TIMESTAMPTZ(3),
    "ended_at" TIMESTAMPTZ(3),
    "duration_ms" INTEGER,
    "status" "consultation_status" NOT NULL DEFAULT 'SCHEDULED',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "consultations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transcripts" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "consultation_id" UUID NOT NULL,
    "parent_transcript_id" UUID,
    "origin" "transcript_origin" NOT NULL,
    "model_version_id" UUID,
    "language" VARCHAR(10) NOT NULL DEFAULT 'ko',
    "transcript_text" TEXT NOT NULL,
    "status" "processing_status" NOT NULL DEFAULT 'PENDING',
    "processing_time_ms" INTEGER,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "transcripts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transcript_segments" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "transcript_id" UUID NOT NULL,
    "segment_index" INTEGER NOT NULL,
    "start_offset_ms" INTEGER NOT NULL,
    "end_offset_ms" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "speaker_label" VARCHAR(40),
    "confidence" DOUBLE PRECISION,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "transcript_segments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "therapy_notes" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "consultation_id" UUID,
    "patient_id" UUID NOT NULL,
    "therapist_id" UUID NOT NULL,
    "transcript_id" UUID,
    "model_version_id" UUID,
    "parent_note_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "subjective" JSONB,
    "objective" JSONB,
    "assessment" JSONB,
    "plan" JSONB,
    "status" "therapy_note_status" NOT NULL DEFAULT 'DRAFT',
    "evidence_references" JSONB,
    "validation_warnings" JSONB,
    "prompt_version" VARCHAR(40),
    "approved_by_user_id" UUID,
    "approved_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "therapy_notes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "knowledge_documents" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "uploaded_by_user_id" UUID NOT NULL,
    "approved_by_user_id" UUID,
    "title" VARCHAR(300) NOT NULL,
    "source_type" "knowledge_source_type" NOT NULL,
    "source_uri" VARCHAR(2048),
    "media_asset_id" UUID,
    "audience" "knowledge_audience" NOT NULL DEFAULT 'THERAPIST',
    "document_version" INTEGER NOT NULL DEFAULT 1,
    "checksum" VARCHAR(128),
    "status" "document_status" NOT NULL DEFAULT 'DRAFT',
    "indexed_at" TIMESTAMPTZ(3),
    "approved_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "knowledge_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "knowledge_chunks" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "chunk_index" INTEGER NOT NULL,
    "page_number" INTEGER,
    "content_hash" VARCHAR(128) NOT NULL,
    "vector_point_id" UUID NOT NULL,
    "embedding_model_version_id" UUID NOT NULL,
    "index_status" "index_status" NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "knowledge_chunks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "model_versions" (
    "id" UUID NOT NULL,
    "model_name" VARCHAR(120) NOT NULL,
    "model_type" "model_type" NOT NULL,
    "version" VARCHAR(60) NOT NULL,
    "origin" "model_origin" NOT NULL,
    "provider" VARCHAR(120) NOT NULL,
    "artifact_key" VARCHAR(1024),
    "checksum" VARCHAR(128),
    "config" JSONB,
    "status" "model_status" NOT NULL DEFAULT 'EXPERIMENTAL',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "retired_at" TIMESTAMPTZ(3),

    CONSTRAINT "model_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "model_evaluations" (
    "id" UUID NOT NULL,
    "model_version_id" UUID NOT NULL,
    "dataset_version" VARCHAR(60) NOT NULL,
    "evaluation_type" VARCHAR(60) NOT NULL,
    "metrics" JSONB NOT NULL,
    "sample_count" INTEGER NOT NULL,
    "split_strategy" VARCHAR(60) NOT NULL,
    "evaluation_config" JSONB,
    "runtime_environment" JSONB,
    "artifact_key" VARCHAR(1024),
    "evaluated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "model_evaluations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_jobs" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "requested_by_user_id" UUID NOT NULL,
    "patient_id" UUID,
    "job_type" "ai_job_type" NOT NULL,
    "status" "ai_job_status" NOT NULL DEFAULT 'QUEUED',
    "assessment_id" UUID,
    "motion_session_id" UUID,
    "consultation_id" UUID,
    "knowledge_document_id" UUID,
    "report_id" UUID,
    "idempotency_key" VARCHAR(100) NOT NULL,
    "external_job_id" VARCHAR(100),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "progress" INTEGER NOT NULL DEFAULT 0,
    "started_at" TIMESTAMPTZ(3),
    "finished_at" TIMESTAMPTZ(3),
    "error_code" VARCHAR(64),
    "error_message" VARCHAR(500),
    "request_id" VARCHAR(128),
    "config_version" VARCHAR(40),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ai_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_executions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "ai_job_id" UUID NOT NULL,
    "model_version_id" UUID,
    "operation" VARCHAR(80) NOT NULL,
    "attempt_number" INTEGER NOT NULL,
    "status" "ai_job_status" NOT NULL,
    "latency_ms" INTEGER,
    "input_tokens" INTEGER,
    "output_tokens" INTEGER,
    "estimated_cost" DECIMAL(12,6),
    "currency" CHAR(3),
    "trace_id" VARCHAR(128),
    "prompt_version" VARCHAR(40),
    "error_code" VARCHAR(64),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_executions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_reports" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "therapist_id" UUID,
    "report_type" "report_type" NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "summary" VARCHAR(4000),
    "report_data" JSONB NOT NULL,
    "status" "report_status" NOT NULL DEFAULT 'DRAFT',
    "media_asset_id" UUID,
    "model_version_id" UUID,
    "prompt_version" VARCHAR(40),
    "approved_by_user_id" UUID,
    "approved_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ai_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "organization_id" UUID,
    "user_id" UUID NOT NULL,
    "notification_type" "notification_type" NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "message" VARCHAR(500) NOT NULL,
    "link_path" VARCHAR(300),
    "read_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL,
    "organization_id" UUID,
    "actor_user_id" UUID,
    "action" "audit_action" NOT NULL,
    "resource_type" VARCHAR(60) NOT NULL,
    "resource_id" VARCHAR(64),
    "request_id" VARCHAR(128),
    "metadata" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE INDEX "users_status_idx" ON "users"("status");

-- CreateIndex
CREATE UNIQUE INDEX "organizations_slug_key" ON "organizations"("slug");

-- CreateIndex
CREATE INDEX "memberships_user_id_idx" ON "memberships"("user_id");

-- CreateIndex
CREATE INDEX "memberships_organization_id_role_status_idx" ON "memberships"("organization_id", "role", "status");

-- CreateIndex
CREATE UNIQUE INDEX "memberships_organization_id_user_id_key" ON "memberships"("organization_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "memberships_id_org_role_key" ON "memberships"("id", "organization_id", "role");

-- CreateIndex
CREATE UNIQUE INDEX "patients_membership_id_key" ON "patients"("membership_id");

-- CreateIndex
CREATE UNIQUE INDEX "patients_organization_id_id_key" ON "patients"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "patients_organization_id_patient_code_key" ON "patients"("organization_id", "patient_code");

-- CreateIndex
CREATE UNIQUE INDEX "patients_membership_org_role_key" ON "patients"("membership_id", "organization_id", "membership_role");

-- CreateIndex
CREATE UNIQUE INDEX "therapists_membership_id_key" ON "therapists"("membership_id");

-- CreateIndex
CREATE UNIQUE INDEX "therapists_organization_id_id_key" ON "therapists"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "therapists_organization_id_therapist_code_key" ON "therapists"("organization_id", "therapist_code");

-- CreateIndex
CREATE UNIQUE INDEX "therapists_membership_org_role_key" ON "therapists"("membership_id", "organization_id", "membership_role");

-- CreateIndex
CREATE INDEX "care_assignments_organization_id_therapist_id_status_idx" ON "care_assignments"("organization_id", "therapist_id", "status");

-- CreateIndex
CREATE INDEX "care_assignments_organization_id_patient_id_status_idx" ON "care_assignments"("organization_id", "patient_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "care_assignments_active_pair_key" ON "care_assignments"("patient_id", "therapist_id") WHERE (status = 'ACTIVE');

-- CreateIndex
CREATE INDEX "consents_organization_id_patient_id_consent_type_granted_at_idx" ON "consents"("organization_id", "patient_id", "consent_type", "granted_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "consents_organization_id_id_key" ON "consents"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "consents_id_org_patient_type_key" ON "consents"("id", "organization_id", "patient_id", "consent_type");

-- CreateIndex
CREATE UNIQUE INDEX "consents_one_granted_per_type_key" ON "consents"("patient_id", "consent_type") WHERE (status = 'GRANTED');

-- CreateIndex
CREATE INDEX "media_assets_organization_id_patient_id_idx" ON "media_assets"("organization_id", "patient_id");

-- CreateIndex
CREATE INDEX "media_assets_expires_at_idx" ON "media_assets"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "media_assets_organization_id_id_key" ON "media_assets"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "media_assets_bucket_storage_key_key" ON "media_assets"("bucket", "storage_key");

-- CreateIndex
CREATE INDEX "assessments_organization_id_patient_id_captured_at_idx" ON "assessments"("organization_id", "patient_id", "captured_at" DESC);

-- CreateIndex
CREATE INDEX "assessments_organization_id_assessment_type_status_idx" ON "assessments"("organization_id", "assessment_type", "status");

-- CreateIndex
CREATE UNIQUE INDEX "assessments_organization_id_id_key" ON "assessments"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "assessments_id_org_type_key" ON "assessments"("id", "organization_id", "assessment_type");

-- CreateIndex
CREATE INDEX "assessment_metrics_organization_id_metric_code_idx" ON "assessment_metrics"("organization_id", "metric_code");

-- CreateIndex
CREATE UNIQUE INDEX "assessment_metrics_assessment_id_metric_code_body_side_key" ON "assessment_metrics"("assessment_id", "metric_code", "body_side");

-- CreateIndex
CREATE UNIQUE INDEX "exercise_templates_organization_id_id_key" ON "exercise_templates"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "exercise_templates_organization_id_exercise_code_version_key" ON "exercise_templates"("organization_id", "exercise_code", "version");

-- CreateIndex
CREATE INDEX "rehab_plans_organization_id_patient_id_status_idx" ON "rehab_plans"("organization_id", "patient_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "rehab_plans_organization_id_id_key" ON "rehab_plans"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "rehab_plans_one_active_per_patient_key" ON "rehab_plans"("organization_id", "patient_id") WHERE (status = 'ACTIVE');

-- CreateIndex
CREATE UNIQUE INDEX "rehab_plan_items_organization_id_id_key" ON "rehab_plan_items"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "rehab_plan_items_rehab_plan_id_sort_order_key" ON "rehab_plan_items"("rehab_plan_id", "sort_order");

-- CreateIndex
CREATE INDEX "rehab_schedules_organization_id_patient_id_scheduled_at_idx" ON "rehab_schedules"("organization_id", "patient_id", "scheduled_at");

-- CreateIndex
CREATE INDEX "motion_sessions_organization_id_patient_id_started_at_idx" ON "motion_sessions"("organization_id", "patient_id", "started_at" DESC);

-- CreateIndex
CREATE INDEX "motion_sessions_organization_id_status_idx" ON "motion_sessions"("organization_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "motion_sessions_organization_id_id_key" ON "motion_sessions"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "motion_sessions_organization_id_idempotency_key_key" ON "motion_sessions"("organization_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "motion_metrics_motion_session_id_metric_code_key" ON "motion_metrics"("motion_session_id", "metric_code");

-- CreateIndex
CREATE UNIQUE INDEX "motion_repetitions_motion_session_id_repetition_index_key" ON "motion_repetitions"("motion_session_id", "repetition_index");

-- CreateIndex
CREATE INDEX "motion_series_artifacts_organization_id_motion_session_id_idx" ON "motion_series_artifacts"("organization_id", "motion_session_id");

-- CreateIndex
CREATE UNIQUE INDEX "motion_series_artifacts_storage_key_key" ON "motion_series_artifacts"("storage_key");

-- CreateIndex
CREATE UNIQUE INDEX "gait_results_assessment_id_key" ON "gait_results"("assessment_id");

-- CreateIndex
CREATE UNIQUE INDEX "gait_results_assessment_org_type_key" ON "gait_results"("assessment_id", "organization_id", "assessment_type");

-- CreateIndex
CREATE INDEX "consultations_organization_id_patient_id_created_at_idx" ON "consultations"("organization_id", "patient_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "consultations_organization_id_therapist_id_status_idx" ON "consultations"("organization_id", "therapist_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "consultations_organization_id_id_key" ON "consultations"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "transcripts_organization_id_id_key" ON "transcripts"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "transcripts_consultation_id_version_key" ON "transcripts"("consultation_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "transcript_segments_transcript_id_segment_index_key" ON "transcript_segments"("transcript_id", "segment_index");

-- CreateIndex
CREATE INDEX "therapy_notes_organization_id_therapist_id_status_idx" ON "therapy_notes"("organization_id", "therapist_id", "status");

-- CreateIndex
CREATE INDEX "therapy_notes_organization_id_patient_id_created_at_idx" ON "therapy_notes"("organization_id", "patient_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "therapy_notes_organization_id_id_key" ON "therapy_notes"("organization_id", "id");

-- CreateIndex
CREATE INDEX "knowledge_documents_organization_id_status_idx" ON "knowledge_documents"("organization_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_documents_organization_id_id_key" ON "knowledge_documents"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_chunks_vector_point_id_key" ON "knowledge_chunks"("vector_point_id");

-- CreateIndex
CREATE INDEX "knowledge_chunks_organization_id_index_status_idx" ON "knowledge_chunks"("organization_id", "index_status");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_chunks_document_id_chunk_index_key" ON "knowledge_chunks"("document_id", "chunk_index");

-- CreateIndex
CREATE INDEX "model_versions_model_type_status_idx" ON "model_versions"("model_type", "status");

-- CreateIndex
CREATE UNIQUE INDEX "model_versions_model_name_version_key" ON "model_versions"("model_name", "version");

-- CreateIndex
CREATE INDEX "model_evaluations_model_version_id_evaluated_at_idx" ON "model_evaluations"("model_version_id", "evaluated_at" DESC);

-- CreateIndex
CREATE INDEX "ai_jobs_organization_id_status_created_at_idx" ON "ai_jobs"("organization_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "ai_jobs_organization_id_job_type_status_idx" ON "ai_jobs"("organization_id", "job_type", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ai_jobs_organization_id_id_key" ON "ai_jobs"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ai_jobs_organization_id_idempotency_key_key" ON "ai_jobs"("organization_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "ai_jobs_one_active_per_assessment_key" ON "ai_jobs"("job_type", "assessment_id") WHERE (status = ANY (ARRAY['QUEUED'::ai_job_status, 'RUNNING'::ai_job_status]));

-- CreateIndex
CREATE UNIQUE INDEX "ai_jobs_one_active_per_motion_session_key" ON "ai_jobs"("job_type", "motion_session_id") WHERE (status = ANY (ARRAY['QUEUED'::ai_job_status, 'RUNNING'::ai_job_status]));

-- CreateIndex
CREATE UNIQUE INDEX "ai_jobs_one_active_per_consultation_key" ON "ai_jobs"("job_type", "consultation_id") WHERE (status = ANY (ARRAY['QUEUED'::ai_job_status, 'RUNNING'::ai_job_status]));

-- CreateIndex
CREATE UNIQUE INDEX "ai_jobs_one_active_per_knowledge_document_key" ON "ai_jobs"("job_type", "knowledge_document_id") WHERE (status = ANY (ARRAY['QUEUED'::ai_job_status, 'RUNNING'::ai_job_status]));

-- CreateIndex
CREATE UNIQUE INDEX "ai_jobs_one_active_per_report_key" ON "ai_jobs"("job_type", "report_id") WHERE (status = ANY (ARRAY['QUEUED'::ai_job_status, 'RUNNING'::ai_job_status]));

-- CreateIndex
CREATE INDEX "ai_executions_organization_id_created_at_idx" ON "ai_executions"("organization_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "ai_executions_ai_job_id_operation_attempt_number_key" ON "ai_executions"("ai_job_id", "operation", "attempt_number");

-- CreateIndex
CREATE INDEX "ai_reports_organization_id_patient_id_created_at_idx" ON "ai_reports"("organization_id", "patient_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "ai_reports_organization_id_status_idx" ON "ai_reports"("organization_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ai_reports_organization_id_id_key" ON "ai_reports"("organization_id", "id");

-- CreateIndex
CREATE INDEX "notifications_user_id_read_at_created_at_idx" ON "notifications"("user_id", "read_at", "created_at" DESC);

-- CreateIndex
CREATE INDEX "audit_logs_organization_id_created_at_idx" ON "audit_logs"("organization_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "audit_logs_actor_user_id_created_at_idx" ON "audit_logs"("actor_user_id", "created_at" DESC);

-- AddForeignKey
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patients" ADD CONSTRAINT "patients_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patients" ADD CONSTRAINT "patients_membership_id_organization_id_membership_role_fkey" FOREIGN KEY ("membership_id", "organization_id", "membership_role") REFERENCES "memberships"("id", "organization_id", "role") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "therapists" ADD CONSTRAINT "therapists_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "therapists" ADD CONSTRAINT "therapists_membership_id_organization_id_membership_role_fkey" FOREIGN KEY ("membership_id", "organization_id", "membership_role") REFERENCES "memberships"("id", "organization_id", "role") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "care_assignments" ADD CONSTRAINT "care_assignments_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "care_assignments" ADD CONSTRAINT "care_assignments_organization_id_patient_id_fkey" FOREIGN KEY ("organization_id", "patient_id") REFERENCES "patients"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "care_assignments" ADD CONSTRAINT "care_assignments_organization_id_therapist_id_fkey" FOREIGN KEY ("organization_id", "therapist_id") REFERENCES "therapists"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consents" ADD CONSTRAINT "consents_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consents" ADD CONSTRAINT "consents_organization_id_patient_id_fkey" FOREIGN KEY ("organization_id", "patient_id") REFERENCES "patients"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_organization_id_patient_id_fkey" FOREIGN KEY ("organization_id", "patient_id") REFERENCES "patients"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessments" ADD CONSTRAINT "assessments_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessments" ADD CONSTRAINT "assessments_organization_id_patient_id_fkey" FOREIGN KEY ("organization_id", "patient_id") REFERENCES "patients"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessments" ADD CONSTRAINT "assessments_organization_id_therapist_id_fkey" FOREIGN KEY ("organization_id", "therapist_id") REFERENCES "therapists"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessments" ADD CONSTRAINT "assessments_model_version_id_fkey" FOREIGN KEY ("model_version_id") REFERENCES "model_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_metrics" ADD CONSTRAINT "assessment_metrics_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_metrics" ADD CONSTRAINT "assessment_metrics_organization_id_assessment_id_fkey" FOREIGN KEY ("organization_id", "assessment_id") REFERENCES "assessments"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exercise_templates" ADD CONSTRAINT "exercise_templates_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exercise_templates" ADD CONSTRAINT "exercise_templates_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exercise_templates" ADD CONSTRAINT "exercise_templates_organization_id_reference_media_id_fkey" FOREIGN KEY ("organization_id", "reference_media_id") REFERENCES "media_assets"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rehab_plans" ADD CONSTRAINT "rehab_plans_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rehab_plans" ADD CONSTRAINT "rehab_plans_organization_id_patient_id_fkey" FOREIGN KEY ("organization_id", "patient_id") REFERENCES "patients"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rehab_plans" ADD CONSTRAINT "rehab_plans_organization_id_therapist_id_fkey" FOREIGN KEY ("organization_id", "therapist_id") REFERENCES "therapists"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rehab_plans" ADD CONSTRAINT "rehab_plans_organization_id_parent_plan_id_fkey" FOREIGN KEY ("organization_id", "parent_plan_id") REFERENCES "rehab_plans"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rehab_plan_items" ADD CONSTRAINT "rehab_plan_items_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rehab_plan_items" ADD CONSTRAINT "rehab_plan_items_organization_id_rehab_plan_id_fkey" FOREIGN KEY ("organization_id", "rehab_plan_id") REFERENCES "rehab_plans"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rehab_plan_items" ADD CONSTRAINT "rehab_plan_items_organization_id_exercise_template_id_fkey" FOREIGN KEY ("organization_id", "exercise_template_id") REFERENCES "exercise_templates"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rehab_schedules" ADD CONSTRAINT "rehab_schedules_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rehab_schedules" ADD CONSTRAINT "rehab_schedules_organization_id_patient_id_fkey" FOREIGN KEY ("organization_id", "patient_id") REFERENCES "patients"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rehab_schedules" ADD CONSTRAINT "rehab_schedules_organization_id_therapist_id_fkey" FOREIGN KEY ("organization_id", "therapist_id") REFERENCES "therapists"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rehab_schedules" ADD CONSTRAINT "rehab_schedules_organization_id_rehab_plan_item_id_fkey" FOREIGN KEY ("organization_id", "rehab_plan_item_id") REFERENCES "rehab_plan_items"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "motion_sessions" ADD CONSTRAINT "motion_sessions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "motion_sessions" ADD CONSTRAINT "motion_sessions_organization_id_patient_id_fkey" FOREIGN KEY ("organization_id", "patient_id") REFERENCES "patients"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "motion_sessions" ADD CONSTRAINT "motion_sessions_organization_id_rehab_plan_item_id_fkey" FOREIGN KEY ("organization_id", "rehab_plan_item_id") REFERENCES "rehab_plan_items"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "motion_sessions" ADD CONSTRAINT "motion_sessions_organization_id_exercise_template_id_fkey" FOREIGN KEY ("organization_id", "exercise_template_id") REFERENCES "exercise_templates"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "motion_sessions" ADD CONSTRAINT "motion_sessions_model_version_id_fkey" FOREIGN KEY ("model_version_id") REFERENCES "model_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "motion_metrics" ADD CONSTRAINT "motion_metrics_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "motion_metrics" ADD CONSTRAINT "motion_metrics_organization_id_motion_session_id_fkey" FOREIGN KEY ("organization_id", "motion_session_id") REFERENCES "motion_sessions"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "motion_repetitions" ADD CONSTRAINT "motion_repetitions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "motion_repetitions" ADD CONSTRAINT "motion_repetitions_organization_id_motion_session_id_fkey" FOREIGN KEY ("organization_id", "motion_session_id") REFERENCES "motion_sessions"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "motion_series_artifacts" ADD CONSTRAINT "motion_series_artifacts_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "motion_series_artifacts" ADD CONSTRAINT "motion_series_artifacts_organization_id_motion_session_id_fkey" FOREIGN KEY ("organization_id", "motion_session_id") REFERENCES "motion_sessions"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gait_results" ADD CONSTRAINT "gait_results_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gait_results" ADD CONSTRAINT "gait_results_assessment_id_organization_id_assessment_type_fkey" FOREIGN KEY ("assessment_id", "organization_id", "assessment_type") REFERENCES "assessments"("id", "organization_id", "assessment_type") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "gait_results" ADD CONSTRAINT "gait_results_model_version_id_fkey" FOREIGN KEY ("model_version_id") REFERENCES "model_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consultations" ADD CONSTRAINT "consultations_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consultations" ADD CONSTRAINT "consultations_organization_id_patient_id_fkey" FOREIGN KEY ("organization_id", "patient_id") REFERENCES "patients"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consultations" ADD CONSTRAINT "consultations_organization_id_therapist_id_fkey" FOREIGN KEY ("organization_id", "therapist_id") REFERENCES "therapists"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consultations" ADD CONSTRAINT "consultations_organization_id_media_asset_id_fkey" FOREIGN KEY ("organization_id", "media_asset_id") REFERENCES "media_assets"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consultations" ADD CONSTRAINT "consultations_consent_id_organization_id_patient_id_consen_fkey" FOREIGN KEY ("consent_id", "organization_id", "patient_id", "consent_type") REFERENCES "consents"("id", "organization_id", "patient_id", "consent_type") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "transcripts" ADD CONSTRAINT "transcripts_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transcripts" ADD CONSTRAINT "transcripts_organization_id_consultation_id_fkey" FOREIGN KEY ("organization_id", "consultation_id") REFERENCES "consultations"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transcripts" ADD CONSTRAINT "transcripts_organization_id_parent_transcript_id_fkey" FOREIGN KEY ("organization_id", "parent_transcript_id") REFERENCES "transcripts"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transcripts" ADD CONSTRAINT "transcripts_model_version_id_fkey" FOREIGN KEY ("model_version_id") REFERENCES "model_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transcript_segments" ADD CONSTRAINT "transcript_segments_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transcript_segments" ADD CONSTRAINT "transcript_segments_organization_id_transcript_id_fkey" FOREIGN KEY ("organization_id", "transcript_id") REFERENCES "transcripts"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "therapy_notes" ADD CONSTRAINT "therapy_notes_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "therapy_notes" ADD CONSTRAINT "therapy_notes_organization_id_consultation_id_fkey" FOREIGN KEY ("organization_id", "consultation_id") REFERENCES "consultations"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "therapy_notes" ADD CONSTRAINT "therapy_notes_organization_id_patient_id_fkey" FOREIGN KEY ("organization_id", "patient_id") REFERENCES "patients"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "therapy_notes" ADD CONSTRAINT "therapy_notes_organization_id_therapist_id_fkey" FOREIGN KEY ("organization_id", "therapist_id") REFERENCES "therapists"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "therapy_notes" ADD CONSTRAINT "therapy_notes_organization_id_transcript_id_fkey" FOREIGN KEY ("organization_id", "transcript_id") REFERENCES "transcripts"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "therapy_notes" ADD CONSTRAINT "therapy_notes_model_version_id_fkey" FOREIGN KEY ("model_version_id") REFERENCES "model_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "therapy_notes" ADD CONSTRAINT "therapy_notes_organization_id_parent_note_id_fkey" FOREIGN KEY ("organization_id", "parent_note_id") REFERENCES "therapy_notes"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "therapy_notes" ADD CONSTRAINT "therapy_notes_approved_by_user_id_fkey" FOREIGN KEY ("approved_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_documents" ADD CONSTRAINT "knowledge_documents_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_documents" ADD CONSTRAINT "knowledge_documents_uploaded_by_user_id_fkey" FOREIGN KEY ("uploaded_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_documents" ADD CONSTRAINT "knowledge_documents_approved_by_user_id_fkey" FOREIGN KEY ("approved_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_documents" ADD CONSTRAINT "knowledge_documents_organization_id_media_asset_id_fkey" FOREIGN KEY ("organization_id", "media_asset_id") REFERENCES "media_assets"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_chunks" ADD CONSTRAINT "knowledge_chunks_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_chunks" ADD CONSTRAINT "knowledge_chunks_organization_id_document_id_fkey" FOREIGN KEY ("organization_id", "document_id") REFERENCES "knowledge_documents"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_chunks" ADD CONSTRAINT "knowledge_chunks_embedding_model_version_id_fkey" FOREIGN KEY ("embedding_model_version_id") REFERENCES "model_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "model_evaluations" ADD CONSTRAINT "model_evaluations_model_version_id_fkey" FOREIGN KEY ("model_version_id") REFERENCES "model_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_jobs" ADD CONSTRAINT "ai_jobs_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_jobs" ADD CONSTRAINT "ai_jobs_requested_by_user_id_fkey" FOREIGN KEY ("requested_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_jobs" ADD CONSTRAINT "ai_jobs_organization_id_patient_id_fkey" FOREIGN KEY ("organization_id", "patient_id") REFERENCES "patients"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_jobs" ADD CONSTRAINT "ai_jobs_organization_id_assessment_id_fkey" FOREIGN KEY ("organization_id", "assessment_id") REFERENCES "assessments"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_jobs" ADD CONSTRAINT "ai_jobs_organization_id_motion_session_id_fkey" FOREIGN KEY ("organization_id", "motion_session_id") REFERENCES "motion_sessions"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_jobs" ADD CONSTRAINT "ai_jobs_organization_id_consultation_id_fkey" FOREIGN KEY ("organization_id", "consultation_id") REFERENCES "consultations"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_jobs" ADD CONSTRAINT "ai_jobs_organization_id_knowledge_document_id_fkey" FOREIGN KEY ("organization_id", "knowledge_document_id") REFERENCES "knowledge_documents"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_jobs" ADD CONSTRAINT "ai_jobs_organization_id_report_id_fkey" FOREIGN KEY ("organization_id", "report_id") REFERENCES "ai_reports"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_executions" ADD CONSTRAINT "ai_executions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_executions" ADD CONSTRAINT "ai_executions_organization_id_ai_job_id_fkey" FOREIGN KEY ("organization_id", "ai_job_id") REFERENCES "ai_jobs"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_executions" ADD CONSTRAINT "ai_executions_model_version_id_fkey" FOREIGN KEY ("model_version_id") REFERENCES "model_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_reports" ADD CONSTRAINT "ai_reports_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_reports" ADD CONSTRAINT "ai_reports_organization_id_patient_id_fkey" FOREIGN KEY ("organization_id", "patient_id") REFERENCES "patients"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_reports" ADD CONSTRAINT "ai_reports_organization_id_therapist_id_fkey" FOREIGN KEY ("organization_id", "therapist_id") REFERENCES "therapists"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_reports" ADD CONSTRAINT "ai_reports_organization_id_media_asset_id_fkey" FOREIGN KEY ("organization_id", "media_asset_id") REFERENCES "media_assets"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_reports" ADD CONSTRAINT "ai_reports_model_version_id_fkey" FOREIGN KEY ("model_version_id") REFERENCES "model_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_reports" ADD CONSTRAINT "ai_reports_approved_by_user_id_fkey" FOREIGN KEY ("approved_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ═════════════════════════════════════════════════════════════════════════════
-- RE:MOVE 수동 추가 제약 (Prisma 스키마로 표현할 수 없는 CHECK 제약·트리거)
-- 검토 기준: docs/05-database-design.md §제약조건, docs/16-data-governance.md
-- 이 블록은 prisma migrate dev --create-only 로 생성된 SQL 뒤에 검토 후 추가했다.
-- Prisma는 CHECK 제약과 트리거를 스키마 drift로 취급하지 않는다(drift 검사로 확인, docs/13).
-- ═════════════════════════════════════════════════════════════════════════════

-- ── 공통: 유한한 실수 검사 (PostgreSQL double precision은 NaN/Infinity를 허용하므로 차단)
CREATE FUNCTION remove_is_finite(v double precision) RETURNS boolean
  LANGUAGE sql IMMUTABLE PARALLEL SAFE
  AS $$ SELECT v IS NULL OR (v <> 'NaN'::float8 AND v <> 'Infinity'::float8 AND v <> '-Infinity'::float8) $$;

-- ── Identity & Tenancy ───────────────────────────────────────────────────────
ALTER TABLE "users"
  ADD CONSTRAINT "users_email_normalized_chk" CHECK (email = lower(btrim(email)) AND position('@' IN email) > 1);

ALTER TABLE "organizations"
  ADD CONSTRAINT "organizations_slug_format_chk" CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$');

ALTER TABLE "patients"
  ADD CONSTRAINT "patients_membership_role_chk" CHECK (membership_role = 'PATIENT'),
  ADD CONSTRAINT "patients_birth_year_chk" CHECK (birth_year IS NULL OR birth_year BETWEEN 1900 AND 2100);

ALTER TABLE "therapists"
  ADD CONSTRAINT "therapists_membership_role_chk" CHECK (membership_role = 'THERAPIST');

ALTER TABLE "care_assignments"
  ADD CONSTRAINT "care_assignments_ended_chk" CHECK ((status = 'ENDED') = (ended_at IS NOT NULL)),
  ADD CONSTRAINT "care_assignments_period_chk" CHECK (ended_at IS NULL OR ended_at >= assigned_at);

-- ── Consent & Media ──────────────────────────────────────────────────────────
ALTER TABLE "consents"
  ADD CONSTRAINT "consents_revoked_chk" CHECK ((status = 'REVOKED') = (revoked_at IS NOT NULL)),
  ADD CONSTRAINT "consents_period_chk" CHECK (revoked_at IS NULL OR revoked_at >= granted_at);

ALTER TABLE "media_assets"
  ADD CONSTRAINT "media_assets_size_chk" CHECK (size_bytes >= 0),
  ADD CONSTRAINT "media_assets_duration_chk" CHECK (duration_ms IS NULL OR duration_ms >= 0);

-- ── Assessment ───────────────────────────────────────────────────────────────
ALTER TABLE "assessments"
  ADD CONSTRAINT "assessments_quality_score_chk" CHECK (quality_score IS NULL OR (remove_is_finite(quality_score) AND quality_score BETWEEN 0 AND 1)),
  ADD CONSTRAINT "assessments_processing_time_chk" CHECK (processing_time_ms IS NULL OR processing_time_ms >= 0),
  ADD CONSTRAINT "assessments_completed_after_capture_chk" CHECK (completed_at IS NULL OR completed_at >= captured_at),
  ADD CONSTRAINT "assessments_completed_status_chk" CHECK (status <> 'COMPLETED' OR completed_at IS NOT NULL);

ALTER TABLE "assessment_metrics"
  ADD CONSTRAINT "assessment_metrics_code_chk" CHECK (metric_code ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  ADD CONSTRAINT "assessment_metrics_value_finite_chk" CHECK (remove_is_finite(value)),
  ADD CONSTRAINT "assessment_metrics_confidence_chk" CHECK (confidence IS NULL OR (remove_is_finite(confidence) AND confidence BETWEEN 0 AND 1)),
  ADD CONSTRAINT "assessment_metrics_sample_count_chk" CHECK (sample_count IS NULL OR sample_count >= 0),
  -- 측정 실패를 0으로 저장하지 않는다: UNAVAILABLE은 값 없음, VALID는 값 필수
  ADD CONSTRAINT "assessment_metrics_status_value_chk" CHECK (
    (status = 'UNAVAILABLE' AND value IS NULL) OR (status = 'VALID' AND value IS NOT NULL) OR status = 'LOW_CONFIDENCE'
  );

-- ── Rehabilitation ───────────────────────────────────────────────────────────
ALTER TABLE "exercise_templates"
  ADD CONSTRAINT "exercise_templates_version_chk" CHECK (version >= 1),
  ADD CONSTRAINT "exercise_templates_code_chk" CHECK (exercise_code ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  ADD CONSTRAINT "exercise_templates_landmarks_chk" CHECK (0 <= ALL (required_landmarks) AND 32 >= ALL (required_landmarks)),
  ADD CONSTRAINT "exercise_templates_config_object_chk" CHECK (jsonb_typeof(analysis_config) = 'object');

ALTER TABLE "rehab_plans"
  ADD CONSTRAINT "rehab_plans_version_chk" CHECK (version >= 1),
  ADD CONSTRAINT "rehab_plans_date_range_chk" CHECK (end_date IS NULL OR start_date IS NULL OR end_date >= start_date),
  ADD CONSTRAINT "rehab_plans_active_dates_chk" CHECK (status <> 'ACTIVE' OR start_date IS NOT NULL);

ALTER TABLE "rehab_plan_items"
  ADD CONSTRAINT "rehab_plan_items_sort_order_chk" CHECK (sort_order >= 0),
  ADD CONSTRAINT "rehab_plan_items_reps_chk" CHECK (target_repetitions IS NULL OR target_repetitions BETWEEN 1 AND 1000),
  ADD CONSTRAINT "rehab_plan_items_sets_chk" CHECK (target_sets IS NULL OR target_sets BETWEEN 1 AND 50),
  ADD CONSTRAINT "rehab_plan_items_duration_chk" CHECK (target_duration_seconds IS NULL OR target_duration_seconds BETWEEN 1 AND 7200),
  ADD CONSTRAINT "rehab_plan_items_snapshot_object_chk" CHECK (jsonb_typeof(analysis_config_snapshot) = 'object');

ALTER TABLE "rehab_schedules"
  ADD CONSTRAINT "rehab_schedules_completed_chk" CHECK ((status = 'COMPLETED') = (completed_at IS NOT NULL));

-- ── Motion ───────────────────────────────────────────────────────────────────
ALTER TABLE "motion_sessions"
  ADD CONSTRAINT "motion_sessions_period_chk" CHECK (ended_at IS NULL OR started_at IS NULL OR ended_at >= started_at),
  ADD CONSTRAINT "motion_sessions_duration_chk" CHECK (duration_ms IS NULL OR duration_ms >= 0),
  ADD CONSTRAINT "motion_sessions_reps_chk" CHECK (
    (detected_repetitions IS NULL OR detected_repetitions >= 0) AND (target_repetitions_snapshot IS NULL OR target_repetitions_snapshot >= 0)
  ),
  ADD CONSTRAINT "motion_sessions_frames_chk" CHECK (
    (valid_frame_count IS NULL OR valid_frame_count >= 0) AND (total_frame_count IS NULL OR total_frame_count >= 0)
    AND (valid_frame_count IS NULL OR total_frame_count IS NULL OR valid_frame_count <= total_frame_count)
  ),
  ADD CONSTRAINT "motion_sessions_plan_version_chk" CHECK (rehab_plan_version_snapshot IS NULL OR rehab_plan_version_snapshot >= 1),
  ADD CONSTRAINT "motion_sessions_completed_chk" CHECK (status <> 'COMPLETED' OR (started_at IS NOT NULL AND ended_at IS NOT NULL)),
  ADD CONSTRAINT "motion_sessions_snapshot_object_chk" CHECK (jsonb_typeof(analysis_config_snapshot) = 'object');

ALTER TABLE "motion_metrics"
  ADD CONSTRAINT "motion_metrics_code_chk" CHECK (metric_code ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  ADD CONSTRAINT "motion_metrics_value_finite_chk" CHECK (remove_is_finite(value)),
  ADD CONSTRAINT "motion_metrics_confidence_chk" CHECK (confidence IS NULL OR (remove_is_finite(confidence) AND confidence BETWEEN 0 AND 1)),
  ADD CONSTRAINT "motion_metrics_status_value_chk" CHECK (
    (status = 'UNAVAILABLE' AND value IS NULL) OR (status = 'VALID' AND value IS NOT NULL) OR status = 'LOW_CONFIDENCE'
  );

ALTER TABLE "motion_repetitions"
  ADD CONSTRAINT "motion_repetitions_index_chk" CHECK (repetition_index >= 0),
  ADD CONSTRAINT "motion_repetitions_offsets_chk" CHECK (start_offset_ms >= 0 AND end_offset_ms >= start_offset_ms),
  ADD CONSTRAINT "motion_repetitions_angles_chk" CHECK (
    remove_is_finite(observed_min_angle) AND remove_is_finite(observed_max_angle)
    AND (observed_min_angle IS NULL OR observed_max_angle IS NULL OR observed_min_angle <= observed_max_angle)
  ),
  ADD CONSTRAINT "motion_repetitions_scores_chk" CHECK (
    (similarity_score IS NULL OR (remove_is_finite(similarity_score) AND similarity_score BETWEEN 0 AND 1))
    AND (confidence IS NULL OR (remove_is_finite(confidence) AND confidence BETWEEN 0 AND 1))
  );

ALTER TABLE "motion_series_artifacts"
  ADD CONSTRAINT "motion_series_artifacts_rate_chk" CHECK (remove_is_finite(sample_rate) AND sample_rate > 0),
  ADD CONSTRAINT "motion_series_artifacts_frames_chk" CHECK (frame_count >= 0);

-- ── Gait ─────────────────────────────────────────────────────────────────────
ALTER TABLE "gait_results"
  ADD CONSTRAINT "gait_results_type_chk" CHECK (assessment_type = 'GAIT'),
  ADD CONSTRAINT "gait_results_nonnegative_chk" CHECK (
    (assessed_step_count IS NULL OR assessed_step_count >= 0)
    AND (cadence_estimate IS NULL OR (remove_is_finite(cadence_estimate) AND cadence_estimate >= 0))
    AND (average_cycle_duration_ms IS NULL OR average_cycle_duration_ms >= 0)
    AND (left_cycle_duration_ms IS NULL OR left_cycle_duration_ms >= 0)
    AND (right_cycle_duration_ms IS NULL OR right_cycle_duration_ms >= 0)
    AND (temporal_asymmetry IS NULL OR (remove_is_finite(temporal_asymmetry) AND temporal_asymmetry >= 0))
    AND (observed_knee_angle_range IS NULL OR (remove_is_finite(observed_knee_angle_range) AND observed_knee_angle_range >= 0))
  ),
  ADD CONSTRAINT "gait_results_quality_chk" CHECK (quality_score IS NULL OR (remove_is_finite(quality_score) AND quality_score BETWEEN 0 AND 1));

-- ── Consultation · Transcript · TherapyNote ──────────────────────────────────
ALTER TABLE "consultations"
  ADD CONSTRAINT "consultations_consent_type_chk" CHECK (consent_type = 'AUDIO_RECORDING'),
  -- 녹음 파일이 있으면 녹음 동의 연결 필수
  ADD CONSTRAINT "consultations_recording_requires_consent_chk" CHECK (media_asset_id IS NULL OR consent_id IS NOT NULL),
  ADD CONSTRAINT "consultations_period_chk" CHECK (ended_at IS NULL OR started_at IS NULL OR ended_at >= started_at),
  ADD CONSTRAINT "consultations_duration_chk" CHECK (duration_ms IS NULL OR duration_ms >= 0);

ALTER TABLE "transcripts"
  ADD CONSTRAINT "transcripts_version_chk" CHECK (version >= 1),
  ADD CONSTRAINT "transcripts_processing_time_chk" CHECK (processing_time_ms IS NULL OR processing_time_ms >= 0);

ALTER TABLE "transcript_segments"
  ADD CONSTRAINT "transcript_segments_index_chk" CHECK (segment_index >= 0),
  ADD CONSTRAINT "transcript_segments_offsets_chk" CHECK (start_offset_ms >= 0 AND end_offset_ms >= start_offset_ms),
  ADD CONSTRAINT "transcript_segments_confidence_chk" CHECK (confidence IS NULL OR (remove_is_finite(confidence) AND confidence BETWEEN 0 AND 1));

ALTER TABLE "therapy_notes"
  ADD CONSTRAINT "therapy_notes_version_chk" CHECK (version >= 1),
  -- 승인 상태와 승인자 정보의 일관성
  ADD CONSTRAINT "therapy_notes_approval_chk" CHECK (
    (status IN ('APPROVED', 'SUPERSEDED') AND approved_by_user_id IS NOT NULL AND approved_at IS NOT NULL)
    OR (status NOT IN ('APPROVED', 'SUPERSEDED') AND approved_by_user_id IS NULL AND approved_at IS NULL)
  );

-- ── Knowledge ────────────────────────────────────────────────────────────────
ALTER TABLE "knowledge_documents"
  ADD CONSTRAINT "knowledge_documents_version_chk" CHECK (document_version >= 1),
  ADD CONSTRAINT "knowledge_documents_approval_chk" CHECK (
    status <> 'APPROVED' OR (approved_by_user_id IS NOT NULL AND approved_at IS NOT NULL)
  );

ALTER TABLE "knowledge_chunks"
  ADD CONSTRAINT "knowledge_chunks_index_chk" CHECK (chunk_index >= 0),
  ADD CONSTRAINT "knowledge_chunks_page_chk" CHECK (page_number IS NULL OR page_number >= 1);

-- ── AI ───────────────────────────────────────────────────────────────────────
ALTER TABLE "model_evaluations"
  ADD CONSTRAINT "model_evaluations_sample_count_chk" CHECK (sample_count >= 0),
  ADD CONSTRAINT "model_evaluations_metrics_object_chk" CHECK (jsonb_typeof(metrics) = 'object');

ALTER TABLE "ai_jobs"
  ADD CONSTRAINT "ai_jobs_progress_chk" CHECK (progress BETWEEN 0 AND 100),
  ADD CONSTRAINT "ai_jobs_attempts_chk" CHECK (attempts >= 0),
  ADD CONSTRAINT "ai_jobs_period_chk" CHECK (finished_at IS NULL OR started_at IS NULL OR finished_at >= started_at),
  ADD CONSTRAINT "ai_jobs_succeeded_chk" CHECK (status <> 'SUCCEEDED' OR finished_at IS NOT NULL),
  -- 대상 FK는 정확히 하나이며 작업 유형과 일치해야 한다(범용 resourceType/resourceId 대신 명시적 FK)
  ADD CONSTRAINT "ai_jobs_single_target_chk" CHECK (
    num_nonnulls(assessment_id, motion_session_id, consultation_id, knowledge_document_id, report_id) = 1
  ),
  ADD CONSTRAINT "ai_jobs_target_matches_type_chk" CHECK (
    CASE job_type
      WHEN 'POSTURE_ANALYSIS'   THEN assessment_id IS NOT NULL
      WHEN 'GAIT_ANALYSIS'      THEN assessment_id IS NOT NULL
      WHEN 'MOTION_ANALYSIS'    THEN motion_session_id IS NOT NULL
      WHEN 'TRANSCRIPTION'      THEN consultation_id IS NOT NULL
      WHEN 'NOTE_GENERATION'    THEN consultation_id IS NOT NULL
      WHEN 'KNOWLEDGE_INDEXING' THEN knowledge_document_id IS NOT NULL
      WHEN 'REPORT_GENERATION'  THEN report_id IS NOT NULL
    END
  );

ALTER TABLE "ai_executions"
  ADD CONSTRAINT "ai_executions_attempt_chk" CHECK (attempt_number >= 1),
  ADD CONSTRAINT "ai_executions_latency_chk" CHECK (latency_ms IS NULL OR latency_ms >= 0),
  ADD CONSTRAINT "ai_executions_tokens_chk" CHECK ((input_tokens IS NULL OR input_tokens >= 0) AND (output_tokens IS NULL OR output_tokens >= 0)),
  ADD CONSTRAINT "ai_executions_cost_chk" CHECK (estimated_cost IS NULL OR (estimated_cost >= 0 AND currency IS NOT NULL)),
  ADD CONSTRAINT "ai_executions_currency_chk" CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$');

ALTER TABLE "ai_reports"
  ADD CONSTRAINT "ai_reports_approval_chk" CHECK (
    status <> 'APPROVED' OR (approved_by_user_id IS NOT NULL AND approved_at IS NOT NULL)
  ),
  ADD CONSTRAINT "ai_reports_data_object_chk" CHECK (jsonb_typeof(report_data) = 'object');

-- ═════════════════════════════════════════════════════════════════════════════
-- 트리거: 상태 전이·불변성·append-only
-- 오류 메시지는 'REMOVE_' 접두 코드로 시작한다(서비스 계층에서 매핑).
-- ═════════════════════════════════════════════════════════════════════════════

-- 운동 세션 상태 전이: CREATED → IN_PROGRESS → COMPLETED|FAILED|CANCELLED, 종료 상태는 변경 불가
CREATE FUNCTION remove_motion_session_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT (
      (OLD.status = 'CREATED'     AND NEW.status IN ('IN_PROGRESS', 'FAILED', 'CANCELLED')) OR
      (OLD.status = 'IN_PROGRESS' AND NEW.status IN ('COMPLETED', 'FAILED', 'CANCELLED'))
    ) THEN
      RAISE EXCEPTION 'REMOVE_INVALID_STATE_TRANSITION: motion_sessions % -> %', OLD.status, NEW.status
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "motion_sessions_transition_guard"
  BEFORE UPDATE OF status ON "motion_sessions"
  FOR EACH ROW EXECUTE FUNCTION remove_motion_session_transition();

-- AI 작업 상태 전이: QUEUED → RUNNING → SUCCEEDED|FAILED, QUEUED → CANCELLED, FAILED → QUEUED(재시도)
CREATE FUNCTION remove_ai_job_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT (
      (OLD.status = 'QUEUED'  AND NEW.status IN ('RUNNING', 'CANCELLED')) OR
      (OLD.status = 'RUNNING' AND NEW.status IN ('SUCCEEDED', 'FAILED')) OR
      (OLD.status = 'FAILED'  AND NEW.status = 'QUEUED')
    ) THEN
      RAISE EXCEPTION 'REMOVE_INVALID_STATE_TRANSITION: ai_jobs % -> %', OLD.status, NEW.status
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "ai_jobs_transition_guard"
  BEFORE UPDATE OF status ON "ai_jobs"
  FOR EACH ROW EXECUTE FUNCTION remove_ai_job_transition();

-- 동의: 철회된 동의는 되돌릴 수 없다(재동의는 새 행)
CREATE FUNCTION remove_consent_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'REVOKED' AND (NEW.status IS DISTINCT FROM OLD.status OR NEW.revoked_at IS DISTINCT FROM OLD.revoked_at) THEN
    RAISE EXCEPTION 'REMOVE_CONSENT_ALREADY_REVOKED' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.granted_at IS DISTINCT FROM OLD.granted_at OR NEW.consent_type IS DISTINCT FROM OLD.consent_type
     OR NEW.patient_id IS DISTINCT FROM OLD.patient_id THEN
    RAISE EXCEPTION 'REMOVE_CONSENT_IMMUTABLE_FIELDS' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "consents_guard"
  BEFORE UPDATE ON "consents"
  FOR EACH ROW EXECUTE FUNCTION remove_consent_guard();

-- 치료 기록: APPROVED 행은 내용 변경·삭제 불가. 허용되는 변경은 APPROVED → SUPERSEDED(새 버전 승인 시)뿐.
CREATE FUNCTION remove_therapy_note_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status IN ('APPROVED', 'SUPERSEDED') THEN
      RAISE EXCEPTION 'REMOVE_APPROVED_NOTE_IMMUTABLE: delete' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;

  IF OLD.status = 'SUPERSEDED' THEN
    RAISE EXCEPTION 'REMOVE_APPROVED_NOTE_IMMUTABLE: superseded' USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.status = 'APPROVED' THEN
    IF NEW.status NOT IN ('APPROVED', 'SUPERSEDED')
       OR (NEW.subjective, NEW.objective, NEW.assessment, NEW.plan, NEW.evidence_references, NEW.validation_warnings,
           NEW.approved_by_user_id, NEW.approved_at, NEW.patient_id, NEW.therapist_id, NEW.consultation_id,
           NEW.transcript_id, NEW.model_version_id, NEW.parent_note_id, NEW.version, NEW.prompt_version)
          IS DISTINCT FROM
          (OLD.subjective, OLD.objective, OLD.assessment, OLD.plan, OLD.evidence_references, OLD.validation_warnings,
           OLD.approved_by_user_id, OLD.approved_at, OLD.patient_id, OLD.therapist_id, OLD.consultation_id,
           OLD.transcript_id, OLD.model_version_id, OLD.parent_note_id, OLD.version, OLD.prompt_version)
    THEN
      RAISE EXCEPTION 'REMOVE_APPROVED_NOTE_IMMUTABLE: update' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "therapy_notes_guard"
  BEFORE UPDATE OR DELETE ON "therapy_notes"
  FOR EACH ROW EXECUTE FUNCTION remove_therapy_note_guard();

-- 감사 로그: UPDATE 금지, DELETE는 보관기간 배치에서 세션 설정(remove.audit_purge=on)을 켠 경우만 허용
CREATE FUNCTION remove_audit_log_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'REMOVE_AUDIT_LOG_APPEND_ONLY: update' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF coalesce(current_setting('remove.audit_purge', true), 'off') <> 'on' THEN
    RAISE EXCEPTION 'REMOVE_AUDIT_LOG_APPEND_ONLY: delete' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN OLD;
END $$;

CREATE TRIGGER "audit_logs_append_only"
  BEFORE UPDATE OR DELETE ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION remove_audit_log_guard();
