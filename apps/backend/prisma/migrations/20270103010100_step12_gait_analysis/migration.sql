-- STEP 12: 보행 분석 결과(analysis_results 재사용 + 보행 프로토콜 컬럼)·좌표 기록 세션의 보행 촬영 프로토콜.
-- 새 테이블 없음. 기존 테이블·데이터를 삭제하지 않는다(컬럼 추가, CHECK 재정의).
-- 이벤트·주기는 불변 결과(details)에, Signal·Waveform 시계열은 Object Storage(time_series_*)에 저장한다.
-- 기존 gait_results(초기 설계, Assessment 연결·quality_score)는 사용하지 않고 변경하지 않는다.

-- AlterTable
ALTER TABLE "analysis_results" ADD COLUMN     "walking_direction" VARCHAR(24),
ADD COLUMN     "walking_mode" VARCHAR(16);

-- AlterTable
ALTER TABLE "motion_sessions" ADD COLUMN     "walking_direction" VARCHAR(24),
ADD COLUMN     "walking_mode" VARCHAR(16);

-- ═════════════════════════════════════════════════════════════════════════════
-- CHECK 제약
-- ═════════════════════════════════════════════════════════════════════════════
-- 촬영 방향: 보행 후면 촬영(BACK) 추가(STEP 09 값 유지)
ALTER TABLE "motion_sessions" DROP CONSTRAINT "motion_sessions_capture_view_chk";
ALTER TABLE "motion_sessions"
  ADD CONSTRAINT "motion_sessions_capture_view_chk" CHECK (capture_view IS NULL OR capture_view IN ('FRONT', 'BACK', 'LEFT_SIDE', 'RIGHT_SIDE', 'UNKNOWN')),
  ADD CONSTRAINT "motion_sessions_walking_direction_chk" CHECK (
    walking_direction IS NULL OR walking_direction IN ('IMAGE_LEFT_TO_RIGHT', 'IMAGE_RIGHT_TO_LEFT', 'TOWARDS_CAMERA', 'AWAY_FROM_CAMERA', 'UNKNOWN')
  ),
  ADD CONSTRAINT "motion_sessions_walking_mode_chk" CHECK (walking_mode IS NULL OR walking_mode IN ('OVERGROUND', 'TREADMILL', 'UNKNOWN')),
  -- 보행 프로토콜은 두 값을 함께 기록한다(한쪽만 있는 세션 금지)
  ADD CONSTRAINT "motion_sessions_walking_pair_chk" CHECK ((walking_direction IS NULL) = (walking_mode IS NULL));

-- ai_jobs: GAIT_ANALYSIS 대상은 Assessment(초기 설계) 또는 좌표 기록 세션(STEP 12)
ALTER TABLE "ai_jobs" DROP CONSTRAINT "ai_jobs_target_matches_type_chk";
ALTER TABLE "ai_jobs"
  ADD CONSTRAINT "ai_jobs_target_matches_type_chk" CHECK (
    CASE job_type
      WHEN 'POSTURE_ANALYSIS'        THEN assessment_id IS NOT NULL OR motion_session_id IS NOT NULL
      WHEN 'GAIT_ANALYSIS'           THEN assessment_id IS NOT NULL OR motion_session_id IS NOT NULL
      WHEN 'MOTION_ANALYSIS'         THEN motion_session_id IS NOT NULL
      WHEN 'TRANSCRIPTION'           THEN consultation_id IS NOT NULL
      WHEN 'NOTE_GENERATION'         THEN consultation_id IS NOT NULL
      WHEN 'KNOWLEDGE_INDEXING'      THEN knowledge_document_id IS NOT NULL
      WHEN 'REPORT_GENERATION'       THEN report_id IS NOT NULL
      WHEN 'PIPELINE_CHECK'          THEN TRUE
      WHEN 'POSE_ESTIMATION'         THEN input_file_id IS NOT NULL
      WHEN 'EXERCISE_CLASSIFICATION' THEN motion_session_id IS NOT NULL
      ELSE FALSE
    END
  );

-- 좌표 세션 기반 결과: STEP 09·10·11 규칙 그대로 + GAIT_ANALYSIS
ALTER TABLE "analysis_results" DROP CONSTRAINT "analysis_results_posture_fields_chk";
ALTER TABLE "analysis_results"
  ADD CONSTRAINT "analysis_results_posture_fields_chk" CHECK (
    motion_session_id IS NULL OR (
      analysis_type = 'POSTURE_ANALYSIS'
      AND jsonb_typeof(details) = 'object'
      AND algorithm_version IS NOT NULL AND metric_definition_version IS NOT NULL AND quality_config_version IS NOT NULL
      AND capture_protocol_version IS NOT NULL
      AND capture_view IN ('FRONT', 'LEFT_SIDE', 'RIGHT_SIDE', 'UNKNOWN')
      AND quality_status IN ('SUFFICIENT_DATA', 'PARTIAL_DATA', 'INSUFFICIENT_DATA')
      AND input_manifest_hash ~ '^[0-9a-f]{64}$' AND configuration_hash ~ '^[0-9a-f]{64}$'
    ) OR (
      analysis_type = 'MOTION_ANALYSIS'
      AND jsonb_typeof(details) = 'object'
      AND algorithm_version IS NOT NULL AND metric_definition_version IS NOT NULL AND quality_config_version IS NOT NULL
      AND capture_protocol_version IS NOT NULL
      AND capture_view IN ('FRONT', 'LEFT_SIDE', 'RIGHT_SIDE', 'UNKNOWN')
      AND quality_status IN ('VALID', 'LIMITED', 'INSUFFICIENT_DATA', 'UNSUPPORTED_PROTOCOL', 'NOT_ANALYZABLE')
      AND input_manifest_hash ~ '^[0-9a-f]{64}$' AND configuration_hash ~ '^[0-9a-f]{64}$'
      AND exercise_definition_id IS NOT NULL
      AND exercise_type IN ('ELBOW_FLEXION_EXTENSION', 'KNEE_FLEXION_EXTENSION', 'LATERAL_ARM_RAISE')
      AND analyzed_body_side IN ('LEFT', 'RIGHT')
      AND time_series_object_key IS NOT NULL AND time_series_sha256 ~ '^[0-9a-f]{64}$' AND time_series_size_bytes > 0
    ) OR (
      analysis_type = 'EXERCISE_CLASSIFICATION'
      AND jsonb_typeof(details) = 'object'
      AND capture_view IN ('FRONT', 'LEFT_SIDE', 'RIGHT_SIDE', 'UNKNOWN')
      AND input_manifest_hash ~ '^[0-9a-f]{64}$'
      AND classification_model_id IS NOT NULL
      AND classification_model_checksum ~ '^[0-9a-f]{64}$'
      AND classification_status IN ('CLASSIFIED', 'UNCERTAIN', 'UNKNOWN', 'MIXED_MOTION', 'INSUFFICIENT_DATA', 'NO_POSE', 'UNSUPPORTED_PROTOCOL')
      AND (classification_status = 'CLASSIFIED') = (predicted_exercise_type IS NOT NULL)
      AND (predicted_exercise_type IS NULL OR predicted_exercise_type IN ('ELBOW_FLEXION_EXTENSION', 'KNEE_FLEXION_EXTENSION', 'LATERAL_ARM_RAISE', 'IDLE', 'OTHER_MOTION'))
    ) OR (
      analysis_type = 'GAIT_ANALYSIS'
      AND jsonb_typeof(details) = 'object'
      AND algorithm_version IS NOT NULL AND capture_protocol_version IS NOT NULL
      AND capture_view IN ('FRONT', 'BACK', 'LEFT_SIDE', 'RIGHT_SIDE', 'UNKNOWN')
      AND walking_direction IN ('IMAGE_LEFT_TO_RIGHT', 'IMAGE_RIGHT_TO_LEFT', 'TOWARDS_CAMERA', 'AWAY_FROM_CAMERA', 'UNKNOWN')
      AND walking_mode IN ('OVERGROUND', 'TREADMILL', 'UNKNOWN')
      AND quality_status IN ('VALID', 'LIMITED', 'INSUFFICIENT_DATA', 'UNSUPPORTED_PROTOCOL', 'NOT_ANALYZABLE')
      AND input_manifest_hash ~ '^[0-9a-f]{64}$' AND configuration_hash ~ '^[0-9a-f]{64}$'
      -- 시계열은 있으면 키·해시·크기를 모두, 없으면(프로토콜 미지원 등) 모두 비움
      AND (
        (time_series_object_key IS NOT NULL AND time_series_sha256 ~ '^[0-9a-f]{64}$' AND time_series_size_bytes > 0)
        OR (time_series_object_key IS NULL AND time_series_sha256 IS NULL AND time_series_size_bytes IS NULL)
      )
    )
  ),
  -- 보행 프로토콜 컬럼은 GAIT_ANALYSIS 결과에서만 사용
  ADD CONSTRAINT "analysis_results_gait_fields_type_chk" CHECK (
    analysis_type = 'GAIT_ANALYSIS' OR (walking_direction IS NULL AND walking_mode IS NULL)
  );
