-- CreateEnum
CREATE TYPE "patient_status" AS ENUM ('ACTIVE', 'ON_HOLD', 'DISCHARGED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "body_region" AS ENUM ('NECK', 'SHOULDER', 'ELBOW', 'WRIST', 'BACK', 'HIP', 'KNEE', 'ANKLE', 'FULL_BODY');

-- CreateEnum
CREATE TYPE "exercise_status" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "exercise_version_status" AS ENUM ('DRAFT', 'PUBLISHED');

-- CreateEnum
CREATE TYPE "exercise_target_type" AS ENUM ('REPETITION', 'DURATION', 'MANUAL');

-- CreateEnum
CREATE TYPE "clinical_assessment_type" AS ENUM ('INITIAL', 'FOLLOW_UP', 'FINAL');

-- CreateEnum
CREATE TYPE "clinical_assessment_status" AS ENUM ('DRAFT', 'FINALIZED', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "record_visibility" AS ENUM ('INTERNAL', 'PATIENT_VISIBLE');

-- CreateEnum
CREATE TYPE "rehab_goal_status" AS ENUM ('NOT_STARTED', 'IN_PROGRESS', 'ACHIEVED', 'ON_HOLD', 'CANCELLED');

-- CreateEnum
CREATE TYPE "exercise_schedule_status" AS ENUM ('SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'PARTIALLY_COMPLETED', 'SKIPPED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "exercise_session_status" AS ENUM ('IN_PROGRESS', 'COMPLETED', 'ABORTED');

-- CreateEnum
CREATE TYPE "record_source" AS ENUM ('MANUAL', 'AI');

-- CreateEnum
CREATE TYPE "performance_status" AS ENUM ('COMPLETED', 'PARTIAL', 'SKIPPED', 'ABORTED');

-- CreateEnum
CREATE TYPE "feedback_status" AS ENUM ('DRAFT', 'PUBLISHED');

-- CreateEnum
CREATE TYPE "template_status" AS ENUM ('ACTIVE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "analysis_review_status" AS ENUM ('NOT_REVIEWED', 'REVIEWED', 'REJECTED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "audit_action" ADD VALUE 'PATIENT_REGISTERED';
ALTER TYPE "audit_action" ADD VALUE 'PATIENT_UPDATED';
ALTER TYPE "audit_action" ADD VALUE 'PATIENT_STATUS_CHANGED';
ALTER TYPE "audit_action" ADD VALUE 'CARE_ASSIGNMENT_CREATED';
ALTER TYPE "audit_action" ADD VALUE 'CARE_ASSIGNMENT_ENDED';
ALTER TYPE "audit_action" ADD VALUE 'ASSESSMENT_CREATED';
ALTER TYPE "audit_action" ADD VALUE 'ASSESSMENT_UPDATED';
ALTER TYPE "audit_action" ADD VALUE 'ASSESSMENT_FINALIZED';
ALTER TYPE "audit_action" ADD VALUE 'REHAB_GOAL_CREATED';
ALTER TYPE "audit_action" ADD VALUE 'REHAB_GOAL_UPDATED';
ALTER TYPE "audit_action" ADD VALUE 'REHAB_PLAN_CREATED';
ALTER TYPE "audit_action" ADD VALUE 'REHAB_PLAN_UPDATED';
ALTER TYPE "audit_action" ADD VALUE 'REHAB_PLAN_ACTIVATED';
ALTER TYPE "audit_action" ADD VALUE 'REHAB_PLAN_PAUSED';
ALTER TYPE "audit_action" ADD VALUE 'REHAB_PLAN_RESUMED';
ALTER TYPE "audit_action" ADD VALUE 'REHAB_PLAN_COMPLETED';
ALTER TYPE "audit_action" ADD VALUE 'REHAB_PLAN_CANCELLED';
ALTER TYPE "audit_action" ADD VALUE 'REHAB_TEMPLATE_CHANGED';
ALTER TYPE "audit_action" ADD VALUE 'EXERCISE_CREATED';
ALTER TYPE "audit_action" ADD VALUE 'EXERCISE_UPDATED';
ALTER TYPE "audit_action" ADD VALUE 'EXERCISE_PUBLISHED';
ALTER TYPE "audit_action" ADD VALUE 'EXERCISE_ARCHIVED';
ALTER TYPE "audit_action" ADD VALUE 'EXERCISE_SESSION_STARTED';
ALTER TYPE "audit_action" ADD VALUE 'EXERCISE_SESSION_COMPLETED';
ALTER TYPE "audit_action" ADD VALUE 'EXERCISE_SESSION_ABORTED';
ALTER TYPE "audit_action" ADD VALUE 'EXERCISE_SCHEDULE_SKIPPED';
ALTER TYPE "audit_action" ADD VALUE 'CHECK_IN_RECORDED';
ALTER TYPE "audit_action" ADD VALUE 'FEEDBACK_CREATED';
ALTER TYPE "audit_action" ADD VALUE 'FEEDBACK_PUBLISHED';
ALTER TYPE "audit_action" ADD VALUE 'CONSENT_CHANGED';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "exercise_category" ADD VALUE 'STRETCHING';
ALTER TYPE "exercise_category" ADD VALUE 'STRENGTHENING';
ALTER TYPE "exercise_category" ADD VALUE 'GAIT';
ALTER TYPE "exercise_category" ADD VALUE 'POSTURE';

-- AlterEnum
ALTER TYPE "rehab_plan_status" ADD VALUE 'PAUSED';

-- DropIndex
DROP INDEX "rehab_plan_items_rehab_plan_id_sort_order_key";

-- AlterTable
ALTER TABLE "assessments" ADD COLUMN     "review_status" "analysis_review_status" NOT NULL DEFAULT 'NOT_REVIEWED',
ADD COLUMN     "reviewed_at" TIMESTAMPTZ(3),
ADD COLUMN     "reviewed_by_therapist_id" UUID,
ADD COLUMN     "shared_with_patient_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "audit_logs" ADD COLUMN     "actor_membership_id" UUID;

-- AlterTable
ALTER TABLE "care_assignments" ADD COLUMN     "assigned_by_membership_id" UUID,
ADD COLUMN     "end_reason" VARCHAR(40),
ADD COLUMN     "ended_by_membership_id" UUID;

-- AlterTable
-- [수동 수정] 기존 행이 있으므로 exercise_id는 NULL 허용으로 추가 → 헤드 백필 → NOT NULL (아래 STEP 06 백필 구간)
ALTER TABLE "exercise_templates" ADD COLUMN     "exercise_id" UUID,
ADD COLUMN     "instructions" VARCHAR(4000),
ADD COLUMN     "media_reference" VARCHAR(300),
ADD COLUMN     "precautions" VARCHAR(2000),
ADD COLUMN     "published_at" TIMESTAMPTZ(3),
ADD COLUMN     "published_by_therapist_id" UUID,
ADD COLUMN     "version_status" "exercise_version_status" NOT NULL DEFAULT 'PUBLISHED';
-- [수동 수정] 기존 버전 행은 이미 계획에 사용 중이므로 PUBLISHED로 백필하고, 이후 신규 행 기본값은 DRAFT
ALTER TABLE "exercise_templates" ALTER COLUMN "version_status" SET DEFAULT 'DRAFT';
UPDATE "exercise_templates" SET "published_at" = "created_at" WHERE "published_at" IS NULL;

-- AlterTable
ALTER TABLE "motion_sessions" ADD COLUMN     "exercise_session_id" UUID,
ADD COLUMN     "rehab_plan_version_id" UUID,
ADD COLUMN     "review_status" "analysis_review_status" NOT NULL DEFAULT 'NOT_REVIEWED',
ADD COLUMN     "reviewed_at" TIMESTAMPTZ(3),
ADD COLUMN     "reviewed_by_therapist_id" UUID,
ADD COLUMN     "shared_with_patient_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "organizations" ADD COLUMN     "timezone" VARCHAR(64) NOT NULL DEFAULT 'Asia/Seoul';

-- AlterTable
ALTER TABLE "patients" ADD COLUMN     "archived_at" TIMESTAMPTZ(3),
ADD COLUMN     "registered_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "status" "patient_status" NOT NULL DEFAULT 'ACTIVE',
ADD COLUMN     "status_changed_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "rehab_plan_items" ADD COLUMN     "removed_at" TIMESTAMPTZ(3),
ADD COLUMN     "rest_duration_seconds" INTEGER,
ADD COLUMN     "schedule_days" SMALLINT[] DEFAULT ARRAY[1, 2, 3, 4, 5, 6, 7]::SMALLINT[],
ADD COLUMN     "target_type" "exercise_target_type" NOT NULL DEFAULT 'REPETITION';

-- AlterTable
ALTER TABLE "rehab_plans" ADD COLUMN     "activated_at" TIMESTAMPTZ(3),
ADD COLUMN     "cancelled_at" TIMESTAMPTZ(3),
ADD COLUMN     "completed_at" TIMESTAMPTZ(3),
ADD COLUMN     "paused_at" TIMESTAMPTZ(3),
ADD COLUMN     "revision" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "source_template_id" UUID;

-- AlterTable
ALTER TABLE "therapist_invitations" ADD COLUMN     "patient_birth_year" SMALLINT,
ADD COLUMN     "patient_code" VARCHAR(40),
ADD COLUMN     "patient_display_name" VARCHAR(100);

-- CreateTable
CREATE TABLE "exercises" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "category" "exercise_category" NOT NULL,
    "body_region" "body_region" NOT NULL,
    "equipment" VARCHAR(120),
    "status" "exercise_status" NOT NULL DEFAULT 'DRAFT',
    "latest_published_version" INTEGER,
    "created_by_therapist_id" UUID,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "exercises_pkey" PRIMARY KEY ("id")
);

-- ── [수동 추가] STEP 06 백필: 기존 운동 버전 행을 (기관, exercise_code)별 헤드로 묶는다(데이터 삭제 없음) ──
INSERT INTO "exercises" ("id", "organization_id", "code", "title", "category", "body_region", "status", "latest_published_version", "created_at", "updated_at")
SELECT gen_random_uuid(), t."organization_id", t."exercise_code", t."name", t."category",
       (CASE t."category" WHEN 'UPPER_BODY' THEN 'SHOULDER' WHEN 'LOWER_BODY' THEN 'KNEE' ELSE 'FULL_BODY' END)::"body_region",
       'PUBLISHED', t."version", t."created_at", CURRENT_TIMESTAMP
FROM (
  SELECT DISTINCT ON ("organization_id", "exercise_code") *
  FROM "exercise_templates"
  ORDER BY "organization_id", "exercise_code", "version" DESC
) t;

UPDATE "exercise_templates" et SET "exercise_id" = e."id"
FROM "exercises" e
WHERE e."organization_id" = et."organization_id" AND e."code" = et."exercise_code";

ALTER TABLE "exercise_templates" ALTER COLUMN "exercise_id" SET NOT NULL;

-- 기존 환자: 등록 시각 = 생성 시각
UPDATE "patients" SET "registered_at" = "created_at";

-- 기존 계획: 상태별 시각 백필(아래 CHECK 제약 충족)
UPDATE "rehab_plans" SET "activated_at" = "created_at" WHERE "status" IN ('ACTIVE', 'COMPLETED', 'SUPERSEDED') AND "activated_at" IS NULL;
UPDATE "rehab_plans" SET "completed_at" = "updated_at" WHERE "status" = 'COMPLETED' AND "completed_at" IS NULL;
UPDATE "rehab_plans" SET "cancelled_at" = "updated_at" WHERE "status" = 'CANCELLED' AND "cancelled_at" IS NULL;

-- 기존 계획 항목: 목표 유형 백필(횟수 없이 시간만 있으면 DURATION)
UPDATE "rehab_plan_items" SET "target_type" = 'DURATION' WHERE "target_repetitions" IS NULL AND "target_duration_seconds" IS NOT NULL;

-- CreateTable
CREATE TABLE "rehab_plan_versions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "rehab_plan_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "change_reason" VARCHAR(500),
    "created_by_membership_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rehab_plan_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exercise_schedules" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "rehab_plan_id" UUID NOT NULL,
    "rehab_plan_version_id" UUID NOT NULL,
    "scheduled_date" DATE NOT NULL,
    "timezone" VARCHAR(64) NOT NULL,
    "status" "exercise_schedule_status" NOT NULL DEFAULT 'SCHEDULED',
    "started_at" TIMESTAMPTZ(3),
    "completed_at" TIMESTAMPTZ(3),
    "skipped_at" TIMESTAMPTZ(3),
    "skip_reason" VARCHAR(300),
    "cancelled_at" TIMESTAMPTZ(3),
    "cancel_reason" VARCHAR(40),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "exercise_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exercise_sessions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "rehab_plan_id" UUID NOT NULL,
    "rehab_plan_version_id" UUID NOT NULL,
    "exercise_schedule_id" UUID NOT NULL,
    "status" "exercise_session_status" NOT NULL DEFAULT 'IN_PROGRESS',
    "source" "record_source" NOT NULL DEFAULT 'MANUAL',
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMPTZ(3),
    "abort_reason" VARCHAR(300),
    "client_request_id" VARCHAR(100) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "exercise_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exercise_performances" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "exercise_session_id" UUID NOT NULL,
    "rehab_plan_id" UUID NOT NULL,
    "rehab_plan_item_id" UUID NOT NULL,
    "exercise_version_id" UUID NOT NULL,
    "target_type_snapshot" "exercise_target_type" NOT NULL,
    "target_sets_snapshot" INTEGER,
    "target_repetitions_snapshot" INTEGER,
    "target_duration_seconds_snapshot" INTEGER,
    "completed_sets" INTEGER,
    "completed_repetitions" INTEGER,
    "duration_seconds" INTEGER,
    "completion_status" "performance_status" NOT NULL,
    "source" "record_source" NOT NULL DEFAULT 'MANUAL',
    "recorded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "client_request_id" VARCHAR(100) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "exercise_performances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "patient_check_ins" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "exercise_session_id" UUID,
    "discomfort_score" SMALLINT,
    "perceived_difficulty" SMALLINT,
    "condition_note" VARCHAR(1000),
    "requests_therapist_review" BOOLEAN NOT NULL DEFAULT false,
    "acknowledged_at" TIMESTAMPTZ(3),
    "acknowledged_by_therapist_id" UUID,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "client_request_id" VARCHAR(100) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "patient_check_ins_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "therapist_feedback" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "therapist_id" UUID NOT NULL,
    "rehab_plan_id" UUID,
    "exercise_session_id" UUID,
    "check_in_id" UUID,
    "content" VARCHAR(2000) NOT NULL,
    "visibility" "record_visibility" NOT NULL DEFAULT 'PATIENT_VISIBLE',
    "status" "feedback_status" NOT NULL DEFAULT 'DRAFT',
    "published_at" TIMESTAMPTZ(3),
    "revision" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "therapist_feedback_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "clinical_assessments" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "therapist_id" UUID NOT NULL,
    "assessment_type" "clinical_assessment_type" NOT NULL,
    "status" "clinical_assessment_status" NOT NULL DEFAULT 'DRAFT',
    "assessed_at" DATE NOT NULL,
    "patient_reported_complaint" VARCHAR(2000),
    "observed_movement" VARCHAR(4000),
    "functional_goal" VARCHAR(2000),
    "therapist_note" VARCHAR(4000),
    "visibility" "record_visibility" NOT NULL DEFAULT 'INTERNAL',
    "version" INTEGER NOT NULL DEFAULT 1,
    "supersedes_id" UUID,
    "finalized_at" TIMESTAMPTZ(3),
    "revision" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "clinical_assessments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rehab_goals" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "rehab_plan_id" UUID,
    "therapist_id" UUID NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "description" VARCHAR(2000),
    "target_date" DATE,
    "status" "rehab_goal_status" NOT NULL DEFAULT 'NOT_STARTED',
    "achieved_at" TIMESTAMPTZ(3),
    "visibility" "record_visibility" NOT NULL DEFAULT 'PATIENT_VISIBLE',
    "revision" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "rehab_goals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rehab_plan_templates" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "created_by_therapist_id" UUID NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "description" VARCHAR(2000),
    "default_duration_days" SMALLINT,
    "status" "template_status" NOT NULL DEFAULT 'ACTIVE',
    "revision" INTEGER NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "rehab_plan_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rehab_plan_template_items" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "template_id" UUID NOT NULL,
    "exercise_version_id" UUID NOT NULL,
    "sort_order" INTEGER NOT NULL,
    "target_type" "exercise_target_type" NOT NULL DEFAULT 'REPETITION',
    "target_sets" INTEGER,
    "target_repetitions" INTEGER,
    "target_duration_seconds" INTEGER,
    "rest_duration_seconds" INTEGER,
    "schedule_days" SMALLINT[] DEFAULT ARRAY[1, 2, 3, 4, 5, 6, 7]::SMALLINT[],
    "therapist_instruction" VARCHAR(1000),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rehab_plan_template_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "exercises_organization_id_status_category_idx" ON "exercises"("organization_id", "status", "category");

-- CreateIndex
CREATE INDEX "exercises_organization_id_body_region_idx" ON "exercises"("organization_id", "body_region");

-- CreateIndex
CREATE UNIQUE INDEX "exercises_organization_id_id_key" ON "exercises"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "exercises_organization_id_code_key" ON "exercises"("organization_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "rehab_plan_versions_organization_id_id_key" ON "rehab_plan_versions"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "rehab_plan_versions_rehab_plan_id_version_key" ON "rehab_plan_versions"("rehab_plan_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "rehab_plan_versions_id_plan_key" ON "rehab_plan_versions"("id", "rehab_plan_id");

-- CreateIndex
CREATE INDEX "exercise_schedules_organization_id_patient_id_scheduled_dat_idx" ON "exercise_schedules"("organization_id", "patient_id", "scheduled_date");

-- CreateIndex
CREATE UNIQUE INDEX "exercise_schedules_organization_id_id_key" ON "exercise_schedules"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "exercise_schedules_rehab_plan_id_scheduled_date_key" ON "exercise_schedules"("rehab_plan_id", "scheduled_date");

-- CreateIndex
CREATE UNIQUE INDEX "exercise_schedules_id_patient_version_key" ON "exercise_schedules"("id", "patient_id", "rehab_plan_version_id");

-- CreateIndex
CREATE INDEX "exercise_sessions_organization_id_patient_id_started_at_idx" ON "exercise_sessions"("organization_id", "patient_id", "started_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "exercise_sessions_organization_id_id_key" ON "exercise_sessions"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "exercise_sessions_patient_id_client_request_id_key" ON "exercise_sessions"("patient_id", "client_request_id");

-- CreateIndex
CREATE UNIQUE INDEX "exercise_sessions_id_plan_key" ON "exercise_sessions"("id", "rehab_plan_id");

-- CreateIndex
CREATE UNIQUE INDEX "exercise_sessions_id_patient_key" ON "exercise_sessions"("id", "patient_id");

-- CreateIndex
CREATE UNIQUE INDEX "exercise_sessions_one_in_progress_per_schedule_key" ON "exercise_sessions"("exercise_schedule_id") WHERE (status = 'IN_PROGRESS');

-- CreateIndex
CREATE INDEX "exercise_performances_organization_id_rehab_plan_item_id_idx" ON "exercise_performances"("organization_id", "rehab_plan_item_id");

-- CreateIndex
CREATE UNIQUE INDEX "exercise_performances_exercise_session_id_rehab_plan_item_i_key" ON "exercise_performances"("exercise_session_id", "rehab_plan_item_id");

-- CreateIndex
CREATE INDEX "patient_check_ins_organization_id_patient_id_recorded_at_idx" ON "patient_check_ins"("organization_id", "patient_id", "recorded_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "patient_check_ins_organization_id_id_key" ON "patient_check_ins"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "patient_check_ins_patient_id_client_request_id_key" ON "patient_check_ins"("patient_id", "client_request_id");

-- CreateIndex
CREATE INDEX "therapist_feedback_organization_id_patient_id_created_at_idx" ON "therapist_feedback"("organization_id", "patient_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "therapist_feedback_organization_id_therapist_id_created_at_idx" ON "therapist_feedback"("organization_id", "therapist_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "therapist_feedback_organization_id_id_key" ON "therapist_feedback"("organization_id", "id");

-- CreateIndex
CREATE INDEX "clinical_assessments_organization_id_patient_id_assessed_at_idx" ON "clinical_assessments"("organization_id", "patient_id", "assessed_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "clinical_assessments_organization_id_id_key" ON "clinical_assessments"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "clinical_assessments_one_revision_key" ON "clinical_assessments"("supersedes_id") WHERE (supersedes_id IS NOT NULL);

-- CreateIndex
CREATE INDEX "rehab_goals_organization_id_patient_id_status_idx" ON "rehab_goals"("organization_id", "patient_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "rehab_goals_organization_id_id_key" ON "rehab_goals"("organization_id", "id");

-- CreateIndex
CREATE INDEX "rehab_plan_templates_organization_id_status_idx" ON "rehab_plan_templates"("organization_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "rehab_plan_templates_organization_id_id_key" ON "rehab_plan_templates"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "rehab_plan_template_items_template_id_sort_order_key" ON "rehab_plan_template_items"("template_id", "sort_order");

-- CreateIndex
CREATE INDEX "audit_logs_organization_id_resource_type_resource_id_idx" ON "audit_logs"("organization_id", "resource_type", "resource_id");

-- CreateIndex
CREATE INDEX "care_assignments_patient_id_assigned_at_idx" ON "care_assignments"("patient_id", "assigned_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "exercise_templates_exercise_id_version_key" ON "exercise_templates"("exercise_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "exercise_templates_one_draft_per_exercise_key" ON "exercise_templates"("exercise_id") WHERE (version_status = 'DRAFT');

-- CreateIndex
CREATE INDEX "patients_organization_id_status_registered_at_idx" ON "patients"("organization_id", "status", "registered_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "rehab_plan_items_id_plan_key" ON "rehab_plan_items"("id", "rehab_plan_id");

-- CreateIndex
CREATE UNIQUE INDEX "rehab_plan_items_id_template_key" ON "rehab_plan_items"("id", "exercise_template_id");

-- CreateIndex
CREATE UNIQUE INDEX "rehab_plan_items_active_sort_order_key" ON "rehab_plan_items"("rehab_plan_id", "sort_order") WHERE (removed_at IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "rehab_plans_org_id_patient_key" ON "rehab_plans"("organization_id", "id", "patient_id");

-- CreateIndex
CREATE UNIQUE INDEX "therapist_invitations_pending_patient_code_key" ON "therapist_invitations"("organization_id", "patient_code") WHERE (accepted_at IS NULL AND revoked_at IS NULL AND patient_code IS NOT NULL);

-- AddForeignKey
ALTER TABLE "care_assignments" ADD CONSTRAINT "care_assignments_assigned_by_membership_id_fkey" FOREIGN KEY ("assigned_by_membership_id") REFERENCES "memberships"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "care_assignments" ADD CONSTRAINT "care_assignments_ended_by_membership_id_fkey" FOREIGN KEY ("ended_by_membership_id") REFERENCES "memberships"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessments" ADD CONSTRAINT "assessments_organization_id_reviewed_by_therapist_id_fkey" FOREIGN KEY ("organization_id", "reviewed_by_therapist_id") REFERENCES "therapists"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exercise_templates" ADD CONSTRAINT "exercise_templates_organization_id_exercise_id_fkey" FOREIGN KEY ("organization_id", "exercise_id") REFERENCES "exercises"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exercise_templates" ADD CONSTRAINT "exercise_templates_organization_id_published_by_therapist__fkey" FOREIGN KEY ("organization_id", "published_by_therapist_id") REFERENCES "therapists"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rehab_plans" ADD CONSTRAINT "rehab_plans_organization_id_source_template_id_fkey" FOREIGN KEY ("organization_id", "source_template_id") REFERENCES "rehab_plan_templates"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "motion_sessions" ADD CONSTRAINT "motion_sessions_organization_id_exercise_session_id_fkey" FOREIGN KEY ("organization_id", "exercise_session_id") REFERENCES "exercise_sessions"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "motion_sessions" ADD CONSTRAINT "motion_sessions_organization_id_rehab_plan_version_id_fkey" FOREIGN KEY ("organization_id", "rehab_plan_version_id") REFERENCES "rehab_plan_versions"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "motion_sessions" ADD CONSTRAINT "motion_sessions_organization_id_reviewed_by_therapist_id_fkey" FOREIGN KEY ("organization_id", "reviewed_by_therapist_id") REFERENCES "therapists"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exercises" ADD CONSTRAINT "exercises_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exercises" ADD CONSTRAINT "exercises_organization_id_created_by_therapist_id_fkey" FOREIGN KEY ("organization_id", "created_by_therapist_id") REFERENCES "therapists"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rehab_plan_versions" ADD CONSTRAINT "rehab_plan_versions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rehab_plan_versions" ADD CONSTRAINT "rehab_plan_versions_organization_id_rehab_plan_id_fkey" FOREIGN KEY ("organization_id", "rehab_plan_id") REFERENCES "rehab_plans"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exercise_schedules" ADD CONSTRAINT "exercise_schedules_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exercise_schedules" ADD CONSTRAINT "exercise_schedules_organization_id_patient_id_fkey" FOREIGN KEY ("organization_id", "patient_id") REFERENCES "patients"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exercise_schedules" ADD CONSTRAINT "exercise_schedules_organization_id_rehab_plan_id_patient_i_fkey" FOREIGN KEY ("organization_id", "rehab_plan_id", "patient_id") REFERENCES "rehab_plans"("organization_id", "id", "patient_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exercise_schedules" ADD CONSTRAINT "exercise_schedules_rehab_plan_version_id_rehab_plan_id_fkey" FOREIGN KEY ("rehab_plan_version_id", "rehab_plan_id") REFERENCES "rehab_plan_versions"("id", "rehab_plan_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "exercise_sessions" ADD CONSTRAINT "exercise_sessions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exercise_sessions" ADD CONSTRAINT "exercise_sessions_organization_id_patient_id_fkey" FOREIGN KEY ("organization_id", "patient_id") REFERENCES "patients"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exercise_sessions" ADD CONSTRAINT "exercise_sessions_organization_id_rehab_plan_id_fkey" FOREIGN KEY ("organization_id", "rehab_plan_id") REFERENCES "rehab_plans"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exercise_sessions" ADD CONSTRAINT "exercise_sessions_rehab_plan_version_id_rehab_plan_id_fkey" FOREIGN KEY ("rehab_plan_version_id", "rehab_plan_id") REFERENCES "rehab_plan_versions"("id", "rehab_plan_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exercise_sessions" ADD CONSTRAINT "exercise_sessions_exercise_schedule_id_patient_id_rehab_pl_fkey" FOREIGN KEY ("exercise_schedule_id", "patient_id", "rehab_plan_version_id") REFERENCES "exercise_schedules"("id", "patient_id", "rehab_plan_version_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "exercise_performances" ADD CONSTRAINT "exercise_performances_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exercise_performances" ADD CONSTRAINT "exercise_performances_exercise_session_id_rehab_plan_id_fkey" FOREIGN KEY ("exercise_session_id", "rehab_plan_id") REFERENCES "exercise_sessions"("id", "rehab_plan_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exercise_performances" ADD CONSTRAINT "exercise_performances_rehab_plan_item_id_rehab_plan_id_fkey" FOREIGN KEY ("rehab_plan_item_id", "rehab_plan_id") REFERENCES "rehab_plan_items"("id", "rehab_plan_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "exercise_performances" ADD CONSTRAINT "exercise_performances_organization_id_exercise_version_id_fkey" FOREIGN KEY ("organization_id", "exercise_version_id") REFERENCES "exercise_templates"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exercise_performances" ADD CONSTRAINT "exercise_performances_rehab_plan_item_id_exercise_version__fkey" FOREIGN KEY ("rehab_plan_item_id", "exercise_version_id") REFERENCES "rehab_plan_items"("id", "exercise_template_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "patient_check_ins" ADD CONSTRAINT "patient_check_ins_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_check_ins" ADD CONSTRAINT "patient_check_ins_organization_id_patient_id_fkey" FOREIGN KEY ("organization_id", "patient_id") REFERENCES "patients"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_check_ins" ADD CONSTRAINT "patient_check_ins_exercise_session_id_patient_id_fkey" FOREIGN KEY ("exercise_session_id", "patient_id") REFERENCES "exercise_sessions"("id", "patient_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_check_ins" ADD CONSTRAINT "patient_check_ins_organization_id_acknowledged_by_therapis_fkey" FOREIGN KEY ("organization_id", "acknowledged_by_therapist_id") REFERENCES "therapists"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "therapist_feedback" ADD CONSTRAINT "therapist_feedback_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "therapist_feedback" ADD CONSTRAINT "therapist_feedback_organization_id_patient_id_fkey" FOREIGN KEY ("organization_id", "patient_id") REFERENCES "patients"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "therapist_feedback" ADD CONSTRAINT "therapist_feedback_organization_id_therapist_id_fkey" FOREIGN KEY ("organization_id", "therapist_id") REFERENCES "therapists"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "therapist_feedback" ADD CONSTRAINT "therapist_feedback_organization_id_rehab_plan_id_fkey" FOREIGN KEY ("organization_id", "rehab_plan_id") REFERENCES "rehab_plans"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "therapist_feedback" ADD CONSTRAINT "therapist_feedback_organization_id_exercise_session_id_fkey" FOREIGN KEY ("organization_id", "exercise_session_id") REFERENCES "exercise_sessions"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "therapist_feedback" ADD CONSTRAINT "therapist_feedback_organization_id_check_in_id_fkey" FOREIGN KEY ("organization_id", "check_in_id") REFERENCES "patient_check_ins"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_assessments" ADD CONSTRAINT "clinical_assessments_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_assessments" ADD CONSTRAINT "clinical_assessments_organization_id_patient_id_fkey" FOREIGN KEY ("organization_id", "patient_id") REFERENCES "patients"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_assessments" ADD CONSTRAINT "clinical_assessments_organization_id_therapist_id_fkey" FOREIGN KEY ("organization_id", "therapist_id") REFERENCES "therapists"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_assessments" ADD CONSTRAINT "clinical_assessments_organization_id_supersedes_id_fkey" FOREIGN KEY ("organization_id", "supersedes_id") REFERENCES "clinical_assessments"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rehab_goals" ADD CONSTRAINT "rehab_goals_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rehab_goals" ADD CONSTRAINT "rehab_goals_organization_id_patient_id_fkey" FOREIGN KEY ("organization_id", "patient_id") REFERENCES "patients"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rehab_goals" ADD CONSTRAINT "rehab_goals_organization_id_rehab_plan_id_fkey" FOREIGN KEY ("organization_id", "rehab_plan_id") REFERENCES "rehab_plans"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rehab_goals" ADD CONSTRAINT "rehab_goals_organization_id_therapist_id_fkey" FOREIGN KEY ("organization_id", "therapist_id") REFERENCES "therapists"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rehab_plan_templates" ADD CONSTRAINT "rehab_plan_templates_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rehab_plan_templates" ADD CONSTRAINT "rehab_plan_templates_organization_id_created_by_therapist__fkey" FOREIGN KEY ("organization_id", "created_by_therapist_id") REFERENCES "therapists"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rehab_plan_template_items" ADD CONSTRAINT "rehab_plan_template_items_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rehab_plan_template_items" ADD CONSTRAINT "rehab_plan_template_items_organization_id_template_id_fkey" FOREIGN KEY ("organization_id", "template_id") REFERENCES "rehab_plan_templates"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rehab_plan_template_items" ADD CONSTRAINT "rehab_plan_template_items_organization_id_exercise_version_fkey" FOREIGN KEY ("organization_id", "exercise_version_id") REFERENCES "exercise_templates"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ═════════════════════════════════════════════════════════════════════════════
-- RE:MOVE STEP 06 수동 추가 제약 (Prisma 스키마로 표현할 수 없는 CHECK·트리거, 검토 후 추가)
-- - 기존 STEP 03·05 제약은 그대로 둔다. 예외: therapist_invitations_role_chk는 PATIENT 초대 추가를 위해
--   같은 이름으로 다시 정의한다(THERAPIST|PATIENT, ADMIN 초대는 계속 금지).
-- - 이 마이그레이션에서 ADD VALUE로 추가한 enum 값(PAUSED 등)은 같은 트랜잭션에서 enum으로 캐스팅할 수 없으므로
--   CHECK에서는 status::text 로 비교한다.
-- ═════════════════════════════════════════════════════════════════════════════

-- 환자
ALTER TABLE "patients"
  ADD CONSTRAINT "patients_archived_chk" CHECK (("status" = 'ARCHIVED') = ("archived_at" IS NOT NULL)),
  ADD CONSTRAINT "patients_code_format_chk" CHECK ("patient_code" ~ '^[A-Za-z0-9][A-Za-z0-9_-]{1,39}$');

-- 담당 관계: 활성 관계에는 종료 정보가 없어야 한다
ALTER TABLE "care_assignments"
  ADD CONSTRAINT "care_assignments_end_meta_chk" CHECK ("status" = 'ENDED' OR ("ended_by_membership_id" IS NULL AND "end_reason" IS NULL));

-- 초대: PATIENT 초대 추가
ALTER TABLE "therapist_invitations" DROP CONSTRAINT "therapist_invitations_role_chk";
ALTER TABLE "therapist_invitations"
  ADD CONSTRAINT "therapist_invitations_role_chk" CHECK ("role" IN ('THERAPIST', 'PATIENT')),
  ADD CONSTRAINT "therapist_invitations_patient_fields_chk" CHECK (
    ("role" = 'PATIENT' AND "patient_code" IS NOT NULL AND "patient_display_name" IS NOT NULL)
    OR ("role" = 'THERAPIST' AND "patient_code" IS NULL AND "patient_display_name" IS NULL AND "patient_birth_year" IS NULL)
  ),
  ADD CONSTRAINT "therapist_invitations_patient_birth_year_chk" CHECK ("patient_birth_year" IS NULL OR "patient_birth_year" BETWEEN 1900 AND 2100);

-- 운동 콘텐츠
ALTER TABLE "exercises"
  ADD CONSTRAINT "exercises_code_chk" CHECK ("code" ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  ADD CONSTRAINT "exercises_archived_chk" CHECK (("status" = 'ARCHIVED') = ("archived_at" IS NOT NULL)),
  ADD CONSTRAINT "exercises_published_version_chk" CHECK (
    ("latest_published_version" IS NULL OR "latest_published_version" >= 1)
    AND ("status" <> 'PUBLISHED' OR "latest_published_version" IS NOT NULL)
  );

ALTER TABLE "exercise_templates"
  ADD CONSTRAINT "exercise_templates_published_chk" CHECK (("version_status" = 'PUBLISHED') = ("published_at" IS NOT NULL)),
  -- 외부 URL 저장 금지(서버가 외부 미디어를 수집·요청하지 않음)
  ADD CONSTRAINT "exercise_templates_media_reference_chk" CHECK ("media_reference" IS NULL OR "media_reference" !~* '^[a-z][a-z0-9+.-]*:');

-- 재활 계획: 상태별 필수 시각·기간
ALTER TABLE "rehab_plans"
  ADD CONSTRAINT "rehab_plans_revision_chk" CHECK ("revision" >= 0),
  ADD CONSTRAINT "rehab_plans_lifecycle_chk" CHECK (
    ("status"::text NOT IN ('ACTIVE', 'PAUSED', 'COMPLETED') OR ("start_date" IS NOT NULL AND "end_date" IS NOT NULL AND "activated_at" IS NOT NULL))
    AND ("status"::text <> 'PAUSED' OR "paused_at" IS NOT NULL)
    AND ("status"::text <> 'COMPLETED' OR "completed_at" IS NOT NULL)
    AND ("status"::text <> 'CANCELLED' OR "cancelled_at" IS NOT NULL)
  ),
  -- 일정 생성 범위 상한(최대 366일)
  ADD CONSTRAINT "rehab_plans_max_duration_chk" CHECK ("start_date" IS NULL OR "end_date" IS NULL OR "end_date" - "start_date" <= 366);

ALTER TABLE "rehab_plan_items"
  ADD CONSTRAINT "rehab_plan_items_rest_chk" CHECK ("rest_duration_seconds" IS NULL OR "rest_duration_seconds" BETWEEN 0 AND 3600),
  ADD CONSTRAINT "rehab_plan_items_schedule_days_chk" CHECK (
    "schedule_days" IS NOT NULL AND cardinality("schedule_days") BETWEEN 1 AND 7
    AND 1 <= ALL ("schedule_days") AND 7 >= ALL ("schedule_days")
  ),
  ADD CONSTRAINT "rehab_plan_items_target_type_chk" CHECK (
    ("target_type" <> 'REPETITION' OR "target_repetitions" IS NOT NULL)
    AND ("target_type" <> 'DURATION' OR "target_duration_seconds" IS NOT NULL)
  );

ALTER TABLE "rehab_plan_versions"
  ADD CONSTRAINT "rehab_plan_versions_version_chk" CHECK ("version" >= 1),
  ADD CONSTRAINT "rehab_plan_versions_snapshot_object_chk" CHECK (jsonb_typeof("snapshot") = 'object');

-- 운동 일정: 상태와 시각의 일관성
ALTER TABLE "exercise_schedules"
  ADD CONSTRAINT "exercise_schedules_completed_chk" CHECK (("status" IN ('COMPLETED', 'PARTIALLY_COMPLETED')) = ("completed_at" IS NOT NULL)),
  ADD CONSTRAINT "exercise_schedules_skipped_chk" CHECK (("status" = 'SKIPPED') = ("skipped_at" IS NOT NULL)),
  ADD CONSTRAINT "exercise_schedules_cancelled_chk" CHECK (("status" = 'CANCELLED') = ("cancelled_at" IS NOT NULL)),
  ADD CONSTRAINT "exercise_schedules_timezone_chk" CHECK ("timezone" <> '');

-- 운동 세션
ALTER TABLE "exercise_sessions"
  ADD CONSTRAINT "exercise_sessions_ended_chk" CHECK (("status" = 'IN_PROGRESS') = ("ended_at" IS NULL)),
  ADD CONSTRAINT "exercise_sessions_period_chk" CHECK ("ended_at" IS NULL OR "ended_at" >= "started_at"),
  ADD CONSTRAINT "exercise_sessions_client_request_chk" CHECK (length("client_request_id") >= 8);

-- 수행 기록: 음수·비정상 값 금지(계획 항목 범위와 동일)
ALTER TABLE "exercise_performances"
  ADD CONSTRAINT "exercise_performances_values_chk" CHECK (
    ("completed_sets" IS NULL OR "completed_sets" BETWEEN 0 AND 50)
    AND ("completed_repetitions" IS NULL OR "completed_repetitions" BETWEEN 0 AND 1000)
    AND ("duration_seconds" IS NULL OR "duration_seconds" BETWEEN 0 AND 7200)
  ),
  ADD CONSTRAINT "exercise_performances_snapshot_chk" CHECK (
    ("target_sets_snapshot" IS NULL OR "target_sets_snapshot" BETWEEN 1 AND 50)
    AND ("target_repetitions_snapshot" IS NULL OR "target_repetitions_snapshot" BETWEEN 1 AND 1000)
    AND ("target_duration_seconds_snapshot" IS NULL OR "target_duration_seconds_snapshot" BETWEEN 1 AND 7200)
  );

-- 자기보고: 점수 범위, 최소 한 항목 입력, 확인 정보 쌍
ALTER TABLE "patient_check_ins"
  ADD CONSTRAINT "patient_check_ins_discomfort_chk" CHECK ("discomfort_score" IS NULL OR "discomfort_score" BETWEEN 0 AND 10),
  ADD CONSTRAINT "patient_check_ins_difficulty_chk" CHECK ("perceived_difficulty" IS NULL OR "perceived_difficulty" BETWEEN 1 AND 5),
  ADD CONSTRAINT "patient_check_ins_not_empty_chk" CHECK ("discomfort_score" IS NOT NULL OR "perceived_difficulty" IS NOT NULL OR "condition_note" IS NOT NULL),
  ADD CONSTRAINT "patient_check_ins_ack_pair_chk" CHECK (("acknowledged_at" IS NULL) = ("acknowledged_by_therapist_id" IS NULL));

-- 피드백: 내부 기록은 공개할 수 없다
ALTER TABLE "therapist_feedback"
  ADD CONSTRAINT "therapist_feedback_published_chk" CHECK (("status" = 'PUBLISHED') = ("published_at" IS NOT NULL)),
  ADD CONSTRAINT "therapist_feedback_internal_unpublished_chk" CHECK (NOT ("visibility" = 'INTERNAL' AND "status" = 'PUBLISHED')),
  ADD CONSTRAINT "therapist_feedback_content_chk" CHECK (btrim("content") <> '');

-- 치료사 평가
ALTER TABLE "clinical_assessments"
  ADD CONSTRAINT "clinical_assessments_finalized_chk" CHECK (("status" IN ('FINALIZED', 'SUPERSEDED')) = ("finalized_at" IS NOT NULL)),
  ADD CONSTRAINT "clinical_assessments_version_chk" CHECK (
    ("supersedes_id" IS NULL AND "version" = 1) OR ("supersedes_id" IS NOT NULL AND "version" > 1)
  ),
  ADD CONSTRAINT "clinical_assessments_no_self_chk" CHECK ("supersedes_id" IS NULL OR "supersedes_id" <> "id");

-- 재활 목표
ALTER TABLE "rehab_goals"
  ADD CONSTRAINT "rehab_goals_achieved_chk" CHECK (("status" = 'ACHIEVED') = ("achieved_at" IS NOT NULL)),
  ADD CONSTRAINT "rehab_goals_title_chk" CHECK (btrim("title") <> '');

-- 템플릿
ALTER TABLE "rehab_plan_templates"
  ADD CONSTRAINT "rehab_plan_templates_archived_chk" CHECK (("status" = 'ARCHIVED') = ("archived_at" IS NOT NULL)),
  ADD CONSTRAINT "rehab_plan_templates_duration_chk" CHECK ("default_duration_days" IS NULL OR "default_duration_days" BETWEEN 1 AND 366);

ALTER TABLE "rehab_plan_template_items"
  ADD CONSTRAINT "rehab_plan_template_items_sort_order_chk" CHECK ("sort_order" >= 0),
  ADD CONSTRAINT "rehab_plan_template_items_targets_chk" CHECK (
    ("target_sets" IS NULL OR "target_sets" BETWEEN 1 AND 50)
    AND ("target_repetitions" IS NULL OR "target_repetitions" BETWEEN 1 AND 1000)
    AND ("target_duration_seconds" IS NULL OR "target_duration_seconds" BETWEEN 1 AND 7200)
    AND ("rest_duration_seconds" IS NULL OR "rest_duration_seconds" BETWEEN 0 AND 3600)
    AND ("target_type" <> 'REPETITION' OR "target_repetitions" IS NOT NULL)
    AND ("target_type" <> 'DURATION' OR "target_duration_seconds" IS NOT NULL)
  ),
  ADD CONSTRAINT "rehab_plan_template_items_schedule_days_chk" CHECK (
    "schedule_days" IS NOT NULL AND cardinality("schedule_days") BETWEEN 1 AND 7
    AND 1 <= ALL ("schedule_days") AND 7 >= ALL ("schedule_days")
  );

-- ═════════════════════════════════════════════════════════════════════════════
-- 트리거 (서비스 계층 검증과 별개로 DB에서 한 번 더 보장 — 오류 메시지는 REMOVE_ 접두 코드)
-- ═════════════════════════════════════════════════════════════════════════════

-- 재활 계획 상태 전이(RehabPlanStatePolicy와 동일 규칙). SUPERSEDED는 STEP 03 행 버전 방식 호환용.
CREATE FUNCTION remove_rehab_plan_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT (
      (OLD.status::text = 'DRAFT'  AND NEW.status::text IN ('ACTIVE', 'CANCELLED')) OR
      (OLD.status::text = 'ACTIVE' AND NEW.status::text IN ('PAUSED', 'COMPLETED', 'CANCELLED', 'SUPERSEDED')) OR
      (OLD.status::text = 'PAUSED' AND NEW.status::text IN ('ACTIVE', 'COMPLETED', 'CANCELLED'))
    ) THEN
      RAISE EXCEPTION 'REMOVE_INVALID_STATE_TRANSITION: rehab_plans % -> %', OLD.status, NEW.status
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "rehab_plans_transition_guard"
  BEFORE UPDATE OF status ON "rehab_plans"
  FOR EACH ROW EXECUTE FUNCTION remove_rehab_plan_transition();

-- 운동 세션 상태 전이: IN_PROGRESS → COMPLETED|ABORTED, 종료 상태 변경 불가
CREATE FUNCTION remove_exercise_session_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'IN_PROGRESS' THEN
    RAISE EXCEPTION 'REMOVE_SESSION_CLOSED: exercise_sessions %', OLD.status USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status NOT IN ('COMPLETED', 'ABORTED') THEN
    RAISE EXCEPTION 'REMOVE_INVALID_STATE_TRANSITION: exercise_sessions % -> %', OLD.status, NEW.status USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "exercise_sessions_transition_guard"
  BEFORE UPDATE ON "exercise_sessions"
  FOR EACH ROW EXECUTE FUNCTION remove_exercise_session_transition();

-- 수행 기록: 진행 중 세션에서만 수정·삭제 가능(종료된 세션의 과거 기록 보호)
CREATE FUNCTION remove_exercise_performance_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s exercise_session_status;
BEGIN
  SELECT status INTO s FROM exercise_sessions WHERE id = OLD.exercise_session_id;
  IF s IS DISTINCT FROM 'IN_PROGRESS' THEN
    RAISE EXCEPTION 'REMOVE_PERFORMANCE_IMMUTABLE: session %', s USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF (NEW.exercise_session_id, NEW.rehab_plan_item_id, NEW.exercise_version_id, NEW.target_type_snapshot,
      NEW.target_sets_snapshot, NEW.target_repetitions_snapshot, NEW.target_duration_seconds_snapshot, NEW.source)
     IS DISTINCT FROM
     (OLD.exercise_session_id, OLD.rehab_plan_item_id, OLD.exercise_version_id, OLD.target_type_snapshot,
      OLD.target_sets_snapshot, OLD.target_repetitions_snapshot, OLD.target_duration_seconds_snapshot, OLD.source) THEN
    RAISE EXCEPTION 'REMOVE_PERFORMANCE_IMMUTABLE: snapshot fields' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "exercise_performances_guard"
  BEFORE UPDATE OR DELETE ON "exercise_performances"
  FOR EACH ROW EXECUTE FUNCTION remove_exercise_performance_guard();

-- 계획 버전 스냅샷: append-only
CREATE FUNCTION remove_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'REMOVE_APPEND_ONLY: % on %', TG_OP, TG_TABLE_NAME USING ERRCODE = 'check_violation';
END $$;

CREATE TRIGGER "rehab_plan_versions_append_only"
  BEFORE UPDATE OR DELETE ON "rehab_plan_versions"
  FOR EACH ROW EXECUTE FUNCTION remove_append_only();

-- 발행된 운동 버전: 내용 변경·삭제 불가(is_active 토글만 허용)
CREATE FUNCTION remove_exercise_version_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.version_status = 'PUBLISHED' THEN
    IF TG_OP = 'DELETE' THEN
      RAISE EXCEPTION 'REMOVE_PUBLISHED_EXERCISE_IMMUTABLE: delete' USING ERRCODE = 'check_violation';
    END IF;
    IF (NEW.exercise_id, NEW.exercise_code, NEW.version, NEW.name, NEW.description, NEW.category, NEW.analysis_type,
        NEW.required_landmarks, NEW.analysis_config, NEW.instructions, NEW.precautions, NEW.media_reference,
        NEW.version_status, NEW.published_at, NEW.reference_media_id)
       IS DISTINCT FROM
       (OLD.exercise_id, OLD.exercise_code, OLD.version, OLD.name, OLD.description, OLD.category, OLD.analysis_type,
        OLD.required_landmarks, OLD.analysis_config, OLD.instructions, OLD.precautions, OLD.media_reference,
        OLD.version_status, OLD.published_at, OLD.reference_media_id) THEN
      RAISE EXCEPTION 'REMOVE_PUBLISHED_EXERCISE_IMMUTABLE: update' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "exercise_templates_published_guard"
  BEFORE UPDATE OR DELETE ON "exercise_templates"
  FOR EACH ROW EXECUTE FUNCTION remove_exercise_version_guard();

-- 완료된 치료사 평가: 내용 변경 불가, FINALIZED → SUPERSEDED만 허용, 삭제 불가
CREATE FUNCTION remove_clinical_assessment_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'DRAFT' THEN
      RAISE EXCEPTION 'REMOVE_FINALIZED_ASSESSMENT_IMMUTABLE: delete' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status = 'SUPERSEDED' THEN
    RAISE EXCEPTION 'REMOVE_FINALIZED_ASSESSMENT_IMMUTABLE: superseded' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'FINALIZED' THEN
    IF NEW.status NOT IN ('FINALIZED', 'SUPERSEDED')
       OR (NEW.patient_id, NEW.therapist_id, NEW.assessment_type, NEW.assessed_at, NEW.patient_reported_complaint,
           NEW.observed_movement, NEW.functional_goal, NEW.therapist_note, NEW.visibility, NEW.version,
           NEW.supersedes_id, NEW.finalized_at, NEW.revision)
          IS DISTINCT FROM
          (OLD.patient_id, OLD.therapist_id, OLD.assessment_type, OLD.assessed_at, OLD.patient_reported_complaint,
           OLD.observed_movement, OLD.functional_goal, OLD.therapist_note, OLD.visibility, OLD.version,
           OLD.supersedes_id, OLD.finalized_at, OLD.revision) THEN
      RAISE EXCEPTION 'REMOVE_FINALIZED_ASSESSMENT_IMMUTABLE: update' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "clinical_assessments_guard"
  BEFORE UPDATE OR DELETE ON "clinical_assessments"
  FOR EACH ROW EXECUTE FUNCTION remove_clinical_assessment_guard();

-- 공개된 피드백: 수정·삭제 불가
CREATE FUNCTION remove_feedback_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'PUBLISHED' THEN
    RAISE EXCEPTION 'REMOVE_PUBLISHED_FEEDBACK_IMMUTABLE: %', TG_OP USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "therapist_feedback_guard"
  BEFORE UPDATE OR DELETE ON "therapist_feedback"
  FOR EACH ROW EXECUTE FUNCTION remove_feedback_guard();
