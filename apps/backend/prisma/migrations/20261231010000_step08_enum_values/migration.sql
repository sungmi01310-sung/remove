-- STEP 08 (1/2): enum 값 추가(같은 트랜잭션에서 새 enum 값을 쓸 수 없으므로 분리)

-- AlterEnum
ALTER TYPE "ai_job_type" ADD VALUE 'POSE_ESTIMATION';

-- AlterEnum

ALTER TYPE "audit_action" ADD VALUE 'POSE_SESSION_STARTED';
ALTER TYPE "audit_action" ADD VALUE 'POSE_SESSION_COMPLETED';
ALTER TYPE "audit_action" ADD VALUE 'POSE_SESSION_CANCELLED';
ALTER TYPE "audit_action" ADD VALUE 'POSE_SESSION_FAILED';
ALTER TYPE "audit_action" ADD VALUE 'POSE_DATA_VIEWED';

-- AlterEnum
ALTER TYPE "consent_type" ADD VALUE 'LANDMARK_DATA_STORAGE';

-- AlterEnum
ALTER TYPE "coordinate_system" ADD VALUE 'NORMALIZED_AND_WORLD';

