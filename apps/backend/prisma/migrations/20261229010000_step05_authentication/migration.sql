-- CreateEnum
CREATE TYPE "audit_result" AS ENUM ('SUCCESS', 'FAILURE');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "audit_action" ADD VALUE 'USER_REGISTERED';
ALTER TYPE "audit_action" ADD VALUE 'LOGOUT';
ALTER TYPE "audit_action" ADD VALUE 'LOGOUT_ALL';
ALTER TYPE "audit_action" ADD VALUE 'TOKEN_REFRESHED';
ALTER TYPE "audit_action" ADD VALUE 'REFRESH_TOKEN_REUSE_DETECTED';
ALTER TYPE "audit_action" ADD VALUE 'SESSION_REVOKED';
ALTER TYPE "audit_action" ADD VALUE 'PASSWORD_CHANGED';
ALTER TYPE "audit_action" ADD VALUE 'PROFILE_UPDATED';
ALTER TYPE "audit_action" ADD VALUE 'MEMBERSHIP_CHANGED';
ALTER TYPE "audit_action" ADD VALUE 'ORGANIZATION_SWITCHED';
ALTER TYPE "audit_action" ADD VALUE 'INVITATION_CREATED';
ALTER TYPE "audit_action" ADD VALUE 'INVITATION_ACCEPTED';

-- AlterTable
ALTER TABLE "audit_logs" ADD COLUMN     "result" "audit_result" NOT NULL DEFAULT 'SUCCESS';

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "last_login_at" TIMESTAMPTZ(3),
ADD COLUMN     "password_changed_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "auth_sessions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "user_agent" VARCHAR(256),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "last_seen_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "revoked_at" TIMESTAMPTZ(3),
    "revoke_reason" VARCHAR(40),

    CONSTRAINT "auth_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refresh_credentials" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "token_hash" CHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "used_at" TIMESTAMPTZ(3),
    "revoked_at" TIMESTAMPTZ(3),
    "replaced_by_id" UUID,

    CONSTRAINT "refresh_credentials_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "therapist_invitations" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "role" "user_role" NOT NULL DEFAULT 'THERAPIST',
    "token_hash" CHAR(64) NOT NULL,
    "invited_by_user_id" UUID NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "accepted_at" TIMESTAMPTZ(3),
    "accepted_by_user_id" UUID,
    "revoked_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "therapist_invitations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "auth_sessions_user_id_revoked_at_idx" ON "auth_sessions"("user_id", "revoked_at");

-- CreateIndex
CREATE INDEX "auth_sessions_expires_at_idx" ON "auth_sessions"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "refresh_credentials_token_hash_key" ON "refresh_credentials"("token_hash");

-- CreateIndex
CREATE UNIQUE INDEX "refresh_credentials_replaced_by_id_key" ON "refresh_credentials"("replaced_by_id");

-- CreateIndex
CREATE INDEX "refresh_credentials_session_id_idx" ON "refresh_credentials"("session_id");

-- CreateIndex
CREATE UNIQUE INDEX "therapist_invitations_token_hash_key" ON "therapist_invitations"("token_hash");

-- CreateIndex
CREATE INDEX "therapist_invitations_organization_id_email_idx" ON "therapist_invitations"("organization_id", "email");

-- CreateIndex
CREATE INDEX "audit_logs_action_created_at_idx" ON "audit_logs"("action", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "memberships_id_user_key" ON "memberships"("id", "user_id");

-- AddForeignKey
ALTER TABLE "auth_sessions" ADD CONSTRAINT "auth_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth_sessions" ADD CONSTRAINT "auth_sessions_membership_id_user_id_fkey" FOREIGN KEY ("membership_id", "user_id") REFERENCES "memberships"("id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refresh_credentials" ADD CONSTRAINT "refresh_credentials_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "auth_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refresh_credentials" ADD CONSTRAINT "refresh_credentials_replaced_by_id_fkey" FOREIGN KEY ("replaced_by_id") REFERENCES "refresh_credentials"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "therapist_invitations" ADD CONSTRAINT "therapist_invitations_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "therapist_invitations" ADD CONSTRAINT "therapist_invitations_invited_by_user_id_fkey" FOREIGN KEY ("invited_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "therapist_invitations" ADD CONSTRAINT "therapist_invitations_accepted_by_user_id_fkey" FOREIGN KEY ("accepted_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ═════════════════════════════════════════════════════════════════════════════
-- 수동 추가: Prisma 스키마로 표현할 수 없는 CHECK 제약 (STEP 05, 검토 후 추가)
-- 모두 신규 테이블에만 적용되므로 기존 데이터에 영향이 없다.
-- ═════════════════════════════════════════════════════════════════════════════

-- 세션: 절대 만료는 생성 이후, 폐기 시각과 사유는 함께 존재
ALTER TABLE "auth_sessions"
  ADD CONSTRAINT "auth_sessions_expiry_chk" CHECK ("expires_at" > "created_at"),
  ADD CONSTRAINT "auth_sessions_revoke_pair_chk" CHECK (("revoked_at" IS NULL) = ("revoke_reason" IS NULL));

-- Refresh Credential: 자기 자신으로 교체 불가, 교체되었다면 반드시 사용 처리됨
ALTER TABLE "refresh_credentials"
  ADD CONSTRAINT "refresh_credentials_expiry_chk" CHECK ("expires_at" > "created_at"),
  ADD CONSTRAINT "refresh_credentials_no_self_replace_chk" CHECK ("replaced_by_id" IS NULL OR "replaced_by_id" <> "id"),
  ADD CONSTRAINT "refresh_credentials_replaced_requires_used_chk" CHECK ("replaced_by_id" IS NULL OR "used_at" IS NOT NULL);

-- 초대: THERAPIST만 발급, 이메일 정규화, 수락·폐기는 동시에 불가, 수락자 정보 일관성
ALTER TABLE "therapist_invitations"
  ADD CONSTRAINT "therapist_invitations_role_chk" CHECK ("role" = 'THERAPIST'),
  ADD CONSTRAINT "therapist_invitations_email_normalized_chk" CHECK ("email" = lower(btrim("email")) AND "email" <> ''),
  ADD CONSTRAINT "therapist_invitations_expiry_chk" CHECK ("expires_at" > "created_at"),
  ADD CONSTRAINT "therapist_invitations_terminal_chk" CHECK ("accepted_at" IS NULL OR "revoked_at" IS NULL),
  ADD CONSTRAINT "therapist_invitations_acceptor_pair_chk" CHECK (("accepted_at" IS NULL) = ("accepted_by_user_id" IS NULL));
