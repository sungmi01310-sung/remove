"""Prometheus 지표 (앱 인스턴스별 CollectorRegistry).

Label에는 환자·사용자·작업·요청 ID를 넣지 않는다(카디널리티·개인정보). analysis_type·outcome·error_code처럼
값의 종류가 정해진 항목만 사용한다. 실제 모델이 없으므로 GPU·정확도 지표는 만들지 않는다.
"""

from __future__ import annotations

from dataclasses import dataclass

from prometheus_client import CollectorRegistry, Counter, Gauge, Histogram

_BUCKETS = (0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60)


@dataclass
class AiMetrics:
    registry: CollectorRegistry
    execution_total: Counter
    execution_duration: Histogram
    execution_errors: Counter
    in_flight: Gauge
    capacity_rejections: Counter
    internal_auth_failures: Counter
    storage_errors: Counter
    # STEP 09 자세 분석(라벨: 세션 품질 상태·Metric 코드처럼 종류가 정해진 값만)
    posture_analysis_total: Counter
    posture_analysis_failed: Counter
    posture_analysis_duration: Histogram
    posture_valid_frame_ratio: Histogram
    posture_metrics_unavailable: Counter
    # STEP 10 운동 동작 분석(라벨: 운동 유형·품질 상태·오류 코드처럼 종류가 정해진 값만 — 환자·좌표 정보 없음)
    exercise_analysis_total: Counter
    exercise_analysis_failed: Counter
    exercise_analysis_duration: Histogram
    exercise_repetitions_detected: Histogram
    exercise_valid_angle_ratio: Histogram
    exercise_comparison_total: Counter
    # STEP 14 상담 음성 전사(라벨: 결과 상태·사유 코드·모델 ID처럼 종류가 정해진 값만 — 환자·상담 내용 없음)
    stt_jobs_total: Counter
    stt_jobs_failed_total: Counter
    stt_inference_duration_seconds: Histogram
    stt_audio_duration_seconds: Histogram
    stt_real_time_factor: Histogram
    stt_model_load_duration_seconds: Histogram
    stt_active_jobs: Gauge
    stt_audio_validation_rejections_total: Counter
    # STEP 15 LLM 치료 일지 초안(라벨: 모델 ID·사유 코드·Token 종류만 — 환자·상담 내용·Prompt 없음)
    llm_generation_total: Counter
    llm_generation_failed_total: Counter
    llm_generation_duration_seconds: Histogram
    llm_tokens_total: Counter
    llm_schema_retries_total: Counter
    llm_fact_rejections_total: Counter
    llm_active_generations: Gauge
    # STEP 16 Knowledge AI(라벨: 단계·상태·사유 코드·모델 ID·전략만 — 질문·문서·기관·사용자 정보 없음)
    rag_operations_total: Counter
    rag_operation_duration_seconds: Histogram
    rag_errors_total: Counter
    rag_chunks_created_total: Counter
    rag_embeddings_total: Counter
    rag_retrieval_total: Counter
    rag_rerank_duration_seconds: Histogram
    rag_generation_duration_seconds: Histogram
    rag_answers_total: Counter
    rag_claim_rejections_total: Counter
    rag_citations_total: Counter
    # STEP 17 AI Copilot(라벨: Node·Prompt·상태·사유 코드만 — 실행 ID·환자·요청 없음)
    agent_runs_total: Counter
    agent_run_duration_seconds: Histogram
    agent_node_duration_seconds: Histogram
    agent_node_errors_total: Counter
    agent_llm_duration_seconds: Histogram
    agent_llm_calls_total: Counter
    agent_llm_tokens_total: Counter
    agent_checkpoint_errors_total: Counter
    agent_active_runs: Gauge
    # STEP 20 모델 메모리 관리(라벨: 모델 ID·사건 종류만)
    model_events_total: Counter
    model_load_duration_seconds: Histogram
    model_resident_bytes: Gauge


def build_metrics() -> AiMetrics:
    registry = CollectorRegistry(auto_describe=True)
    return AiMetrics(
        registry=registry,
        model_events_total=Counter(
            "ai_model_events_total", "모델 로드·해제·거절 수", ["model_id", "event"], registry=registry
        ),
        model_load_duration_seconds=Histogram(
            "ai_model_load_duration_seconds",
            "모델 로드 시간(초)",
            ["model_id"],
            buckets=(0.01, 0.05, 0.1, 0.5, 1, 2, 5, 10, 30),
            registry=registry,
        ),
        model_resident_bytes=Gauge("ai_model_resident_bytes", "올라가 있는 모델이 쓰는 상주 메모리", registry=registry),
        execution_total=Counter(
            "remove_ai_execution_total", "분석 실행 요청 수", ["analysis_type", "outcome"], registry=registry
        ),
        execution_duration=Histogram(
            "remove_ai_execution_duration_seconds",
            "분석 실행 시간(초)",
            ["analysis_type"],
            buckets=_BUCKETS,
            registry=registry,
        ),
        execution_errors=Counter(
            "remove_ai_execution_errors_total", "분석 실행 오류 수", ["analysis_type", "error_code"], registry=registry
        ),
        in_flight=Gauge("remove_ai_execution_in_flight", "현재 실행 중인 분석 수", registry=registry),
        capacity_rejections=Counter(
            "remove_ai_capacity_rejections_total", "동시 처리 한도 초과로 거절된 요청 수", registry=registry
        ),
        internal_auth_failures=Counter(
            "remove_ai_internal_auth_failures_total", "내부 서비스 인증 실패 수", registry=registry
        ),
        storage_errors=Counter(
            "remove_ai_storage_errors_total", "Object Storage 오류 수", ["operation"], registry=registry
        ),
        posture_analysis_total=Counter(
            "remove_posture_analysis_total", "자세 분석 완료 수(품질 상태별)", ["quality_status"], registry=registry
        ),
        posture_analysis_failed=Counter(
            "remove_posture_analysis_failed_total", "자세 분석 실패 수", ["error_code"], registry=registry
        ),
        posture_analysis_duration=Histogram(
            "remove_posture_analysis_duration_seconds", "자세 분석 실행 시간(초)", buckets=_BUCKETS, registry=registry
        ),
        posture_valid_frame_ratio=Histogram(
            "remove_posture_valid_frame_ratio",
            "분석 구간 중 유효 Metric이 하나 이상인 프레임 비율",
            buckets=(0.1, 0.3, 0.5, 0.7, 0.8, 0.9, 0.95, 1.0),
            registry=registry,
        ),
        posture_metrics_unavailable=Counter(
            "remove_posture_metrics_unavailable_total", "측정 불가 Metric 수", ["metric_code"], registry=registry
        ),
        exercise_analysis_total=Counter(
            "remove_exercise_analysis_total",
            "운동 동작 분석 완료 수",
            ["exercise_type", "quality_status"],
            registry=registry,
        ),
        exercise_analysis_failed=Counter(
            "remove_exercise_analysis_failed_total", "운동 동작 분석 실패 수", ["error_code"], registry=registry
        ),
        exercise_analysis_duration=Histogram(
            "remove_exercise_analysis_duration_seconds",
            "운동 동작 분석 실행 시간(초)",
            ["exercise_type"],
            buckets=_BUCKETS,
            registry=registry,
        ),
        exercise_repetitions_detected=Histogram(
            "remove_exercise_repetitions_detected",
            "분석당 완료 반복 수(엔지니어링 기준)",
            buckets=(0, 1, 2, 3, 5, 8, 10, 15, 20, 30, 50),
            registry=registry,
        ),
        exercise_valid_angle_ratio=Histogram(
            "remove_exercise_valid_angle_ratio",
            "Timestamp가 유효한 프레임 중 관절 각도를 계산한 비율",
            buckets=(0.1, 0.3, 0.5, 0.7, 0.8, 0.9, 0.95, 1.0),
            registry=registry,
        ),
        exercise_comparison_total=Counter(
            "remove_exercise_reference_comparison_total", "Reference 비교 상태 수", ["status"], registry=registry
        ),
        stt_jobs_total=Counter("ai_stt_jobs_total", "STT 실행 수", ["model_id", "quality_status"], registry=registry),
        stt_jobs_failed_total=Counter("ai_stt_jobs_failed_total", "STT 실패 수", ["error_code"], registry=registry),
        stt_inference_duration_seconds=Histogram(
            "ai_stt_inference_duration_seconds",
            "Whisper 추론 시간(초)",
            ["model_id"],
            buckets=(0.5, 1, 2, 5, 10, 20, 30, 60, 120, 300, 600),
            registry=registry,
        ),
        stt_audio_duration_seconds=Histogram(
            "ai_stt_audio_duration_seconds",
            "전사한 음성 길이(초)",
            buckets=(1, 5, 10, 30, 60, 120, 300, 600, 900),
            registry=registry,
        ),
        stt_real_time_factor=Histogram(
            "ai_stt_real_time_factor",
            "전체 처리 시간 / 음성 길이",
            ["model_id"],
            buckets=(0.05, 0.1, 0.25, 0.5, 1, 2, 4, 8),
            registry=registry,
        ),
        stt_model_load_duration_seconds=Histogram(
            "ai_stt_model_load_duration_seconds",
            "모델 로드 시간(초, Cold Start)",
            ["model_id"],
            buckets=(0.1, 0.5, 1, 2, 5, 10, 30),
            registry=registry,
        ),
        stt_active_jobs=Gauge("ai_stt_active_jobs", "진행 중 STT 수", registry=registry),
        stt_audio_validation_rejections_total=Counter(
            "ai_stt_audio_validation_rejections_total", "음성 검증 거부 수", ["reason"], registry=registry
        ),
        llm_generation_total=Counter(
            "ai_llm_generation_total", "LLM 초안 생성 성공 수", ["model_id"], registry=registry
        ),
        llm_generation_failed_total=Counter(
            "ai_llm_generation_failed_total", "LLM 초안 생성 실패 수", ["error_code"], registry=registry
        ),
        llm_generation_duration_seconds=Histogram(
            "ai_llm_generation_duration_seconds",
            "LLM 호출 합계 시간(초)",
            ["model_id"],
            buckets=(1, 5, 15, 30, 60, 120, 300, 600, 1200, 1800, 3600),
            registry=registry,
        ),
        llm_tokens_total=Counter(
            "ai_llm_tokens_total", "Provider가 보고한 Token 수", ["model_id", "kind"], registry=registry
        ),
        llm_schema_retries_total=Counter(
            "ai_llm_schema_retries_total", "구조화 출력 재시도 수", ["model_id"], registry=registry
        ),
        llm_fact_rejections_total=Counter(
            "ai_llm_fact_rejections_total", "검증에서 거절된 사실 후보 수", ["reason"], registry=registry
        ),
        llm_active_generations=Gauge("ai_llm_active_generations", "진행 중 LLM 생성 수", registry=registry),
        agent_runs_total=Counter("agent_runs_total", "Graph 실행 종료 수", ["mode", "status"], registry=registry),
        agent_run_duration_seconds=Histogram(
            "agent_run_duration_seconds",
            "Graph 실행 시간(초, 검토 대기 제외)",
            ["mode"],
            buckets=(0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 120, 300, 600, 1200),
            registry=registry,
        ),
        agent_node_duration_seconds=Histogram(
            "agent_node_duration_seconds",
            "Graph Node 실행 시간(초)",
            ["node"],
            buckets=(0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 5, 10, 30, 60, 120, 300),
            registry=registry,
        ),
        agent_node_errors_total=Counter(
            "agent_node_errors_total", "Graph Node 오류 수", ["node", "error_code"], registry=registry
        ),
        agent_llm_duration_seconds=Histogram(
            "agent_llm_duration_seconds",
            "Agent LLM 호출 시간(초)",
            ["prompt"],
            buckets=(1, 2.5, 5, 10, 20, 30, 60, 120, 300, 600),
            registry=registry,
        ),
        agent_llm_calls_total=Counter(
            "agent_llm_calls_total", "Agent LLM 호출 수", ["prompt", "outcome"], registry=registry
        ),
        agent_llm_tokens_total=Counter("agent_llm_tokens_total", "Agent LLM Token 수", ["kind"], registry=registry),
        agent_checkpoint_errors_total=Counter(
            "agent_checkpoint_errors_total", "Checkpoint 저장·조회 실패 수", registry=registry
        ),
        agent_active_runs=Gauge("agent_active_runs", "실행 중인 Graph 수", registry=registry),
        rag_operations_total=Counter(
            "rag_operations_total", "Knowledge AI 단계별 실행 수", ["operation", "outcome"], registry=registry
        ),
        rag_operation_duration_seconds=Histogram(
            "rag_operation_duration_seconds",
            "Knowledge AI 단계별 실행 시간(초)",
            ["operation"],
            buckets=(0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 120, 300, 600),
            registry=registry,
        ),
        rag_errors_total=Counter(
            "rag_errors_total", "Knowledge AI 오류 수", ["operation", "error_code"], registry=registry
        ),
        rag_chunks_created_total=Counter("rag_chunks_created_total", "생성한 Chunk 수", registry=registry),
        rag_embeddings_total=Counter(
            "rag_embeddings_total", "계산한 임베딩 수", ["model_id", "purpose"], registry=registry
        ),
        rag_retrieval_total=Counter(
            "rag_retrieval_total", "순위 결합 실행 수(실제 실행한 전략)", ["strategy"], registry=registry
        ),
        rag_rerank_duration_seconds=Histogram(
            "rag_rerank_duration_seconds",
            "리랭킹 시간(초)",
            buckets=(0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60),
            registry=registry,
        ),
        rag_generation_duration_seconds=Histogram(
            "rag_generation_duration_seconds",
            "답변 LLM 호출 시간(초)",
            buckets=(1, 5, 15, 30, 60, 120, 300, 600, 1200),
            registry=registry,
        ),
        rag_answers_total=Counter("rag_answers_total", "답변 결과 상태 수", ["status"], registry=registry),
        rag_claim_rejections_total=Counter(
            "rag_claim_rejections_total", "근거 검증에서 제외한 주장 수", ["reason"], registry=registry
        ),
        rag_citations_total=Counter("rag_citations_total", "인용 검증 결과 수", ["result"], registry=registry),
    )
