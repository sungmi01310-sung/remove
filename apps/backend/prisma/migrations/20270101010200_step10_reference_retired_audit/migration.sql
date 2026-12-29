-- STEP 10: 기준 동작 폐기 감사 이벤트(추가만 — 기존 데이터 변경 없음)
ALTER TYPE "audit_action" ADD VALUE 'EXERCISE_REFERENCE_MOTION_RETIRED';
