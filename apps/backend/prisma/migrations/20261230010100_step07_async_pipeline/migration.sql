-- STEP 07 (2/2): FastAPI AI Server 비동기 추론 파이프라인
-- - ai_jobs: 상태 확장(PENDING/RETRYING/CANCEL_REQUESTED), fencing(current_attempt_id), 임대(lease), Idempotency 입력 해시
-- - analysis_results: 작업당 하나·변경 불가, 합성 결과/모델 미실행 결과 규칙을 CHECK로 강제
-- - outbox_events: Transactional Outbox
-- - media_assets: 업로드 수명주기(PENDING_UPLOAD → READY | REJECTED → DELETE_PENDING → DELETED)
-- 기존 행은 삭제하지 않고 백필한다.

-- DropIndex
DROP INDEX "ai_jobs_one_active_per_assessment_key";

-- DropIndex
DROP INDEX "ai_jobs_one_active_per_consultation_key";

-- DropIndex
DROP INDEX "ai_jobs_one_active_per_knowledge_document_key";

-- DropIndex
DROP INDEX "ai_jobs_one_active_per_motion_session_key";

-- DropIndex
DROP INDEX "ai_jobs_one_active_per_report_key";

-- AlterTable
ALTER TABLE "ai_executions" ADD COLUMN     "finished_at" TIMESTAMPTZ(3),
ADD COLUMN     "retryable" BOOLEAN,
ADD COLUMN     "started_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "ai_jobs" ADD COLUMN     "cancel_requested_at" TIMESTAMPTZ(3),
ADD COLUMN     "cancelled_at" TIMESTAMPTZ(3),
ADD COLUMN     "current_attempt_id" UUID,
ADD COLUMN     "input_file_id" UUID,
ADD COLUMN     "input_payload" JSONB,
ADD COLUMN     "lease_expires_at" TIMESTAMPTZ(3),
ADD COLUMN     "max_attempts" INTEGER NOT NULL DEFAULT 3,
ADD COLUMN     "payload_hash" CHAR(64),
ADD COLUMN     "queued_at" TIMESTAMPTZ(3),
ADD COLUMN     "requested_by_membership_id" UUID;

-- AlterTable
ALTER TABLE "media_assets" ADD COLUMN     "original_file_name" VARCHAR(255),
ADD COLUMN     "purpose" "media_purpose" NOT NULL DEFAULT 'EXERCISE_MEDIA',
ADD COLUMN     "rejection_reason" VARCHAR(64),
ADD COLUMN     "staging_key" VARCHAR(1024),
ADD COLUMN     "status" "media_asset_status" NOT NULL DEFAULT 'READY',
ADD COLUMN     "storage_provider" VARCHAR(20) NOT NULL DEFAULT 's3',
ADD COLUMN     "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "upload_expires_at" TIMESTAMPTZ(3),
ADD COLUMN     "uploaded_by_membership_id" UUID,
ADD COLUMN     "verified_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "analysis_results" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "ai_job_id" UUID NOT NULL,
    "execution_id" UUID NOT NULL,
    "patient_id" UUID,
    "analysis_type" "ai_job_type" NOT NULL,
    "result_source" "analysis_result_source" NOT NULL,
    "engine_name" VARCHAR(80) NOT NULL,
    "engine_version" VARCHAR(40) NOT NULL,
    "engine_kind" VARCHAR(20) NOT NULL,
    "model_name" VARCHAR(120),
    "model_version" VARCHAR(60),
    "contract_version" VARCHAR(10) NOT NULL,
    "metrics" JSONB NOT NULL,
    "quality_flags" JSONB NOT NULL,
    "warnings" JSONB NOT NULL,
    "processing_ms" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "analysis_results_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outbox_events" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "aggregate_type" VARCHAR(40) NOT NULL,
    "aggregate_id" UUID NOT NULL,
    "event_type" VARCHAR(60) NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "outbox_status" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "available_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_error_code" VARCHAR(64),
    "published_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "analysis_results_organization_id_patient_id_created_at_idx" ON "analysis_results"("organization_id", "patient_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "analysis_results_organization_id_ai_job_id_key" ON "analysis_results"("organization_id", "ai_job_id");

-- CreateIndex
CREATE UNIQUE INDEX "analysis_results_organization_id_execution_id_key" ON "analysis_results"("organization_id", "execution_id");

-- CreateIndex
CREATE INDEX "outbox_events_status_available_at_idx" ON "outbox_events"("status", "available_at");

-- CreateIndex
CREATE INDEX "outbox_events_aggregate_type_aggregate_id_idx" ON "outbox_events"("aggregate_type", "aggregate_id");

-- CreateIndex
CREATE UNIQUE INDEX "ai_executions_organization_id_id_key" ON "ai_executions"("organization_id", "id");

-- CreateIndex
CREATE INDEX "ai_jobs_status_lease_expires_at_idx" ON "ai_jobs"("status", "lease_expires_at");

-- CreateIndex
CREATE INDEX "ai_jobs_organization_id_requested_by_user_id_created_at_idx" ON "ai_jobs"("organization_id", "requested_by_user_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "ai_jobs_one_active_per_assessment_key" ON "ai_jobs"("job_type", "assessment_id") WHERE (status = ANY (ARRAY['QUEUED'::ai_job_status, 'RUNNING'::ai_job_status, 'PENDING'::ai_job_status, 'RETRYING'::ai_job_status, 'CANCEL_REQUESTED'::ai_job_status]));

-- CreateIndex
CREATE UNIQUE INDEX "ai_jobs_one_active_per_motion_session_key" ON "ai_jobs"("job_type", "motion_session_id") WHERE (status = ANY (ARRAY['QUEUED'::ai_job_status, 'RUNNING'::ai_job_status, 'PENDING'::ai_job_status, 'RETRYING'::ai_job_status, 'CANCEL_REQUESTED'::ai_job_status]));

-- CreateIndex
CREATE UNIQUE INDEX "ai_jobs_one_active_per_consultation_key" ON "ai_jobs"("job_type", "consultation_id") WHERE (status = ANY (ARRAY['QUEUED'::ai_job_status, 'RUNNING'::ai_job_status, 'PENDING'::ai_job_status, 'RETRYING'::ai_job_status, 'CANCEL_REQUESTED'::ai_job_status]));

-- CreateIndex
CREATE UNIQUE INDEX "ai_jobs_one_active_per_knowledge_document_key" ON "ai_jobs"("job_type", "knowledge_document_id") WHERE (status = ANY (ARRAY['QUEUED'::ai_job_status, 'RUNNING'::ai_job_status, 'PENDING'::ai_job_status, 'RETRYING'::ai_job_status, 'CANCEL_REQUESTED'::ai_job_status]));

-- CreateIndex
CREATE UNIQUE INDEX "ai_jobs_one_active_per_report_key" ON "ai_jobs"("job_type", "report_id") WHERE (status = ANY (ARRAY['QUEUED'::ai_job_status, 'RUNNING'::ai_job_status, 'PENDING'::ai_job_status, 'RETRYING'::ai_job_status, 'CANCEL_REQUESTED'::ai_job_status]));

-- CreateIndex
CREATE INDEX "media_assets_status_upload_expires_at_idx" ON "media_assets"("status", "upload_expires_at");

-- AddForeignKey
ALTER TABLE "ai_jobs" ADD CONSTRAINT "ai_jobs_organization_id_input_file_id_fkey" FOREIGN KEY ("organization_id", "input_file_id") REFERENCES "media_assets"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "analysis_results" ADD CONSTRAINT "analysis_results_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "analysis_results" ADD CONSTRAINT "analysis_results_organization_id_ai_job_id_fkey" FOREIGN KEY ("organization_id", "ai_job_id") REFERENCES "ai_jobs"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "analysis_results" ADD CONSTRAINT "analysis_results_organization_id_execution_id_fkey" FOREIGN KEY ("organization_id", "execution_id") REFERENCES "ai_executions"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "analysis_results" ADD CONSTRAINT "analysis_results_organization_id_patient_id_fkey" FOREIGN KEY ("organization_id", "patient_id") REFERENCES "patients"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outbox_events" ADD CONSTRAINT "outbox_events_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ═════════════════════════════════════════════════════════════════════════════
-- 백필 (기존 데이터 보존)
-- ═════════════════════════════════════════════════════════════════════════════

-- 기존 파일 행: 이미 저장된 객체이므로 READY. 삭제 기록이 있으면 DELETED. 용도는 media_type에서 유추한다.
UPDATE "media_assets" SET "status" = 'DELETED' WHERE "deleted_at" IS NOT NULL;
UPDATE "media_assets" SET "purpose" = CASE "media_type"
    WHEN 'AUDIO' THEN 'AUDIO_RECORDING'::media_purpose
    WHEN 'DOCUMENT' THEN 'RAG_DOCUMENT'::media_purpose
    WHEN 'REPORT_PDF' THEN 'REPORT'::media_purpose
    ELSE 'EXERCISE_MEDIA'::media_purpose
  END;

-- 기존 취소 작업: 취소 시각 기록
UPDATE "ai_jobs" SET "cancelled_at" = COALESCE("finished_at", "updated_at") WHERE "status" = 'CANCELLED' AND "cancelled_at" IS NULL;

-- ═════════════════════════════════════════════════════════════════════════════
-- CHECK 제약
-- ═════════════════════════════════════════════════════════════════════════════

-- PIPELINE_CHECK는 대상·환자가 없는 개발·테스트 작업이다. 그 외 작업 유형은 기존 규칙(대상 FK 정확히 하나)을 유지한다.
ALTER TABLE "ai_jobs" DROP CONSTRAINT "ai_jobs_single_target_chk";
ALTER TABLE "ai_jobs" DROP CONSTRAINT "ai_jobs_target_matches_type_chk";
ALTER TABLE "ai_jobs"
  ADD CONSTRAINT "ai_jobs_single_target_chk" CHECK (
    CASE WHEN job_type = 'PIPELINE_CHECK'
      THEN num_nonnulls(assessment_id, motion_session_id, consultation_id, knowledge_document_id, report_id) = 0
           AND patient_id IS NULL
      ELSE num_nonnulls(assessment_id, motion_session_id, consultation_id, knowledge_document_id, report_id) = 1
    END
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
      WHEN 'PIPELINE_CHECK'     THEN TRUE
    END
  ),
  ADD CONSTRAINT "ai_jobs_max_attempts_chk" CHECK (max_attempts BETWEEN 1 AND 10),
  ADD CONSTRAINT "ai_jobs_attempts_within_max_chk" CHECK (attempts <= max_attempts),
  ADD CONSTRAINT "ai_jobs_payload_hash_chk" CHECK (payload_hash IS NULL OR payload_hash ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "ai_jobs_input_payload_object_chk" CHECK (input_payload IS NULL OR jsonb_typeof(input_payload) = 'object'),
  -- 입력 payload에 개인정보·인증 정보 키를 두지 않는다(방어적 제약)
  ADD CONSTRAINT "ai_jobs_input_payload_no_pii_chk" CHECK (
    input_payload IS NULL OR NOT (input_payload ?| ARRAY['name', 'patientName', 'email', 'phone', 'password', 'accessToken', 'refreshToken', 'token', 'authorization', 'cookie'])
  ),
  ADD CONSTRAINT "ai_jobs_cancel_requested_chk" CHECK (status::text <> 'CANCEL_REQUESTED' OR cancel_requested_at IS NOT NULL),
  ADD CONSTRAINT "ai_jobs_cancelled_chk" CHECK (status::text <> 'CANCELLED' OR cancelled_at IS NOT NULL),
  ADD CONSTRAINT "ai_jobs_lease_chk" CHECK (lease_expires_at IS NULL OR status::text IN ('RUNNING', 'CANCEL_REQUESTED'));

ALTER TABLE "ai_executions"
  ADD CONSTRAINT "ai_executions_period_chk" CHECK (finished_at IS NULL OR started_at IS NULL OR finished_at >= started_at);

ALTER TABLE "analysis_results"
  ADD CONSTRAINT "analysis_results_engine_kind_chk" CHECK (engine_kind IN ('NUMERIC_CHECK', 'AI_MODEL')),
  -- 학습 모델을 실행하지 않은 결과에는 모델 이름·버전이 없다
  ADD CONSTRAINT "analysis_results_numeric_no_model_chk" CHECK (
    engine_kind <> 'NUMERIC_CHECK' OR (model_name IS NULL AND model_version IS NULL)
  ),
  -- 합성 테스트 결과는 환자와 연결하지 않으며, PIPELINE_CHECK 결과는 항상 합성 테스트 결과다
  ADD CONSTRAINT "analysis_results_synthetic_no_patient_chk" CHECK (result_source <> 'SYNTHETIC_TEST' OR patient_id IS NULL),
  ADD CONSTRAINT "analysis_results_pipeline_check_synthetic_chk" CHECK (
    (analysis_type = 'PIPELINE_CHECK') = (result_source = 'SYNTHETIC_TEST')
  ),
  ADD CONSTRAINT "analysis_results_metrics_array_chk" CHECK (jsonb_typeof(metrics) = 'array'),
  ADD CONSTRAINT "analysis_results_flags_array_chk" CHECK (jsonb_typeof(quality_flags) = 'array' AND jsonb_typeof(warnings) = 'array'),
  ADD CONSTRAINT "analysis_results_processing_chk" CHECK (processing_ms >= 0),
  ADD CONSTRAINT "analysis_results_contract_version_chk" CHECK (contract_version ~ '^[0-9]+\.[0-9]+$');

ALTER TABLE "outbox_events"
  ADD CONSTRAINT "outbox_events_payload_object_chk" CHECK (jsonb_typeof(payload) = 'object'),
  ADD CONSTRAINT "outbox_events_payload_no_pii_chk" CHECK (
    NOT (payload ?| ARRAY['name', 'patientName', 'email', 'phone', 'password', 'accessToken', 'refreshToken', 'token', 'authorization', 'cookie'])
  ),
  ADD CONSTRAINT "outbox_events_attempts_chk" CHECK (attempts >= 0),
  ADD CONSTRAINT "outbox_events_published_chk" CHECK (status <> 'PUBLISHED' OR published_at IS NOT NULL);

ALTER TABLE "media_assets"
  ADD CONSTRAINT "media_assets_pending_upload_chk" CHECK (
    status <> 'PENDING_UPLOAD' OR (staging_key IS NOT NULL AND upload_expires_at IS NOT NULL)
  ),
  ADD CONSTRAINT "media_assets_deleted_chk" CHECK (status <> 'DELETED' OR deleted_at IS NOT NULL),
  ADD CONSTRAINT "media_assets_storage_provider_chk" CHECK (storage_provider IN ('s3')),
  -- 표시용 파일명에 경로 구분자·제어 문자를 허용하지 않는다
  ADD CONSTRAINT "media_assets_original_file_name_chk" CHECK (
    original_file_name IS NULL OR (original_file_name !~ '[/\\]' AND original_file_name !~ '[[:cntrl:]]' AND length(original_file_name) > 0)
  );

-- ═════════════════════════════════════════════════════════════════════════════
-- 트리거
-- ═════════════════════════════════════════════════════════════════════════════

-- AI 작업 상태 전이 (STEP 07 확장)
--   PENDING          → QUEUED | CANCELLED | FAILED
--   QUEUED           → RUNNING | CANCELLED | FAILED
--   RUNNING          → SUCCEEDED | FAILED | RETRYING | CANCEL_REQUESTED
--   RETRYING         → RUNNING | CANCELLED | FAILED
--   CANCEL_REQUESTED → CANCELLED
--   FAILED           → QUEUED (STEP 03 수동 재시도 호환)
--   SUCCEEDED, CANCELLED: 종료(변경 불가)
CREATE OR REPLACE FUNCTION remove_ai_job_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT (
      (OLD.status = 'PENDING'          AND NEW.status IN ('QUEUED', 'CANCELLED', 'FAILED')) OR
      (OLD.status = 'QUEUED'           AND NEW.status IN ('RUNNING', 'CANCELLED', 'FAILED')) OR
      (OLD.status = 'RUNNING'          AND NEW.status IN ('SUCCEEDED', 'FAILED', 'RETRYING', 'CANCEL_REQUESTED')) OR
      (OLD.status = 'RETRYING'         AND NEW.status IN ('RUNNING', 'CANCELLED', 'FAILED')) OR
      (OLD.status = 'CANCEL_REQUESTED' AND NEW.status = 'CANCELLED') OR
      (OLD.status = 'FAILED'           AND NEW.status = 'QUEUED')
    ) THEN
      RAISE EXCEPTION 'REMOVE_INVALID_STATE_TRANSITION: ai_jobs % -> %', OLD.status, NEW.status
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- 분석 결과는 저장 후 변경할 수 없다(삭제는 작업 삭제 CASCADE로만)
CREATE FUNCTION remove_analysis_result_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'REMOVE_IMMUTABLE_RECORD: analysis_results cannot be updated'
    USING ERRCODE = 'check_violation';
END $$;

CREATE TRIGGER "analysis_results_immutable_guard"
  BEFORE UPDATE ON "analysis_results"
  FOR EACH ROW EXECUTE FUNCTION remove_analysis_result_immutable();
