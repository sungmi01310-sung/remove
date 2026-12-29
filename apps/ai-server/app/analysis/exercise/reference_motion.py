"""Reference Motion — 버전 관리되는 기준 각도 곡선과 호환성 검사·DTW 비교(문서 69).

출처(source):
    SYNTHETIC_REFERENCE            수식으로 만든 기술 검증용 곡선(정상·목표 동작 아님)
    CONSENTED_DEMO_REFERENCE       동의를 받은 데모 참여자 기록
    THERAPIST_APPROVED_REFERENCE   치료사가 승인한 기준
- 실제 환자 영상은 개발용 Reference로 쓰지 않는다. 임의의 '이상적 환자 동작'을 정상 기준으로 만들지 않는다.
- Reference를 바꾸면 새 버전을 만든다(DB). 결과에는 사용한 referenceId·referenceVersion·checksum을 남긴다.
- checksum = SHA-256(canonical JSON {angleMetric, samples, samplingIntervalMs}).
  불일치 → ARTIFACT_CHECKSUM_MISMATCH(실행 실패).
- 호환되지 않으면 비교하지 않는다(REFERENCE_INCOMPATIBLE). Reference가 없으면 전체 분석은 정상 완료하고
  비교만 COMPARISON_NOT_AVAILABLE.
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass
from typing import Any

import numpy as np
from numpy.typing import NDArray

from app.analysis.exercise.constants import ALGORITHM_VERSION, COORDINATE_SYSTEM
from app.analysis.exercise.dtw import DtwInputError, dtw
from app.analysis.exercise.exceptions import ReferenceChecksumMismatch
from app.analysis.exercise.registry import ExerciseAnalysisDefinition, canonical_json, metric_spec
from app.analysis.exercise.time_series import resample_uniform

FloatArray = NDArray[np.float64]

USABLE_APPROVAL_STATUSES = frozenset({"APPROVED", "TECHNICAL_DEMO_ONLY"})


@dataclass(frozen=True)
class ReferenceMotion:
    reference_id: str
    reference_version: int
    exercise_type: str
    exercise_definition_version: str
    body_side: str
    capture_view: str
    coordinate_system: str
    angle_convention: str
    angle_metric: str
    sampling_interval_ms: float
    samples: tuple[float, ...]
    smoothing_config: dict[str, Any]
    algorithm_version: str
    source: str
    checksum: str
    approval_status: str

    @property
    def duration_ms(self) -> float:
        return (len(self.samples) - 1) * self.sampling_interval_ms


def reference_checksum(angle_metric: str, samples: list[float] | tuple[float, ...], sampling_interval_ms: float) -> str:
    payload = {"angleMetric": angle_metric, "samples": list(samples), "samplingIntervalMs": sampling_interval_ms}
    return hashlib.sha256(canonical_json(payload).encode("utf-8")).hexdigest()


def verify_reference(ref: ReferenceMotion) -> None:
    if reference_checksum(ref.angle_metric, ref.samples, ref.sampling_interval_ms) != ref.checksum:
        raise ReferenceChecksumMismatch()


def compatibility(
    ref: ReferenceMotion,
    d: ExerciseAnalysisDefinition,
    *,
    body_side: str,
    capture_view: str,
    exercise_version_id: str | None = None,
    reference_exercise_version_id: str | None = None,
) -> list[str]:
    """비교 불가 사유 목록(빈 목록 = 호환)."""
    reasons: list[str] = []
    if ref.exercise_type != d.exercise_type:
        reasons.append("DIFFERENT_EXERCISE_TYPE")
    if ref.angle_metric != d.primary_metric:
        reasons.append("DIFFERENT_ANGLE_METRIC")
    if ref.angle_convention != metric_spec(d.primary_metric)["convention"]:
        reasons.append("DIFFERENT_ANGLE_CONVENTION")
    if ref.coordinate_system != COORDINATE_SYSTEM:
        reasons.append("INCOMPATIBLE_COORDINATE_SYSTEM")
    if ref.exercise_definition_version.split(".")[0] != d.analysis_definition_version.split(".")[0]:
        reasons.append("INCOMPATIBLE_DEFINITION_VERSION")
    if ref.algorithm_version.split(".")[0] != ALGORITHM_VERSION.split(".")[0]:
        reasons.append("INCOMPATIBLE_ALGORITHM_VERSION")
    rules = d.reference_compatibility
    if rules.require_same_capture_view and ref.capture_view != capture_view:
        reasons.append("DIFFERENT_CAPTURE_VIEW")
    if rules.require_same_body_side and ref.body_side != body_side:
        reasons.append("DIFFERENT_BODY_SIDE")
    if rules.require_same_exercise_version and exercise_version_id != reference_exercise_version_id:
        reasons.append("DIFFERENT_EXERCISE_VERSION")
    if ref.approval_status not in USABLE_APPROVAL_STATUSES:
        reasons.append("REFERENCE_NOT_APPROVED")
    if len(ref.samples) < 2:
        reasons.append("REFERENCE_TOO_SHORT")
    return reasons


def _reference_series(ref: ReferenceMotion, interval_ms: float) -> FloatArray:
    t = np.arange(len(ref.samples), dtype=np.float64) * ref.sampling_interval_ms
    _, x = resample_uniform(t, np.asarray(ref.samples, dtype=np.float64), interval_ms)
    return x


def compare_repetitions(
    ref: ReferenceMotion,
    d: ExerciseAnalysisDefinition,
    repetitions: list[dict[str, Any]],
    rep_series: dict[int, tuple[FloatArray, FloatArray]],
) -> dict[str, Any]:
    """완료된 반복마다 Reference와 DTW 비교. rep_series[repetitionIndex] = (t ms, smoothed angle)."""
    cfg = d.dtw
    reference = _reference_series(ref, cfg.resample_interval_ms)
    ref_range = float(np.max(reference) - np.min(reference))
    per_rep: list[dict[str, Any]] = []
    for r in repetitions:
        if r["status"] != "COMPLETED":
            continue
        t, y = rep_series[r["repetitionIndex"]]
        _, observed = resample_uniform(t, y, cfg.resample_interval_ms)
        entry: dict[str, Any] = {
            "repetitionIndex": r["repetitionIndex"],
            "observedSequenceLength": int(observed.size),
            "referenceSequenceLength": int(reference.size),
            "observedDurationMs": r["durationMs"],
            "durationDifferenceMs": r["durationMs"] - ref.duration_ms,
            "rangeDifference": (r["observedAngleRange"] - ref_range) if r["observedAngleRange"] is not None else None,
        }
        try:
            res = dtw(
                reference,
                observed,
                feature_scale=cfg.feature_scale_deg,
                window_ratio=cfg.window_ratio,
                max_length=cfg.max_sequence_length,
            )
        except DtwInputError as e:
            per_rep.append(
                {
                    **entry,
                    "status": "COMPARISON_NOT_AVAILABLE",
                    "reason": e.code,
                    "rawDistance": None,
                    "normalizedDistance": None,
                    "pathLength": None,
                }
            )
            continue
        if res is None:
            per_rep.append(
                {
                    **entry,
                    "status": "COMPARISON_NOT_AVAILABLE",
                    "reason": "NO_ADMISSIBLE_PATH",
                    "rawDistance": None,
                    "normalizedDistance": None,
                    "pathLength": None,
                }
            )
            continue
        per_rep.append(
            {
                **entry,
                "status": "COMPARED",
                "reason": None,
                "rawDistance": res.raw_distance,
                "normalizedDistance": res.normalized_distance,
                "pathLength": res.path_length,
                "_path": res.path,
                "_observed": observed,
            }
        )
    compared = [p for p in per_rep if p["status"] == "COMPARED"]
    alignment = None
    if compared:
        dists = np.asarray([p["normalizedDistance"] for p in compared])
        # 대표 반복: 정규화 거리가 중앙값에 가장 가까운 반복(같으면 앞 반복)
        rep_i = int(np.argmin(np.abs(dists - np.median(dists))))
        rep = compared[rep_i]
        alignment = {
            "repetitionIndex": rep["repetitionIndex"],
            "referenceSamples": [float(v) for v in reference],
            "observedSamples": [float(v) for v in rep["_observed"]],
            "path": [[int(a), int(b)] for a, b in rep["_path"]],
            "sampleIntervalMs": cfg.resample_interval_ms,
        }
    for p in per_rep:
        p.pop("_path", None)
        p.pop("_observed", None)
    summary_d = [p["normalizedDistance"] for p in compared]
    status = "COMPARED" if compared else "COMPARISON_NOT_AVAILABLE"
    return {
        "status": status,
        "reasons": [] if compared else ["NO_COMPARABLE_REPETITION"],
        "medianNormalizedDistance": float(np.median(summary_d)) if summary_d else None,
        "minNormalizedDistance": float(np.min(summary_d)) if summary_d else None,
        "maxNormalizedDistance": float(np.max(summary_d)) if summary_d else None,
        "comparedRepetitionCount": len(compared),
        "referenceDurationMs": ref.duration_ms,
        "referenceAngleRange": ref_range,
        "repetitions": per_rep,
        "alignment": alignment,
    }
