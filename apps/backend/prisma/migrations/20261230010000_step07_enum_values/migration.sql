-- STEP 07 (1/2): enum 값 추가
-- PostgreSQL은 같은 트랜잭션에서 새로 추가한 enum 값을 사용할 수 없으므로(unsafe use of new value),
-- 값 추가만 별도 마이그레이션으로 분리한다. 실제 사용(인덱스·CHECK·백필)은 다음 마이그레이션에서 한다.

-- CreateEnum
CREATE TYPE "media_purpose" AS ENUM ('EXERCISE_MEDIA', 'ANALYSIS_INPUT', 'ANALYSIS_ARTIFACT', 'AUDIO_RECORDING', 'RAG_DOCUMENT', 'REPORT', 'DIAGNOSTIC_TEST');

-- CreateEnum
CREATE TYPE "media_asset_status" AS ENUM ('PENDING_UPLOAD', 'READY', 'REJECTED', 'DELETE_PENDING', 'DELETED');

-- CreateEnum
CREATE TYPE "analysis_result_source" AS ENUM ('SYNTHETIC_TEST', 'PATIENT_DATA');

-- CreateEnum
CREATE TYPE "outbox_status" AS ENUM ('PENDING', 'PUBLISHED', 'FAILED');

-- AlterEnum

ALTER TYPE "ai_job_status" ADD VALUE 'PENDING';
ALTER TYPE "ai_job_status" ADD VALUE 'RETRYING';
ALTER TYPE "ai_job_status" ADD VALUE 'CANCEL_REQUESTED';

-- AlterEnum
ALTER TYPE "ai_job_type" ADD VALUE 'PIPELINE_CHECK';

-- AlterEnum

ALTER TYPE "audit_action" ADD VALUE 'AI_JOB_REQUESTED';
ALTER TYPE "audit_action" ADD VALUE 'AI_JOB_CANCEL_REQUESTED';
ALTER TYPE "audit_action" ADD VALUE 'AI_RESULT_VIEWED';
ALTER TYPE "audit_action" ADD VALUE 'FILE_UPLOAD_REQUESTED';
ALTER TYPE "audit_action" ADD VALUE 'FILE_UPLOAD_COMPLETED';
ALTER TYPE "audit_action" ADD VALUE 'FILE_UPLOAD_REJECTED';
ALTER TYPE "audit_action" ADD VALUE 'FILE_DOWNLOADED';
ALTER TYPE "audit_action" ADD VALUE 'FILE_DELETE_REQUESTED';

