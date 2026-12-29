"""운동 분석 오류.

- 입력·계약 위반(파일 손상, 잘못된 설정, 좌표계 불일치)은 실행 실패(EngineInputError 계열, 재시도 불가)다.
- 유효 데이터 부족은 오류가 아니다: 결과의 qualityStatus(INSUFFICIENT_DATA 등)로 정상 반환한다.
"""

from __future__ import annotations

from app.engines.base import EngineInputError


class ExerciseAnalysisError(EngineInputError):
    """운동 분석 입력 오류. code는 백엔드 오류 코드 체계(문서 70)와 같다."""

    def __init__(self, code: str, message: str = "") -> None:
        super().__init__(message or code)
        self.code = code


class InvalidExerciseConfiguration(ExerciseAnalysisError):
    def __init__(self, message: str) -> None:
        super().__init__("INVALID_EXERCISE_CONFIGURATION", message)


class ExerciseNotSupported(ExerciseAnalysisError):
    def __init__(self, message: str) -> None:
        super().__init__("EXERCISE_ANALYSIS_NOT_SUPPORTED", message)


class ReferenceChecksumMismatch(ExerciseAnalysisError):
    def __init__(self) -> None:
        super().__init__("ARTIFACT_CHECKSUM_MISMATCH", "reference motion checksum mismatch")


class SegmentationError(ExerciseAnalysisError):
    """반복 구간이 겹치거나 시간 순서가 잘못됨 — 알고리즘 불변식 위반(분석 오류)."""

    def __init__(self, message: str) -> None:
        super().__init__("ANALYSIS_INVARIANT_VIOLATION", message)
