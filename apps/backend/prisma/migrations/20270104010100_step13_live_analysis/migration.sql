-- STEP 13: 실시간 분석 세션·중요 이벤트. 프레임 단위 좌표·각도는 저장하지 않는다.
-- CreateEnum
CREATE TYPE "live_analysis_session_status" AS ENUM ('CREATED', 'ACTIVE', 'FINALIZING', 'COMPLETED', 'FAILED', 'EXPIRED', 'CANCELLED', 'CONSENT_REVOKED');

-- CreateTable
CREATE TABLE "live_analysis_sessions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "motion_session_id" UUID NOT NULL,
    "created_by_membership_id" UUID NOT NULL,
    "status" "live_analysis_session_status" NOT NULL DEFAULT 'CREATED',
    "exercise_type" VARCHAR(40) NOT NULL,
    "analyzed_body_side" VARCHAR(8) NOT NULL,
    "capture_view" VARCHAR(16) NOT NULL,
    "analysis_definition_id" UUID NOT NULL,
    "definition_version" VARCHAR(40) NOT NULL,
    "definition_hash" CHAR(64) NOT NULL,
    "engine_version" VARCHAR(20) NOT NULL,
    "session_generation" INTEGER NOT NULL DEFAULT 1,
    "therapist_monitoring_allowed" BOOLEAN NOT NULL DEFAULT false,
    "provisional_summary" JSONB,
    "final_ai_job_id" UUID,
    "started_at" TIMESTAMPTZ(3),
    "ended_at" TIMESTAMPTZ(3),
    "last_activity_at" TIMESTAMPTZ(3),
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "failure_reason" VARCHAR(64),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "live_analysis_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "live_session_events" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "live_session_id" UUID NOT NULL,
    "event_type" VARCHAR(40) NOT NULL,
    "session_generation" INTEGER NOT NULL,
    "actor_membership_id" UUID,
    "metadata" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "live_session_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "live_analysis_sessions_organization_id_patient_id_created_a_idx" ON "live_analysis_sessions"("organization_id", "patient_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "live_analysis_sessions_status_expires_at_idx" ON "live_analysis_sessions"("status", "expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "live_analysis_sessions_organization_id_id_key" ON "live_analysis_sessions"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "live_analysis_sessions_organization_id_motion_session_id_key" ON "live_analysis_sessions"("organization_id", "motion_session_id");

-- CreateIndex
CREATE INDEX "live_session_events_organization_id_live_session_id_created_idx" ON "live_session_events"("organization_id", "live_session_id", "created_at");

-- AddForeignKey
ALTER TABLE "live_analysis_sessions" ADD CONSTRAINT "live_analysis_sessions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "live_analysis_sessions" ADD CONSTRAINT "live_analysis_sessions_organization_id_patient_id_fkey" FOREIGN KEY ("organization_id", "patient_id") REFERENCES "patients"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "live_analysis_sessions" ADD CONSTRAINT "live_analysis_sessions_organization_id_motion_session_id_fkey" FOREIGN KEY ("organization_id", "motion_session_id") REFERENCES "motion_sessions"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "live_analysis_sessions" ADD CONSTRAINT "live_analysis_sessions_created_by_membership_id_fkey" FOREIGN KEY ("created_by_membership_id") REFERENCES "memberships"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "live_session_events" ADD CONSTRAINT "live_session_events_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "live_session_events" ADD CONSTRAINT "live_session_events_organization_id_live_session_id_fkey" FOREIGN KEY ("organization_id", "live_session_id") REFERENCES "live_analysis_sessions"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;


-- 무결성: 측면·세대·종료 시각
ALTER TABLE "live_analysis_sessions" ADD CONSTRAINT "live_analysis_sessions_side_check" CHECK ("analyzed_body_side" IN ('LEFT', 'RIGHT'));
ALTER TABLE "live_analysis_sessions" ADD CONSTRAINT "live_analysis_sessions_generation_check" CHECK ("session_generation" >= 1);
ALTER TABLE "live_session_events" ADD CONSTRAINT "live_session_events_generation_check" CHECK ("session_generation" >= 1);
