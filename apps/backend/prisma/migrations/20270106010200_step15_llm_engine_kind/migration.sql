-- STEP 15: 분석 결과 엔진 종류에 LLM 추가(NOTE_GENERATION 결과 메타데이터 — 일지 본문은 therapy_notes에만 저장).
-- LLM 결과는 실제 실행한 모델 ID가 있어야 한다(Mock은 model_version이 null).
ALTER TABLE "analysis_results" DROP CONSTRAINT "analysis_results_engine_kind_chk";
ALTER TABLE "analysis_results"
  ADD CONSTRAINT "analysis_results_engine_kind_chk" CHECK (engine_kind IN ('NUMERIC_CHECK', 'AI_MODEL', 'GEOMETRY_ALGORITHM', 'LLM')),
  ADD CONSTRAINT "analysis_results_llm_fields_chk" CHECK (
    (engine_kind = 'LLM') = (analysis_type = 'NOTE_GENERATION') AND (engine_kind <> 'LLM' OR model_name IS NOT NULL)
  );
