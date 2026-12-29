-- STEP 08 (2/2): 실시간 Pose 기록(POSE_CAPTURE)과 서버 Pose 진단 추론
-- - motion_sessions: 기존 운동 분석 세션 테이블을 비파괴 확장(session_kind로 구분, 기존 행은 EXERCISE_ANALYSIS)
-- - motion_series_artifacts: 좌표 배치(chunk) 메타데이터(순번·batchId·내용 해시·시간 범위)
-- - server_pose_results: 서버 모델이 허가된 테스트 이미지에 실제로 추론한 결과(환자 미연결)
-- - ai_jobs: POSE_ESTIMATION 작업은 대상·환자 없이 입력 파일만(개발·테스트 전용)

-- AlterTable
ALTER TABLE "motion_series_artifacts" ADD COLUMN     "batch_id" UUID,
ADD COLUMN     "byte_size" INTEGER,
ADD COLUMN     "first_timestamp_ms" DOUBLE PRECISION,
ADD COLUMN     "inference_source" VARCHAR(20),
ADD COLUMN     "last_timestamp_ms" DOUBLE PRECISION,
ADD COLUMN     "payload_hash" CHAR(64),
ADD COLUMN     "raw_byte_size" INTEGER,
ADD COLUMN     "segment_index" INTEGER,
ADD COLUMN     "sequence_number" INTEGER;

-- AlterTable
ALTER TABLE "motion_sessions" ADD COLUMN     "capture_mode" VARCHAR(20),
ADD COLUMN     "client_stats" JSONB,
ADD COLUMN     "coordinate_schema_version" VARCHAR(10),
ADD COLUMN     "delegate" VARCHAR(8),
ADD COLUMN     "execution_path" VARCHAR(16),
ADD COLUMN     "expires_at" TIMESTAMPTZ(3),
ADD COLUMN     "failure_reason" VARCHAR(64),
ADD COLUMN     "inference_source" VARCHAR(20),
ADD COLUMN     "last_activity_at" TIMESTAMPTZ(3),
ADD COLUMN     "last_sequence_number" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "model_checksum" CHAR(64),
ADD COLUMN     "model_file_version" VARCHAR(40),
ADD COLUMN     "model_name" VARCHAR(80),
ADD COLUMN     "model_variant" VARCHAR(10),
ADD COLUMN     "quality_summary" JSONB,
ADD COLUMN     "requested_by_membership_id" UUID,
ADD COLUMN     "sdk_version" VARCHAR(40),
ADD COLUMN     "session_kind" VARCHAR(24) NOT NULL DEFAULT 'EXERCISE_ANALYSIS',
ADD COLUMN     "stored_batch_count" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "stored_frame_count" INTEGER NOT NULL DEFAULT 0,
ALTER COLUMN "exercise_template_id" DROP NOT NULL;

-- CreateTable
CREATE TABLE "server_pose_results" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "ai_job_id" UUID NOT NULL,
    "execution_id" UUID NOT NULL,
    "schema_version" VARCHAR(10) NOT NULL,
    "model_name" VARCHAR(80) NOT NULL,
    "model_variant" VARCHAR(10) NOT NULL,
    "model_file_version" VARCHAR(40) NOT NULL,
    "model_checksum" CHAR(64) NOT NULL,
    "sdk_version" VARCHAR(40) NOT NULL,
    "device" VARCHAR(20) NOT NULL,
    "frame_width" INTEGER NOT NULL,
    "frame_height" INTEGER NOT NULL,
    "detected_pose_count" INTEGER NOT NULL,
    "normalized_landmarks" JSONB,
    "world_landmarks" JSONB,
    "quality_flags" JSONB NOT NULL,
    "inference_duration_ms" INTEGER NOT NULL,
    "total_processing_duration_ms" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "server_pose_results_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "server_pose_results_organization_id_ai_job_id_key" ON "server_pose_results"("organization_id", "ai_job_id");

-- CreateIndex
CREATE UNIQUE INDEX "server_pose_results_organization_id_execution_id_key" ON "server_pose_results"("organization_id", "execution_id");

-- CreateIndex
CREATE UNIQUE INDEX "motion_series_artifacts_motion_session_id_sequence_number_key" ON "motion_series_artifacts"("motion_session_id", "sequence_number");

-- CreateIndex
CREATE UNIQUE INDEX "motion_series_artifacts_motion_session_id_batch_id_key" ON "motion_series_artifacts"("motion_session_id", "batch_id");

-- CreateIndex
CREATE INDEX "motion_sessions_session_kind_status_expires_at_idx" ON "motion_sessions"("session_kind", "status", "expires_at");

-- CreateIndex
CREATE INDEX "motion_sessions_organization_id_requested_by_membership_id__idx" ON "motion_sessions"("organization_id", "requested_by_membership_id", "status");

-- AddForeignKey
ALTER TABLE "server_pose_results" ADD CONSTRAINT "server_pose_results_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "server_pose_results" ADD CONSTRAINT "server_pose_results_organization_id_ai_job_id_fkey" FOREIGN KEY ("organization_id", "ai_job_id") REFERENCES "ai_jobs"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "server_pose_results" ADD CONSTRAINT "server_pose_results_organization_id_execution_id_fkey" FOREIGN KEY ("organization_id", "execution_id") REFERENCES "ai_executions"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ═════════════════════════════════════════════════════════════════════════════
-- CHECK 제약
-- ═════════════════════════════════════════════════════════════════════════════

ALTER TABLE "motion_sessions"
  ADD CONSTRAINT "motion_sessions_kind_chk" CHECK (session_kind IN ('EXERCISE_ANALYSIS', 'POSE_CAPTURE')),
  -- 기존 운동 분석 세션은 운동 버전이 필수(완화하지 않음)
  ADD CONSTRAINT "motion_sessions_exercise_required_chk" CHECK (session_kind <> 'EXERCISE_ANALYSIS' OR exercise_template_id IS NOT NULL),
  ADD CONSTRAINT "motion_sessions_pose_capture_chk" CHECK (
    session_kind <> 'POSE_CAPTURE' OR (
      capture_mode IS NOT NULL AND inference_source IS NOT NULL AND model_name IS NOT NULL AND model_variant IS NOT NULL
      AND model_checksum IS NOT NULL AND coordinate_schema_version IS NOT NULL AND requested_by_membership_id IS NOT NULL
    )
  ),
  ADD CONSTRAINT "motion_sessions_inference_source_chk" CHECK (inference_source IS NULL OR inference_source IN ('CLIENT_MODEL', 'SERVER_MODEL', 'SYNTHETIC_TEST')),
  ADD CONSTRAINT "motion_sessions_capture_mode_chk" CHECK (capture_mode IS NULL OR capture_mode IN ('WEBCAM')),
  ADD CONSTRAINT "motion_sessions_model_variant_chk" CHECK (model_variant IS NULL OR model_variant IN ('LITE', 'FULL', 'HEAVY')),
  ADD CONSTRAINT "motion_sessions_delegate_chk" CHECK (delegate IS NULL OR delegate IN ('GPU', 'CPU')),
  ADD CONSTRAINT "motion_sessions_execution_path_chk" CHECK (execution_path IS NULL OR execution_path IN ('WORKER', 'MAIN_THREAD')),
  ADD CONSTRAINT "motion_sessions_model_checksum_chk" CHECK (model_checksum IS NULL OR model_checksum ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "motion_sessions_counts_chk" CHECK (stored_batch_count >= 0 AND stored_frame_count >= 0 AND last_sequence_number >= 0),
  ADD CONSTRAINT "motion_sessions_client_stats_object_chk" CHECK (client_stats IS NULL OR jsonb_typeof(client_stats) = 'object'),
  ADD CONSTRAINT "motion_sessions_quality_summary_object_chk" CHECK (quality_summary IS NULL OR jsonb_typeof(quality_summary) = 'object');

ALTER TABLE "motion_series_artifacts"
  ADD CONSTRAINT "motion_series_artifacts_sequence_chk" CHECK (sequence_number IS NULL OR sequence_number >= 1),
  ADD CONSTRAINT "motion_series_artifacts_segment_chk" CHECK (segment_index IS NULL OR segment_index >= 0),
  ADD CONSTRAINT "motion_series_artifacts_timestamps_chk" CHECK (
    first_timestamp_ms IS NULL OR last_timestamp_ms IS NULL
    OR (remove_is_finite(first_timestamp_ms) AND remove_is_finite(last_timestamp_ms) AND first_timestamp_ms >= 0 AND last_timestamp_ms >= first_timestamp_ms)
  ),
  ADD CONSTRAINT "motion_series_artifacts_payload_hash_chk" CHECK (payload_hash IS NULL OR payload_hash ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "motion_series_artifacts_bytes_chk" CHECK ((byte_size IS NULL OR byte_size >= 0) AND (raw_byte_size IS NULL OR raw_byte_size >= 0)),
  ADD CONSTRAINT "motion_series_artifacts_inference_source_chk" CHECK (inference_source IS NULL OR inference_source IN ('CLIENT_MODEL', 'SERVER_MODEL', 'SYNTHETIC_TEST')),
  -- 좌표 배치는 순번·batchId·해시·시간 범위가 함께 있어야 한다
  ADD CONSTRAINT "motion_series_artifacts_batch_fields_chk" CHECK (
    (batch_id IS NULL AND sequence_number IS NULL) OR
    (batch_id IS NOT NULL AND sequence_number IS NOT NULL AND payload_hash IS NOT NULL AND first_timestamp_ms IS NOT NULL AND last_timestamp_ms IS NOT NULL AND inference_source IS NOT NULL)
  );

ALTER TABLE "server_pose_results"
  ADD CONSTRAINT "server_pose_results_variant_chk" CHECK (model_variant IN ('LITE', 'FULL', 'HEAVY')),
  ADD CONSTRAINT "server_pose_results_checksum_chk" CHECK (model_checksum ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "server_pose_results_frame_chk" CHECK (frame_width > 0 AND frame_height > 0),
  ADD CONSTRAINT "server_pose_results_pose_count_chk" CHECK (detected_pose_count >= 0),
  -- 미검출이면 좌표 없음, 검출되면 normalized 좌표 필수(이전 결과를 채워 넣지 않는다)
  ADD CONSTRAINT "server_pose_results_landmarks_chk" CHECK (
    (detected_pose_count = 0 AND normalized_landmarks IS NULL AND world_landmarks IS NULL)
    OR (detected_pose_count > 0 AND jsonb_typeof(normalized_landmarks) = 'array' AND jsonb_array_length(normalized_landmarks) = 33)
  ),
  ADD CONSTRAINT "server_pose_results_flags_chk" CHECK (jsonb_typeof(quality_flags) = 'array'),
  ADD CONSTRAINT "server_pose_results_duration_chk" CHECK (inference_duration_ms >= 0 AND total_processing_duration_ms >= 0);

-- ai_jobs 대상 규칙: PIPELINE_CHECK·POSE_ESTIMATION(개발·테스트)은 대상·환자 없음, POSE_ESTIMATION은 입력 파일 필수.
-- 그 외 유형은 기존 규칙(대상 FK 정확히 하나) 유지.
ALTER TABLE "ai_jobs" DROP CONSTRAINT "ai_jobs_single_target_chk";
ALTER TABLE "ai_jobs" DROP CONSTRAINT "ai_jobs_target_matches_type_chk";
ALTER TABLE "ai_jobs"
  ADD CONSTRAINT "ai_jobs_single_target_chk" CHECK (
    CASE WHEN job_type IN ('PIPELINE_CHECK', 'POSE_ESTIMATION')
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
      WHEN 'POSE_ESTIMATION'    THEN input_file_id IS NOT NULL
      ELSE FALSE
    END
  );

-- ═════════════════════════════════════════════════════════════════════════════
-- 트리거
-- ═════════════════════════════════════════════════════════════════════════════

-- 좌표 배치는 기록 중(CREATED/IN_PROGRESS)인 POSE_CAPTURE 세션에만 추가할 수 있다(종료·취소된 세션 기록 금지)
CREATE FUNCTION remove_pose_chunk_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  s RECORD;
BEGIN
  IF NEW.batch_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT status::text AS status, session_kind INTO s FROM motion_sessions WHERE id = NEW.motion_session_id AND organization_id = NEW.organization_id;
  IF s IS NULL OR s.session_kind <> 'POSE_CAPTURE' OR s.status NOT IN ('CREATED', 'IN_PROGRESS') THEN
    RAISE EXCEPTION 'REMOVE_POSE_SESSION_CLOSED: chunks can only be added to an active pose capture session'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "motion_series_artifacts_pose_chunk_guard"
  BEFORE INSERT ON "motion_series_artifacts"
  FOR EACH ROW EXECUTE FUNCTION remove_pose_chunk_guard();

-- 서버 Pose 결과는 저장 후 변경 불가(STEP 07 공용 함수 재사용)
CREATE TRIGGER "server_pose_results_immutable_guard"
  BEFORE UPDATE ON "server_pose_results"
  FOR EACH ROW EXECUTE FUNCTION remove_analysis_result_immutable();
