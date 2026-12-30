-- STEP 12: 시계열 Object Storage 참조(time_series_*)를 보행 분석(GAIT_ANALYSIS) 결과에서도 쓸 수 있게 한다.
-- STEP 10 제약은 시계열 컬럼을 MOTION_ANALYSIS 전용으로 묶었다 — 운동 정의·기준·측면 컬럼은 그대로 MOTION_ANALYSIS 전용,
-- 시계열 3개 컬럼은 MOTION_ANALYSIS·GAIT_ANALYSIS에서 사용. (GAIT 시계열의 모두-있음/모두-없음 규칙은 posture_fields_chk)
ALTER TABLE "analysis_results" DROP CONSTRAINT "analysis_results_exercise_fields_type_chk";
ALTER TABLE "analysis_results"
  ADD CONSTRAINT "analysis_results_exercise_fields_type_chk" CHECK (
    analysis_type = 'MOTION_ANALYSIS' OR (
      exercise_definition_id IS NULL AND reference_motion_id IS NULL AND exercise_type IS NULL AND analyzed_body_side IS NULL
      AND (
        analysis_type = 'GAIT_ANALYSIS'
        OR (time_series_object_key IS NULL AND time_series_sha256 IS NULL AND time_series_size_bytes IS NULL)
      )
    )
  );
