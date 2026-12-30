-- STEP 12: 보행 분석(GAIT_ANALYSIS) 검토·공개·조회 감사 액션. 새 enum 값은 같은 트랜잭션에서 쓸 수 없어 분리한다.
-- (GAIT_ANALYSIS 작업 유형은 STEP 03 초기 스키마에 이미 있다)
ALTER TYPE "audit_action" ADD VALUE 'GAIT_ANALYSIS_REVIEWED';
ALTER TYPE "audit_action" ADD VALUE 'GAIT_ANALYSIS_PUBLISHED';
ALTER TYPE "audit_action" ADD VALUE 'GAIT_ANALYSIS_VIEWED';
