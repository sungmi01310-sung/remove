-- STEP 15: LLM 치료 일지 초안(근거 기반 SOAP) — 기존 therapy_notes 확장 + Revision·근거·검토 테이블.
-- 기존 데이터는 변경·삭제하지 않는다(새 컬럼은 NULL 또는 기본값).

-- AlterTable
ALTER TABLE "therapy_notes"
  ADD COLUMN "ai_job_id" UUID,
  ADD COLUMN "transcript_revision" INTEGER,
  ADD COLUMN "input_hash" CHAR(64),
  ADD COLUMN "generation_metadata" JSONB,
  ADD COLUMN "facts" JSONB,
  ADD COLUMN "is_mock" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "current_revision" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "approved_by_membership_id" UUID,
  ADD COLUMN "rejected_at" TIMESTAMPTZ(3),
  ADD COLUMN "rejected_by_membership_id" UUID;

-- CreateTable
CREATE TABLE "therapy_note_revisions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "note_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "revision_type" VARCHAR(24) NOT NULL,
    "sections" JSONB NOT NULL,
    "reason" VARCHAR(300),
    "edited_by_membership_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "therapy_note_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "therapy_note_evidence" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "note_id" UUID NOT NULL,
    "fact_id" VARCHAR(8) NOT NULL,
    "section" VARCHAR(16) NOT NULL,
    "segment_index" INTEGER NOT NULL,
    "quote" VARCHAR(500) NOT NULL,
    "validation_status" VARCHAR(16) NOT NULL,
    "validation_flags" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "therapy_note_evidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "therapy_note_reviews" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "note_id" UUID NOT NULL,
    "decision" VARCHAR(16) NOT NULL,
    "note_revision" INTEGER NOT NULL,
    "comment" VARCHAR(500),
    "evidence_reviewed" BOOLEAN NOT NULL,
    "reviewer_membership_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "therapy_note_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "therapy_notes_ai_job_id_key" ON "therapy_notes"("ai_job_id");
CREATE INDEX "therapy_notes_organization_id_consultation_id_created_at_idx" ON "therapy_notes"("organization_id", "consultation_id", "created_at" DESC);
CREATE UNIQUE INDEX "therapy_note_revisions_organization_id_id_key" ON "therapy_note_revisions"("organization_id", "id");
CREATE UNIQUE INDEX "therapy_note_revisions_note_id_version_key" ON "therapy_note_revisions"("note_id", "version");
CREATE UNIQUE INDEX "therapy_note_evidence_organization_id_id_key" ON "therapy_note_evidence"("organization_id", "id");
CREATE INDEX "therapy_note_evidence_note_id_fact_id_idx" ON "therapy_note_evidence"("note_id", "fact_id");
CREATE UNIQUE INDEX "therapy_note_reviews_organization_id_id_key" ON "therapy_note_reviews"("organization_id", "id");
CREATE INDEX "therapy_note_reviews_note_id_created_at_idx" ON "therapy_note_reviews"("note_id", "created_at");

-- AddForeignKey
ALTER TABLE "therapy_notes" ADD CONSTRAINT "therapy_notes_ai_job_id_fkey" FOREIGN KEY ("ai_job_id") REFERENCES "ai_jobs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "therapy_note_revisions" ADD CONSTRAINT "therapy_note_revisions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "therapy_note_revisions" ADD CONSTRAINT "therapy_note_revisions_organization_id_note_id_fkey" FOREIGN KEY ("organization_id", "note_id") REFERENCES "therapy_notes"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "therapy_note_evidence" ADD CONSTRAINT "therapy_note_evidence_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "therapy_note_evidence" ADD CONSTRAINT "therapy_note_evidence_organization_id_note_id_fkey" FOREIGN KEY ("organization_id", "note_id") REFERENCES "therapy_notes"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "therapy_note_reviews" ADD CONSTRAINT "therapy_note_reviews_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "therapy_note_reviews" ADD CONSTRAINT "therapy_note_reviews_organization_id_note_id_fkey" FOREIGN KEY ("organization_id", "note_id") REFERENCES "therapy_notes"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ── CHECK 제약 ──────────────────────────────────────────────────────────────
ALTER TABLE "therapy_notes"
  ADD CONSTRAINT "therapy_notes_current_revision_chk" CHECK (current_revision >= 0),
  ADD CONSTRAINT "therapy_notes_transcript_revision_chk" CHECK (transcript_revision IS NULL OR transcript_revision >= 0),
  ADD CONSTRAINT "therapy_notes_input_hash_chk" CHECK (input_hash IS NULL OR input_hash ~ '^[0-9a-f]{64}$'),
  -- AI 생성 노트는 작업·전사본·Revision·입력 해시를 모두 가진다
  ADD CONSTRAINT "therapy_notes_ai_generation_chk" CHECK (
    ai_job_id IS NULL OR (transcript_id IS NOT NULL AND transcript_revision IS NOT NULL AND input_hash IS NOT NULL AND generation_metadata IS NOT NULL)
  ),
  -- Mock 결과는 확정(APPROVED/SUPERSEDED)할 수 없다
  ADD CONSTRAINT "therapy_notes_mock_not_approved_chk" CHECK (NOT (is_mock AND status IN ('APPROVED', 'SUPERSEDED'))),
  ADD CONSTRAINT "therapy_notes_rejected_chk" CHECK (
    (status = 'REJECTED' AND rejected_at IS NOT NULL AND rejected_by_membership_id IS NOT NULL)
    OR (status <> 'REJECTED' AND rejected_at IS NULL AND rejected_by_membership_id IS NULL)
  );
ALTER TABLE "therapy_note_revisions"
  ADD CONSTRAINT "therapy_note_revisions_version_chk" CHECK (version >= 0),
  ADD CONSTRAINT "therapy_note_revisions_type_chk" CHECK (revision_type IN ('AI_GENERATED', 'THERAPIST_EDIT', 'APPROVED', 'REJECTED')),
  ADD CONSTRAINT "therapy_note_revisions_editor_chk" CHECK ((revision_type = 'AI_GENERATED') = (edited_by_membership_id IS NULL));
ALTER TABLE "therapy_note_evidence"
  ADD CONSTRAINT "therapy_note_evidence_section_chk" CHECK (section IN ('subjective', 'objective', 'assessment', 'plan')),
  ADD CONSTRAINT "therapy_note_evidence_status_chk" CHECK (validation_status IN ('ACCEPTED', 'NEEDS_REVIEW')),
  ADD CONSTRAINT "therapy_note_evidence_segment_chk" CHECK (segment_index >= 0),
  ADD CONSTRAINT "therapy_note_evidence_fact_chk" CHECK (fact_id ~ '^F[0-9]{3,4}$');
ALTER TABLE "therapy_note_reviews"
  ADD CONSTRAINT "therapy_note_reviews_decision_chk" CHECK (decision IN ('APPROVED', 'REJECTED')),
  -- 확정은 근거 검토 확인이 있어야 한다
  ADD CONSTRAINT "therapy_note_reviews_evidence_chk" CHECK (decision <> 'APPROVED' OR evidence_reviewed);

-- ── 불변성 트리거 ───────────────────────────────────────────────────────────
-- 확정(APPROVED) 노트 보호 함수에 STEP 15 컬럼을 추가한다(기존 규칙은 그대로). REJECTED 노트도 내용 변경 금지.
CREATE OR REPLACE FUNCTION remove_therapy_note_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status IN ('APPROVED', 'SUPERSEDED') OR OLD.ai_job_id IS NOT NULL THEN
      RAISE EXCEPTION 'REMOVE_APPROVED_NOTE_IMMUTABLE: delete' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;

  IF OLD.status = 'SUPERSEDED' THEN
    RAISE EXCEPTION 'REMOVE_APPROVED_NOTE_IMMUTABLE: superseded' USING ERRCODE = 'check_violation';
  END IF;

  -- AI 생성 출처(작업·전사본·입력 해시·사실·메타데이터·Mock 여부)는 어떤 상태에서도 바꿀 수 없다
  IF (NEW.ai_job_id, NEW.transcript_revision, NEW.input_hash, NEW.generation_metadata, NEW.facts, NEW.is_mock)
       IS DISTINCT FROM (OLD.ai_job_id, OLD.transcript_revision, OLD.input_hash, OLD.generation_metadata, OLD.facts, OLD.is_mock) THEN
    RAISE EXCEPTION 'REMOVE_APPROVED_NOTE_IMMUTABLE: provenance' USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.status = 'REJECTED' THEN
    RAISE EXCEPTION 'REMOVE_APPROVED_NOTE_IMMUTABLE: rejected' USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.status = 'APPROVED' THEN
    IF NEW.status NOT IN ('APPROVED', 'SUPERSEDED')
       OR (NEW.subjective, NEW.objective, NEW.assessment, NEW.plan, NEW.evidence_references, NEW.validation_warnings,
           NEW.approved_by_user_id, NEW.approved_at, NEW.patient_id, NEW.therapist_id, NEW.consultation_id,
           NEW.transcript_id, NEW.model_version_id, NEW.parent_note_id, NEW.version, NEW.prompt_version,
           NEW.current_revision, NEW.approved_by_membership_id)
          IS DISTINCT FROM
          (OLD.subjective, OLD.objective, OLD.assessment, OLD.plan, OLD.evidence_references, OLD.validation_warnings,
           OLD.approved_by_user_id, OLD.approved_at, OLD.patient_id, OLD.therapist_id, OLD.consultation_id,
           OLD.transcript_id, OLD.model_version_id, OLD.parent_note_id, OLD.version, OLD.prompt_version,
           OLD.current_revision, OLD.approved_by_membership_id)
    THEN
      RAISE EXCEPTION 'REMOVE_APPROVED_NOTE_IMMUTABLE: update' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- Revision·근거·검토 기록은 추가만 가능(수정·삭제 금지)
CREATE FUNCTION remove_therapy_note_history_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'REMOVE_THERAPY_NOTE_HISTORY_IMMUTABLE: %', TG_TABLE_NAME USING ERRCODE = 'check_violation';
END $$;

CREATE TRIGGER "therapy_note_revisions_immutable" BEFORE UPDATE OR DELETE ON "therapy_note_revisions"
  FOR EACH ROW EXECUTE FUNCTION remove_therapy_note_history_immutable();
CREATE TRIGGER "therapy_note_evidence_immutable" BEFORE UPDATE OR DELETE ON "therapy_note_evidence"
  FOR EACH ROW EXECUTE FUNCTION remove_therapy_note_history_immutable();
CREATE TRIGGER "therapy_note_reviews_immutable" BEFORE UPDATE OR DELETE ON "therapy_note_reviews"
  FOR EACH ROW EXECUTE FUNCTION remove_therapy_note_history_immutable();
