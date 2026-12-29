-- STEP 10: 운동 동작 분석(MOTION_ANALYSIS · exercise-motion-analysis).
-- 분석 정의·Reference 동작(불변 버전), 세션의 분석 측면, 결과 메타데이터(정의·Reference·시계열 아티팩트 참조).
-- 기존 테이블·데이터를 삭제하지 않는다(컬럼·테이블 추가, CHECK 재정의). ExercisePerformance·재활 계획은 수정하지 않는다.

-- AlterTable
ALTER TABLE "analysis_results" ADD COLUMN     "analyzed_body_side" VARCHAR(8),
ADD COLUMN     "exercise_definition_id" UUID,
ADD COLUMN     "exercise_type" VARCHAR(40),
ADD COLUMN     "reference_motion_id" UUID,
ADD COLUMN     "time_series_object_key" VARCHAR(300),
ADD COLUMN     "time_series_sha256" CHAR(64),
ADD COLUMN     "time_series_size_bytes" INTEGER;

-- AlterTable
ALTER TABLE "motion_sessions" ADD COLUMN     "analyzed_body_side" VARCHAR(8);

-- CreateTable
CREATE TABLE "exercise_analysis_definitions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "exercise_template_id" UUID NOT NULL,
    "exercise_type" VARCHAR(40) NOT NULL,
    "definition_version" VARCHAR(40) NOT NULL,
    "schema_version" VARCHAR(10) NOT NULL,
    "config" JSONB NOT NULL,
    "configuration_hash" CHAR(64) NOT NULL,
    "threshold_source" VARCHAR(32) NOT NULL,
    "created_by_membership_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "retired_at" TIMESTAMPTZ(3),

    CONSTRAINT "exercise_analysis_definitions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exercise_reference_motions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "exercise_template_id" UUID NOT NULL,
    "definition_id" UUID NOT NULL,
    "exercise_type" VARCHAR(40) NOT NULL,
    "reference_version" INTEGER NOT NULL,
    "body_side" VARCHAR(8) NOT NULL,
    "capture_view" VARCHAR(16) NOT NULL,
    "angle_metric" VARCHAR(64) NOT NULL,
    "angle_convention" VARCHAR(40) NOT NULL,
    "coordinate_system" VARCHAR(24) NOT NULL,
    "sampling_interval_ms" DOUBLE PRECISION NOT NULL,
    "samples" JSONB NOT NULL,
    "smoothing_config" JSONB NOT NULL,
    "algorithm_version" VARCHAR(40) NOT NULL,
    "source" VARCHAR(40) NOT NULL,
    "checksum" CHAR(64) NOT NULL,
    "approval_status" VARCHAR(24) NOT NULL,
    "created_by_membership_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "retired_at" TIMESTAMPTZ(3),

    CONSTRAINT "exercise_reference_motions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "exercise_analysis_definitions_organization_id_exercise_type_idx" ON "exercise_analysis_definitions"("organization_id", "exercise_type");

-- CreateIndex
CREATE UNIQUE INDEX "exercise_analysis_definitions_organization_id_id_key" ON "exercise_analysis_definitions"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "exercise_analysis_definitions_organization_id_exercise_temp_key" ON "exercise_analysis_definitions"("organization_id", "exercise_template_id", "definition_version");

-- CreateIndex
CREATE UNIQUE INDEX "exercise_analysis_definitions_one_active_key" ON "exercise_analysis_definitions"("exercise_template_id") WHERE (retired_at IS NULL);

-- CreateIndex
CREATE INDEX "exercise_reference_motions_organization_id_definition_id_idx" ON "exercise_reference_motions"("organization_id", "definition_id");

-- CreateIndex
CREATE UNIQUE INDEX "exercise_reference_motions_organization_id_id_key" ON "exercise_reference_motions"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "exercise_reference_motions_organization_id_exercise_templat_key" ON "exercise_reference_motions"("organization_id", "exercise_template_id", "body_side", "capture_view", "reference_version");

-- CreateIndex
CREATE INDEX "analysis_results_organization_id_patient_id_exercise_type_c_idx" ON "analysis_results"("organization_id", "patient_id", "exercise_type", "created_at");

-- AddForeignKey
ALTER TABLE "analysis_results" ADD CONSTRAINT "analysis_results_organization_id_exercise_definition_id_fkey" FOREIGN KEY ("organization_id", "exercise_definition_id") REFERENCES "exercise_analysis_definitions"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "analysis_results" ADD CONSTRAINT "analysis_results_organization_id_reference_motion_id_fkey" FOREIGN KEY ("organization_id", "reference_motion_id") REFERENCES "exercise_reference_motions"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exercise_analysis_definitions" ADD CONSTRAINT "exercise_analysis_definitions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exercise_analysis_definitions" ADD CONSTRAINT "exercise_analysis_definitions_organization_id_exercise_tem_fkey" FOREIGN KEY ("organization_id", "exercise_template_id") REFERENCES "exercise_templates"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exercise_analysis_definitions" ADD CONSTRAINT "exercise_analysis_definitions_created_by_membership_id_fkey" FOREIGN KEY ("created_by_membership_id") REFERENCES "memberships"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exercise_reference_motions" ADD CONSTRAINT "exercise_reference_motions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exercise_reference_motions" ADD CONSTRAINT "exercise_reference_motions_organization_id_exercise_templa_fkey" FOREIGN KEY ("organization_id", "exercise_template_id") REFERENCES "exercise_templates"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exercise_reference_motions" ADD CONSTRAINT "exercise_reference_motions_organization_id_definition_id_fkey" FOREIGN KEY ("organization_id", "definition_id") REFERENCES "exercise_analysis_definitions"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exercise_reference_motions" ADD CONSTRAINT "exercise_reference_motions_created_by_membership_id_fkey" FOREIGN KEY ("created_by_membership_id") REFERENCES "memberships"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ═════════════════════════════════════════════════════════════════════════════
-- CHECK 제약
-- ═════════════════════════════════════════════════════════════════════════════
ALTER TABLE "motion_sessions"
  ADD CONSTRAINT "motion_sessions_analyzed_body_side_chk" CHECK (analyzed_body_side IS NULL OR analyzed_body_side IN ('LEFT', 'RIGHT'));

ALTER TABLE "exercise_analysis_definitions"
  ADD CONSTRAINT "exercise_analysis_definitions_type_chk" CHECK (exercise_type IN ('ELBOW_FLEXION_EXTENSION', 'KNEE_FLEXION_EXTENSION', 'LATERAL_ARM_RAISE')),
  ADD CONSTRAINT "exercise_analysis_definitions_threshold_source_chk" CHECK (threshold_source IN ('DEMO_ENGINEERING_CONFIG', 'THERAPIST_DEFINED_CONFIG')),
  ADD CONSTRAINT "exercise_analysis_definitions_hash_chk" CHECK (configuration_hash ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "exercise_analysis_definitions_version_chk" CHECK (definition_version ~ '^[0-9]+\.[0-9]+\.[0-9]+$'),
  ADD CONSTRAINT "exercise_analysis_definitions_config_object_chk" CHECK (
    jsonb_typeof(config) = 'object' AND config->>'exerciseType' = exercise_type
    AND config->>'analysisDefinitionVersion' = definition_version AND config->>'thresholdSource' = threshold_source
  );

ALTER TABLE "exercise_reference_motions"
  ADD CONSTRAINT "exercise_reference_motions_type_chk" CHECK (exercise_type IN ('ELBOW_FLEXION_EXTENSION', 'KNEE_FLEXION_EXTENSION', 'LATERAL_ARM_RAISE')),
  ADD CONSTRAINT "exercise_reference_motions_version_chk" CHECK (reference_version >= 1),
  ADD CONSTRAINT "exercise_reference_motions_side_chk" CHECK (body_side IN ('LEFT', 'RIGHT')),
  ADD CONSTRAINT "exercise_reference_motions_view_chk" CHECK (capture_view IN ('FRONT', 'LEFT_SIDE', 'RIGHT_SIDE')),
  ADD CONSTRAINT "exercise_reference_motions_convention_chk" CHECK (angle_convention IN ('FLEXION_PROXY_180_MINUS_INTERIOR', 'INTERIOR_ANGLE')),
  ADD CONSTRAINT "exercise_reference_motions_coordinate_chk" CHECK (coordinate_system = 'IMAGE_CARTESIAN_PX'),
  ADD CONSTRAINT "exercise_reference_motions_interval_chk" CHECK (sampling_interval_ms > 0 AND sampling_interval_ms <= 1000),
  ADD CONSTRAINT "exercise_reference_motions_samples_chk" CHECK (
    jsonb_typeof(samples) = 'array' AND jsonb_array_length(samples) BETWEEN 2 AND 2000
  ),
  ADD CONSTRAINT "exercise_reference_motions_smoothing_object_chk" CHECK (jsonb_typeof(smoothing_config) = 'object'),
  ADD CONSTRAINT "exercise_reference_motions_source_chk" CHECK (source IN ('SYNTHETIC_REFERENCE', 'CONSENTED_DEMO_REFERENCE', 'THERAPIST_APPROVED_REFERENCE')),
  ADD CONSTRAINT "exercise_reference_motions_approval_chk" CHECK (approval_status IN ('APPROVED', 'TECHNICAL_DEMO_ONLY', 'PENDING', 'RETIRED')),
  -- 합성 Reference는 기술 시연용으로만 사용 가능(임상 승인 상태로 표시하지 않음)
  ADD CONSTRAINT "exercise_reference_motions_synthetic_demo_only_chk" CHECK (source <> 'SYNTHETIC_REFERENCE' OR approval_status IN ('TECHNICAL_DEMO_ONLY', 'RETIRED')),
  ADD CONSTRAINT "exercise_reference_motions_checksum_chk" CHECK (checksum ~ '^[0-9a-f]{64}$');

-- 좌표 세션 기반 결과: POSTURE_ANALYSIS(STEP 09 규칙 그대로) 또는 MOTION_ANALYSIS(정의·측면·시계열 참조 필수)
ALTER TABLE "analysis_results" DROP CONSTRAINT "analysis_results_posture_fields_chk";
ALTER TABLE "analysis_results"
  ADD CONSTRAINT "analysis_results_posture_fields_chk" CHECK (
    motion_session_id IS NULL OR (
      analysis_type = 'POSTURE_ANALYSIS'
      AND jsonb_typeof(details) = 'object'
      AND algorithm_version IS NOT NULL AND metric_definition_version IS NOT NULL AND quality_config_version IS NOT NULL
      AND capture_protocol_version IS NOT NULL
      AND capture_view IN ('FRONT', 'LEFT_SIDE', 'RIGHT_SIDE', 'UNKNOWN')
      AND quality_status IN ('SUFFICIENT_DATA', 'PARTIAL_DATA', 'INSUFFICIENT_DATA')
      AND input_manifest_hash ~ '^[0-9a-f]{64}$' AND configuration_hash ~ '^[0-9a-f]{64}$'
    ) OR (
      analysis_type = 'MOTION_ANALYSIS'
      AND jsonb_typeof(details) = 'object'
      AND algorithm_version IS NOT NULL AND metric_definition_version IS NOT NULL AND quality_config_version IS NOT NULL
      AND capture_protocol_version IS NOT NULL
      AND capture_view IN ('FRONT', 'LEFT_SIDE', 'RIGHT_SIDE', 'UNKNOWN')
      AND quality_status IN ('VALID', 'LIMITED', 'INSUFFICIENT_DATA', 'UNSUPPORTED_PROTOCOL', 'NOT_ANALYZABLE')
      AND input_manifest_hash ~ '^[0-9a-f]{64}$' AND configuration_hash ~ '^[0-9a-f]{64}$'
      AND exercise_definition_id IS NOT NULL
      AND exercise_type IN ('ELBOW_FLEXION_EXTENSION', 'KNEE_FLEXION_EXTENSION', 'LATERAL_ARM_RAISE')
      AND analyzed_body_side IN ('LEFT', 'RIGHT')
      AND time_series_object_key IS NOT NULL AND time_series_sha256 ~ '^[0-9a-f]{64}$' AND time_series_size_bytes > 0
    )
  ),
  -- 운동 분석 컬럼은 MOTION_ANALYSIS 결과에서만 사용
  ADD CONSTRAINT "analysis_results_exercise_fields_type_chk" CHECK (
    analysis_type = 'MOTION_ANALYSIS' OR (
      exercise_definition_id IS NULL AND reference_motion_id IS NULL AND exercise_type IS NULL AND analyzed_body_side IS NULL
      AND time_series_object_key IS NULL AND time_series_sha256 IS NULL AND time_series_size_bytes IS NULL
    )
  );

-- ═════════════════════════════════════════════════════════════════════════════
-- 트리거: 정의·Reference는 불변 버전(retired_at 설정만 허용, 한 번 폐기하면 되돌릴 수 없음). 삭제 불가
-- ═════════════════════════════════════════════════════════════════════════════
CREATE FUNCTION remove_versioned_artifact_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'REMOVE_IMMUTABLE_RECORD: % cannot be deleted', TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.retired_at IS NOT NULL OR NEW.retired_at IS NULL
     OR (to_jsonb(NEW) - 'retired_at') IS DISTINCT FROM (to_jsonb(OLD) - 'retired_at') THEN
    RAISE EXCEPTION 'REMOVE_IMMUTABLE_RECORD: % is versioned; create a new version instead', TG_TABLE_NAME
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "exercise_analysis_definitions_versioned_guard"
  BEFORE UPDATE OR DELETE ON "exercise_analysis_definitions"
  FOR EACH ROW EXECUTE FUNCTION remove_versioned_artifact_guard();
CREATE TRIGGER "exercise_reference_motions_versioned_guard"
  BEFORE UPDATE OR DELETE ON "exercise_reference_motions"
  FOR EACH ROW EXECUTE FUNCTION remove_versioned_artifact_guard();
