-- STEP 09: 자세 측정 결과 검토·공개 감사 이벤트 (enum 값 추가는 같은 트랜잭션에서 사용할 수 없으므로 별도 migration)
ALTER TYPE "audit_action" ADD VALUE 'POSTURE_RESULT_REVIEWED';
ALTER TYPE "audit_action" ADD VALUE 'POSTURE_RESULT_PUBLISHED';
