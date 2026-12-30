-- STEP 11: 운동 종류 분류 결과(analysis_results 재사용 + 분류 컬럼)·치료사 확인 이력(추가만).
-- 기존 테이블·데이터를 삭제하지 않는다(컬럼·테이블 추가, CHECK 재정의). 모델 가중치는 DB에 저장하지 않는다.

-- AlterTable
ALTER TABLE "analysis_results" ADD COLUMN     "classification_model_checksum" CHAR(64),
ADD COLUMN     "classification_model_id" VARCHAR(80),
ADD COLUMN     "classification_status" VARCHAR(24),
ADD COLUMN     "predicted_exercise_type" VARCHAR(40);

-- CreateTable
CREATE TABLE "exercise_classification_confirmations" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "analysis_result_id" UUID NOT NULL,
    "confirmed_by_membership_id" UUID NOT NULL,
    "decision" VARCHAR(24) NOT NULL,
    "predicted_exercise_type" VARCHAR(40),
    "exercise_template_id" UUID,
    "exercise_type" VARCHAR(40),
    "analyzed_body_side" VARCHAR(8),
    "note" VARCHAR(2000),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "exercise_classification_confirmations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "exercise_classification_confirmations_organization_id_analy_idx" ON "exercise_classification_confirmations"("organization_id", "analysis_result_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "exercise_classification_confirmations_organization_id_id_key" ON "exercise_classification_confirmations"("organization_id", "id");

-- AddForeignKey
ALTER TABLE "exercise_classification_confirmations" ADD CONSTRAINT "exercise_classification_confirmations_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exercise_classification_confirmations" ADD CONSTRAINT "exercise_classification_confirmations_organization_id_anal_fkey" FOREIGN KEY ("organization_id", "analysis_result_id") REFERENCES "analysis_results"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exercise_classification_confirmations" ADD CONSTRAINT "exercise_classification_confirmations_confirmed_by_members_fkey" FOREIGN KEY ("confirmed_by_membership_id") REFERENCES "memberships"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exercise_classification_confirmations" ADD CONSTRAINT "exercise_classification_confirmations_organization_id_exer_fkey" FOREIGN KEY ("organization_id", "exercise_template_id") REFERENCES "exercise_templates"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ═════════════════════════════════════════════════════════════════════════════
-- CHECK 제약
-- ═════════════════════════════════════════════════════════════════════════════
-- ai_jobs: EXERCISE_CLASSIFICATION 대상은 좌표 기록 세션
ALTER TABLE "ai_jobs" DROP CONSTRAINT "ai_jobs_target_matches_type_chk";
ALTER TABLE "ai_jobs"
  ADD CONSTRAINT "ai_jobs_target_matches_type_chk" CHECK (
    CASE job_type
      WHEN 'POSTURE_ANALYSIS'        THEN assessment_id IS NOT NULL OR motion_session_id IS NOT NULL
      WHEN 'GAIT_ANALYSIS'           THEN assessment_id IS NOT NULL
      WHEN 'MOTION_ANALYSIS'         THEN motion_session_id IS NOT NULL
      WHEN 'TRANSCRIPTION'           THEN consultation_id IS NOT NULL
      WHEN 'NOTE_GENERATION'         THEN consultation_id IS NOT NULL
      WHEN 'KNOWLEDGE_INDEXING'      THEN knowledge_document_id IS NOT NULL
      WHEN 'REPORT_GENERATION'       THEN report_id IS NOT NULL
      WHEN 'PIPELINE_CHECK'          THEN TRUE
      WHEN 'POSE_ESTIMATION'         THEN input_file_id IS NOT NULL
      WHEN 'EXERCISE_CLASSIFICATION' THEN motion_session_id IS NOT NULL
      ELSE FALSE
    END
  );

-- 좌표 세션 기반 결과: POSTURE_ANALYSIS · MOTION_ANALYSIS(STEP 09·10 규칙 그대로) 또는 EXERCISE_CLASSIFICATION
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
    ) OR (
      analysis_type = 'EXERCISE_CLASSIFICATION'
      AND jsonb_typeof(details) = 'object'
      AND capture_view IN ('FRONT', 'LEFT_SIDE', 'RIGHT_SIDE', 'UNKNOWN')
      AND input_manifest_hash ~ '^[0-9a-f]{64}$'
      AND classification_model_id IS NOT NULL
      AND classification_model_checksum ~ '^[0-9a-f]{64}$'
      AND classification_status IN ('CLASSIFIED', 'UNCERTAIN', 'UNKNOWN', 'MIXED_MOTION', 'INSUFFICIENT_DATA', 'NO_POSE', 'UNSUPPORTED_PROTOCOL')
      -- 확정(CLASSIFIED)일 때만 예측 클래스가 있다
      AND (classification_status = 'CLASSIFIED') = (predicted_exercise_type IS NOT NULL)
      AND (predicted_exercise_type IS NULL OR predicted_exercise_type IN ('ELBOW_FLEXION_EXTENSION', 'KNEE_FLEXION_EXTENSION', 'LATERAL_ARM_RAISE', 'IDLE', 'OTHER_MOTION'))
    )
  ),
  -- 분류 컬럼은 EXERCISE_CLASSIFICATION 결과에서만 사용
  ADD CONSTRAINT "analysis_results_classification_fields_type_chk" CHECK (
    analysis_type = 'EXERCISE_CLASSIFICATION' OR (
      classification_model_id IS NULL AND classification_model_checksum IS NULL AND classification_status IS NULL AND predicted_exercise_type IS NULL
    )
  );

ALTER TABLE "exercise_classification_confirmations"
  ADD CONSTRAINT "exercise_classification_confirmations_decision_chk" CHECK (decision IN ('CONFIRMED_PREDICTION', 'MANUAL_SELECTION', 'REJECTED_PREDICTION')),
  ADD CONSTRAINT "exercise_classification_confirmations_type_chk" CHECK (exercise_type IS NULL OR exercise_type IN ('ELBOW_FLEXION_EXTENSION', 'KNEE_FLEXION_EXTENSION', 'LATERAL_ARM_RAISE')),
  ADD CONSTRAINT "exercise_classification_confirmations_side_chk" CHECK (analyzed_body_side IS NULL OR analyzed_body_side IN ('LEFT', 'RIGHT')),
  -- 예측 거부는 운동을 지정하지 않고, 그 외에는 운동·종류·측면을 모두 지정
  ADD CONSTRAINT "exercise_classification_confirmations_selection_chk" CHECK (
    (decision = 'REJECTED_PREDICTION' AND exercise_template_id IS NULL AND exercise_type IS NULL AND analyzed_body_side IS NULL)
    OR (decision <> 'REJECTED_PREDICTION' AND exercise_template_id IS NOT NULL AND exercise_type IS NOT NULL AND analyzed_body_side IS NOT NULL)
  );

-- 확인 이력은 추가만(수정·삭제 불가) — STEP 07 불변 트리거 함수 재사용
CREATE TRIGGER "exercise_classification_confirmations_immutable_guard"
  BEFORE UPDATE OR DELETE ON "exercise_classification_confirmations"
  FOR EACH ROW EXECUTE FUNCTION remove_analysis_result_immutable();
