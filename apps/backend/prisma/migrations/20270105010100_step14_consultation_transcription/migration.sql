-- STEP 14: 상담 녹음(ConsultationRecording)·전사 Revision, 기존 transcripts·transcript_segments 확장. 음성 바이너리는 DB에 두지 않는다(RustFS).

-- CreateEnum
CREATE TYPE "consultation_recording_status" AS ENUM ('CREATED', 'UPLOADING', 'UPLOADED', 'TRANSCRIBING', 'TRANSCRIBED', 'REVIEW_REQUIRED', 'COMPLETED', 'FAILED', 'CANCELLED', 'DELETION_REQUESTED', 'DELETED');

-- CreateEnum
CREATE TYPE "transcript_review_status" AS ENUM ('AI_GENERATED', 'REVIEW_REQUIRED', 'EDITING', 'REVIEWED', 'FINALIZED', 'SUPERSEDED');

-- AlterTable
ALTER TABLE "consultations" ADD COLUMN     "title" VARCHAR(120);

-- AlterTable
ALTER TABLE "transcript_segments" ADD COLUMN     "avg_logprob" DOUBLE PRECISION,
ADD COLUMN     "compression_ratio" DOUBLE PRECISION,
ADD COLUMN     "critical_spans" JSONB,
ADD COLUMN     "no_speech_prob" DOUBLE PRECISION,
ADD COLUMN     "quality_flags" JSONB,
ADD COLUMN     "words" JSONB;

-- AlterTable
ALTER TABLE "transcripts" ADD COLUMN     "ai_job_id" UUID,
ADD COLUMN     "audio_duration_ms" INTEGER,
ADD COLUMN     "current_revision" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "decoding_config" JSONB,
ADD COLUMN     "decoding_config_hash" CHAR(64),
ADD COLUMN     "finalized_at" TIMESTAMPTZ(3),
ADD COLUMN     "finalized_by_membership_id" UUID,
ADD COLUMN     "model_id" VARCHAR(40),
ADD COLUMN     "model_revision" CHAR(40),
ADD COLUMN     "quality_flags" JSONB,
ADD COLUMN     "quality_status" VARCHAR(24),
ADD COLUMN     "real_time_factor" DOUBLE PRECISION,
ADD COLUMN     "recording_id" UUID,
ADD COLUMN     "review_status" "transcript_review_status" NOT NULL DEFAULT 'AI_GENERATED',
ADD COLUMN     "source_artifact_hash" CHAR(64),
ADD COLUMN     "speech_duration_ms" INTEGER;

-- CreateTable
CREATE TABLE "consultation_recordings" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "consultation_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "created_by_membership_id" UUID NOT NULL,
    "status" "consultation_recording_status" NOT NULL DEFAULT 'CREATED',
    "participants_confirmed" BOOLEAN NOT NULL DEFAULT false,
    "consent_snapshot" JSONB NOT NULL,
    "file_id" UUID,
    "mime_type" VARCHAR(127),
    "size_bytes" BIGINT,
    "client_duration_ms" INTEGER,
    "transcription_job_id" UUID,
    "audio_retention_until" TIMESTAMPTZ(3),
    "audio_deleted_at" TIMESTAMPTZ(3),
    "deletion_requested_at" TIMESTAMPTZ(3),
    "failure_reason" VARCHAR(64),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "consultation_recordings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transcript_revisions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "transcript_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "parent_revision_id" UUID,
    "revision_type" VARCHAR(32) NOT NULL,
    "reason" VARCHAR(200),
    "changes" JSONB NOT NULL,
    "edited_by_membership_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "transcript_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "consultation_recordings_organization_id_consultation_id_cre_idx" ON "consultation_recordings"("organization_id", "consultation_id", "created_at");

-- CreateIndex
CREATE INDEX "consultation_recordings_status_audio_retention_until_idx" ON "consultation_recordings"("status", "audio_retention_until");

-- CreateIndex
CREATE UNIQUE INDEX "consultation_recordings_organization_id_id_key" ON "consultation_recordings"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "transcript_revisions_organization_id_id_key" ON "transcript_revisions"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "transcript_revisions_transcript_id_version_key" ON "transcript_revisions"("transcript_id", "version");

-- CreateIndex
CREATE INDEX "transcripts_organization_id_recording_id_idx" ON "transcripts"("organization_id", "recording_id");

-- AddForeignKey
ALTER TABLE "transcripts" ADD CONSTRAINT "transcripts_organization_id_recording_id_fkey" FOREIGN KEY ("organization_id", "recording_id") REFERENCES "consultation_recordings"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consultation_recordings" ADD CONSTRAINT "consultation_recordings_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consultation_recordings" ADD CONSTRAINT "consultation_recordings_organization_id_consultation_id_fkey" FOREIGN KEY ("organization_id", "consultation_id") REFERENCES "consultations"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consultation_recordings" ADD CONSTRAINT "consultation_recordings_organization_id_patient_id_fkey" FOREIGN KEY ("organization_id", "patient_id") REFERENCES "patients"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consultation_recordings" ADD CONSTRAINT "consultation_recordings_organization_id_file_id_fkey" FOREIGN KEY ("organization_id", "file_id") REFERENCES "media_assets"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transcript_revisions" ADD CONSTRAINT "transcript_revisions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transcript_revisions" ADD CONSTRAINT "transcript_revisions_organization_id_transcript_id_fkey" FOREIGN KEY ("organization_id", "transcript_id") REFERENCES "transcripts"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;


-- 무결성
ALTER TABLE "consultation_recordings" ADD CONSTRAINT "consultation_recordings_size_chk" CHECK (size_bytes IS NULL OR size_bytes > 0);
ALTER TABLE "consultation_recordings" ADD CONSTRAINT "consultation_recordings_duration_chk" CHECK (client_duration_ms IS NULL OR client_duration_ms >= 0);
ALTER TABLE "transcripts" ADD CONSTRAINT "transcripts_revision_chk" CHECK (current_revision >= 0);
ALTER TABLE "transcripts" ADD CONSTRAINT "transcripts_rtf_chk" CHECK (real_time_factor IS NULL OR (remove_is_finite(real_time_factor) AND real_time_factor >= 0));
ALTER TABLE "transcripts" ADD CONSTRAINT "transcripts_finalized_chk" CHECK (review_status <> 'FINALIZED' OR finalized_at IS NOT NULL);
ALTER TABLE "transcript_revisions" ADD CONSTRAINT "transcript_revisions_version_chk" CHECK (version >= 1);

-- Raw AI 전사 세그먼트는 불변: UPDATE를 막는다(검토 수정은 transcript_revisions에 기록). 보관 정책에 따른 삭제(DELETE·CASCADE)는 허용
CREATE OR REPLACE FUNCTION remove_transcript_segments_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'transcript_segments are immutable (raw AI transcript); write a transcript revision instead'
    USING ERRCODE = 'check_violation';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER transcript_segments_immutable BEFORE UPDATE ON "transcript_segments"
  FOR EACH ROW EXECUTE FUNCTION remove_transcript_segments_immutable();
