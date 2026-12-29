-- STEP 09: 자세 측정(POSTURE_ANALYSIS) — 촬영 프로토콜, 분석 결과 메타데이터, 검토·공개 이력.
-- 기존 테이블·데이터를 삭제하지 않는다(컬럼·테이블 추가, CHECK 재정의).

-- AlterTable
ALTER TABLE "analysis_results" ADD COLUMN     "algorithm_version" VARCHAR(40),
ADD COLUMN     "capture_protocol_version" VARCHAR(10),
ADD COLUMN     "capture_view" VARCHAR(16),
ADD COLUMN     "configuration_hash" CHAR(64),
ADD COLUMN     "details" JSONB,
ADD COLUMN     "input_manifest_hash" CHAR(64),
ADD COLUMN     "metric_definition_version" VARCHAR(40),
ADD COLUMN     "motion_session_id" UUID,
ADD COLUMN     "quality_config_version" VARCHAR(40),
ADD COLUMN     "quality_status" VARCHAR(24);

-- AlterTable
ALTER TABLE "motion_sessions" ADD COLUMN     "camera_mirrored" BOOLEAN,
ADD COLUMN     "capture_protocol_version" VARCHAR(10),
ADD COLUMN     "capture_view" VARCHAR(16),
ADD COLUMN     "facing_direction" VARCHAR(12);

-- CreateTable
CREATE TABLE "analysis_result_reviews" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "analysis_result_id" UUID NOT NULL,
    "reviewer_membership_id" UUID NOT NULL,
    "decision" "analysis_review_status" NOT NULL,
    "note" VARCHAR(2000),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "analysis_result_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "analysis_result_publications" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "analysis_result_id" UUID NOT NULL,
    "published_by_membership_id" UUID NOT NULL,
    "published_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "analysis_result_publications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "analysis_result_reviews_organization_id_analysis_result_id__idx" ON "analysis_result_reviews"("organization_id", "analysis_result_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "analysis_result_publications_organization_id_analysis_resul_key" ON "analysis_result_publications"("organization_id", "analysis_result_id");

-- CreateIndex
CREATE INDEX "analysis_results_organization_id_patient_id_analysis_type_c_idx" ON "analysis_results"("organization_id", "patient_id", "analysis_type", "created_at");

-- CreateIndex
CREATE INDEX "analysis_results_organization_id_motion_session_id_idx" ON "analysis_results"("organization_id", "motion_session_id");

-- CreateIndex
CREATE UNIQUE INDEX "analysis_results_organization_id_id_key" ON "analysis_results"("organization_id", "id");

-- AddForeignKey
ALTER TABLE "analysis_results" ADD CONSTRAINT "analysis_results_organization_id_motion_session_id_fkey" FOREIGN KEY ("organization_id", "motion_session_id") REFERENCES "motion_sessions"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "analysis_result_reviews" ADD CONSTRAINT "analysis_result_reviews_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "analysis_result_reviews" ADD CONSTRAINT "analysis_result_reviews_organization_id_analysis_result_id_fkey" FOREIGN KEY ("organization_id", "analysis_result_id") REFERENCES "analysis_results"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "analysis_result_reviews" ADD CONSTRAINT "analysis_result_reviews_reviewer_membership_id_fkey" FOREIGN KEY ("reviewer_membership_id") REFERENCES "memberships"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "analysis_result_publications" ADD CONSTRAINT "analysis_result_publications_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "analysis_result_publications" ADD CONSTRAINT "analysis_result_publications_organization_id_analysis_resu_fkey" FOREIGN KEY ("organization_id", "analysis_result_id") REFERENCES "analysis_results"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "analysis_result_publications" ADD CONSTRAINT "analysis_result_publications_published_by_membership_id_fkey" FOREIGN KEY ("published_by_membership_id") REFERENCES "memberships"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ═════════════════════════════════════════════════════════════════════════════
-- CHECK 제약
-- ═════════════════════════════════════════════════════════════════════════════

ALTER TABLE "motion_sessions"
  ADD CONSTRAINT "motion_sessions_capture_view_chk" CHECK (capture_view IS NULL OR capture_view IN ('FRONT', 'LEFT_SIDE', 'RIGHT_SIDE', 'UNKNOWN')),
  ADD CONSTRAINT "motion_sessions_facing_direction_chk" CHECK (facing_direction IS NULL OR facing_direction IN ('IMAGE_LEFT', 'IMAGE_RIGHT', 'UNKNOWN')),
  -- 바라보는 방향은 측면 촬영에서만 의미가 있다
  ADD CONSTRAINT "motion_sessions_facing_side_only_chk" CHECK (
    facing_direction IS NULL OR facing_direction = 'UNKNOWN' OR capture_view IN ('LEFT_SIDE', 'RIGHT_SIDE')
  );

-- 엔진 종류: 학습 모델이 아닌 기하 알고리즘(GEOMETRY_ALGORITHM) 추가. 학습 모델을 실행하지 않은 결과에는 모델 정보 금지
ALTER TABLE "analysis_results" DROP CONSTRAINT "analysis_results_engine_kind_chk";
ALTER TABLE "analysis_results" DROP CONSTRAINT "analysis_results_numeric_no_model_chk";
ALTER TABLE "analysis_results"
  ADD CONSTRAINT "analysis_results_engine_kind_chk" CHECK (engine_kind IN ('NUMERIC_CHECK', 'AI_MODEL', 'GEOMETRY_ALGORITHM')),
  ADD CONSTRAINT "analysis_results_numeric_no_model_chk" CHECK (
    engine_kind NOT IN ('NUMERIC_CHECK', 'GEOMETRY_ALGORITHM') OR (model_name IS NULL AND model_version IS NULL)
  ),
  -- 좌표 세션 기반 자세 측정 결과는 재현성 정보(버전·해시·촬영 방향·결과 원문)가 필수
  ADD CONSTRAINT "analysis_results_posture_fields_chk" CHECK (
    motion_session_id IS NULL OR (
      analysis_type = 'POSTURE_ANALYSIS'
      AND jsonb_typeof(details) = 'object'
      AND algorithm_version IS NOT NULL AND metric_definition_version IS NOT NULL AND quality_config_version IS NOT NULL
      AND capture_protocol_version IS NOT NULL
      AND capture_view IN ('FRONT', 'LEFT_SIDE', 'RIGHT_SIDE', 'UNKNOWN')
      AND quality_status IN ('SUFFICIENT_DATA', 'PARTIAL_DATA', 'INSUFFICIENT_DATA')
      AND input_manifest_hash ~ '^[0-9a-f]{64}$' AND configuration_hash ~ '^[0-9a-f]{64}$'
    )
  ),
  ADD CONSTRAINT "analysis_results_details_object_chk" CHECK (details IS NULL OR jsonb_typeof(details) = 'object');

ALTER TABLE "analysis_result_reviews"
  ADD CONSTRAINT "analysis_result_reviews_decision_chk" CHECK (decision IN ('REVIEWED', 'REJECTED'));

-- ai_jobs: POSTURE_ANALYSIS 대상은 평가(assessment) 또는 좌표 기록 세션(motion_session) 중 하나
ALTER TABLE "ai_jobs" DROP CONSTRAINT "ai_jobs_target_matches_type_chk";
ALTER TABLE "ai_jobs"
  ADD CONSTRAINT "ai_jobs_target_matches_type_chk" CHECK (
    CASE job_type
      WHEN 'POSTURE_ANALYSIS'   THEN assessment_id IS NOT NULL OR motion_session_id IS NOT NULL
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
-- 트리거: 검토·공개 이력은 추가만(수정·삭제 불가). 분석 결과 불변 트리거(STEP 07)는 그대로 유지
-- ═════════════════════════════════════════════════════════════════════════════

CREATE TRIGGER "analysis_result_reviews_immutable_guard"
  BEFORE UPDATE OR DELETE ON "analysis_result_reviews"
  FOR EACH ROW EXECUTE FUNCTION remove_analysis_result_immutable();

CREATE TRIGGER "analysis_result_publications_immutable_guard"
  BEFORE UPDATE OR DELETE ON "analysis_result_publications"
  FOR EACH ROW EXECUTE FUNCTION remove_analysis_result_immutable();
