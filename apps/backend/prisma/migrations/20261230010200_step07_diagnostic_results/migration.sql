-- STEP 07 (3/3): 개발용 PIPELINE_CHECK 결과를 환자 분석 결과와 분리
-- - pipeline_check_results 신설: 환자와 연결되지 않는 진단용 결과(모델 정보 컬럼 없음)
-- - analysis_results: 환자 분석 결과 전용으로 강화(patient_id 필수, 치료사 검토 상태, 실행 시간 분리, 결과 Artifact)
-- - 기존 합성 결과 행은 삭제하지 않고 pipeline_check_results로 옮긴다.
-- - media_asset_status에 VERIFYING 추가(이 마이그레이션에서는 값을 사용하지 않는다 — 같은 트랜잭션 사용 제한)

-- AlterEnum
ALTER TYPE "media_asset_status" ADD VALUE 'VERIFYING';

-- CreateTable
CREATE TABLE "pipeline_check_results" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "ai_job_id" UUID NOT NULL,
    "execution_id" UUID NOT NULL,
    "schema_version" VARCHAR(10) NOT NULL,
    "engine_name" VARCHAR(80) NOT NULL,
    "engine_version" VARCHAR(40) NOT NULL,
    "device" VARCHAR(20) NOT NULL,
    "metrics" JSONB NOT NULL,
    "quality_flags" JSONB NOT NULL,
    "warnings" JSONB NOT NULL,
    "inference_duration_ms" INTEGER NOT NULL,
    "total_processing_duration_ms" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pipeline_check_results_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "pipeline_check_results_organization_id_created_at_idx" ON "pipeline_check_results"("organization_id", "created_at");
CREATE UNIQUE INDEX "pipeline_check_results_organization_id_ai_job_id_key" ON "pipeline_check_results"("organization_id", "ai_job_id");
CREATE UNIQUE INDEX "pipeline_check_results_organization_id_execution_id_key" ON "pipeline_check_results"("organization_id", "execution_id");

ALTER TABLE "pipeline_check_results" ADD CONSTRAINT "pipeline_check_results_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "pipeline_check_results" ADD CONSTRAINT "pipeline_check_results_organization_id_ai_job_id_fkey" FOREIGN KEY ("organization_id", "ai_job_id") REFERENCES "ai_jobs"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "pipeline_check_results" ADD CONSTRAINT "pipeline_check_results_organization_id_execution_id_fkey" FOREIGN KEY ("organization_id", "execution_id") REFERENCES "ai_executions"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "pipeline_check_results"
  ADD CONSTRAINT "pipeline_check_results_metrics_array_chk" CHECK (jsonb_typeof(metrics) = 'array'),
  ADD CONSTRAINT "pipeline_check_results_flags_array_chk" CHECK (jsonb_typeof(quality_flags) = 'array' AND jsonb_typeof(warnings) = 'array'),
  ADD CONSTRAINT "pipeline_check_results_duration_chk" CHECK (inference_duration_ms >= 0 AND total_processing_duration_ms >= 0),
  ADD CONSTRAINT "pipeline_check_results_schema_version_chk" CHECK (schema_version ~ '^[0-9]+\.[0-9]+$'),
  ADD CONSTRAINT "pipeline_check_results_device_chk" CHECK (device IN ('cpu', 'cuda', 'mps'));

-- 기존 합성 결과 이동(보존)
INSERT INTO "pipeline_check_results"
  ("id", "organization_id", "ai_job_id", "execution_id", "schema_version", "engine_name", "engine_version", "device",
   "metrics", "quality_flags", "warnings", "inference_duration_ms", "total_processing_duration_ms", "created_at")
SELECT "id", "organization_id", "ai_job_id", "execution_id", "contract_version", "engine_name", "engine_version", 'cpu',
       "metrics", "quality_flags", "warnings", "processing_ms", "processing_ms", "created_at"
FROM "analysis_results"
WHERE "result_source" = 'SYNTHETIC_TEST';

DELETE FROM "analysis_results" WHERE "result_source" = 'SYNTHETIC_TEST';

-- 분석 결과(환자 전용)
ALTER TABLE "analysis_results"
  DROP CONSTRAINT "analysis_results_synthetic_no_patient_chk",
  DROP CONSTRAINT "analysis_results_pipeline_check_synthetic_chk",
  DROP CONSTRAINT "analysis_results_processing_chk",
  DROP CONSTRAINT "analysis_results_contract_version_chk";

ALTER TABLE "analysis_results" RENAME COLUMN "contract_version" TO "schema_version";
ALTER TABLE "analysis_results" RENAME COLUMN "processing_ms" TO "inference_duration_ms";
ALTER TABLE "analysis_results" DROP COLUMN "result_source";
ALTER TABLE "analysis_results"
  ADD COLUMN "result_artifact_id" UUID,
  ADD COLUMN "review_status" "analysis_review_status" NOT NULL DEFAULT 'NOT_REVIEWED',
  ADD COLUMN "total_processing_duration_ms" INTEGER NOT NULL DEFAULT 0,
  ALTER COLUMN "patient_id" SET NOT NULL;
-- 기존 행 백필 후 기본값 제거(신규 행은 Worker가 실제 측정값을 넣는다)
UPDATE "analysis_results" SET "total_processing_duration_ms" = "inference_duration_ms";
ALTER TABLE "analysis_results" ALTER COLUMN "total_processing_duration_ms" DROP DEFAULT;

ALTER TABLE "analysis_results" ADD CONSTRAINT "analysis_results_organization_id_result_artifact_id_fkey" FOREIGN KEY ("organization_id", "result_artifact_id") REFERENCES "media_assets"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "analysis_results"
  ADD CONSTRAINT "analysis_results_not_pipeline_check_chk" CHECK (analysis_type <> 'PIPELINE_CHECK'),
  ADD CONSTRAINT "analysis_results_duration_chk" CHECK (inference_duration_ms >= 0 AND total_processing_duration_ms >= 0),
  ADD CONSTRAINT "analysis_results_schema_version_chk" CHECK (schema_version ~ '^[0-9]+\.[0-9]+$');

DROP TYPE "analysis_result_source";

-- 변경 불가 트리거(공용 함수 일반화)
CREATE OR REPLACE FUNCTION remove_analysis_result_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'REMOVE_IMMUTABLE_RECORD: % cannot be updated', TG_TABLE_NAME
    USING ERRCODE = 'check_violation';
END $$;

CREATE TRIGGER "pipeline_check_results_immutable_guard"
  BEFORE UPDATE ON "pipeline_check_results"
  FOR EACH ROW EXECUTE FUNCTION remove_analysis_result_immutable();
