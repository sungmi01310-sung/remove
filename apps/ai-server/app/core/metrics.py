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


def build_metrics() -> AiMetrics:
    registry = CollectorRegistry(auto_describe=True)
    return AiMetrics(
        registry=registry,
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
    )
