from __future__ import annotations

from app.ml.exercise_classification.package import ModelUnavailable


class AudioInvalid(ValueError):
    """음성 입력 거부(재시도해도 같음). code: AUDIO_* 사유 코드."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


class SttModelUnavailable(ModelUnavailable):
    """STT 모델 없음·체크섬 불일치·로드 실패(가짜 결과를 만들지 않는다)."""
