"""Segment·Word 정리, Timestamp 검증, 품질 Flag·상태(원본 출력은 바꾸지 않는다).

- Timestamp는 모델 값을 ms로 바꿔 그대로 저장한다(재배치하지 않음).
  범위를 벗어나거나 순서·겹침 문제가 있으면 Flag만 단다.
- Word probability는 모델의 토큰 확률이다(단어 정확도·의료 신뢰도가 아님). 없으면 null.
- REPETITION_SUSPECTED: 압축비(Whisper 지표) 또는 같은 3어절 묶음 3회 이상 반복. 모든 환각을 찾는다고 주장하지 않는다.
- 겹침 발화(OVERLAPPING_SPEECH_SUSPECTED)는 검출 알고리즘이 없어 구현하지 않았다.
"""

from __future__ import annotations

from collections import Counter
from typing import Any

from app.speech.constants import (
    AVG_LOGPROB_LOW,
    CLIPPING_RATIO_MAX,
    COMPRESSION_RATIO_HIGH,
    LANGUAGE_PROB_LOW,
    LOW_RMS_DBFS,
    LOW_SPEECH_COVERAGE,
    MIN_AUDIO_MS,
    NO_SPEECH_PROB_HIGH,
    REPEAT_COUNT,
    REPEAT_NGRAM,
    TIMESTAMP_TOLERANCE_MS,
)
from app.speech.terminology import critical_spans


def _ms(sec: float | None) -> int | None:
    return None if sec is None else int(round(sec * 1000))


def repetition_suspected(text: str, compression_ratio: float | None) -> bool:
    if compression_ratio is not None and compression_ratio > COMPRESSION_RATIO_HIGH:
        return True
    toks = text.split()
    grams = Counter(tuple(toks[i : i + REPEAT_NGRAM]) for i in range(max(0, len(toks) - REPEAT_NGRAM + 1)))
    if grams and max(grams.values()) >= REPEAT_COUNT:
        return True
    # 같은 문자(문장부호 포함)가 연속 20회 이상
    run, prev = 0, ""
    for ch in text:
        run = run + 1 if ch == prev else 1
        prev = ch
        if run >= 20:
            return True
    return False


def build_segments(raw_segments: list[Any], audio_ms: float) -> tuple[list[dict[str, Any]], bool]:
    """faster-whisper Segment 목록 → 계약 Segment. (segments, timestamp_uncertain)."""
    segs: list[dict[str, Any]] = []
    any_uncertain = False
    prev_end = -1
    for i, s in enumerate(raw_segments):
        start, end = _ms(s.start), _ms(s.end)
        text = s.text.strip()
        flags: list[str] = []
        words = []
        for w in s.words or []:
            ws, we = _ms(w.start), _ms(w.end)
            words.append(
                {
                    "word": w.word,
                    "startMs": ws,
                    "endMs": we,
                    "probability": None if w.probability is None else round(float(w.probability), 4),
                }
            )
        uncertain = (
            start is None
            or end is None
            or start < 0
            or end < start
            or end > audio_ms + TIMESTAMP_TOLERANCE_MS
            or start < prev_end - TIMESTAMP_TOLERANCE_MS
            or any(
                wd["startMs"] is not None
                and (
                    wd["startMs"] < (start or 0) - TIMESTAMP_TOLERANCE_MS
                    or (wd["endMs"] or 0) > (end or 0) + TIMESTAMP_TOLERANCE_MS
                )
                for wd in words
            )
        )
        if uncertain:
            flags.append("TIMESTAMP_UNCERTAIN")
            any_uncertain = True
        if s.avg_logprob is not None and s.avg_logprob < AVG_LOGPROB_LOW:
            flags.append("LOW_MODEL_SCORE")
        if s.no_speech_prob is not None and s.no_speech_prob > NO_SPEECH_PROB_HIGH:
            flags.append("NO_SPEECH_PROBABILITY_HIGH")
        if repetition_suspected(text, s.compression_ratio):
            flags.append("REPETITION_SUSPECTED")
        spans = critical_spans(text)
        if spans:
            flags.append("CRITICAL_TERM_REVIEW_REQUIRED")
        segs.append(
            {
                "segmentIndex": i,
                "startMs": start,
                "endMs": end,
                "text": text,
                "avgLogprob": None if s.avg_logprob is None else round(float(s.avg_logprob), 4),
                "noSpeechProb": None if s.no_speech_prob is None else round(float(s.no_speech_prob), 4),
                "compressionRatio": None if s.compression_ratio is None else round(float(s.compression_ratio), 4),
                "temperature": None if s.temperature is None else float(s.temperature),
                "qualityFlags": flags,
                "criticalSpans": spans,
                "words": words,
            }
        )
        prev_end = max(prev_end, end or 0)
    return segs, any_uncertain


SILENCE_SPAN_MS = 2000


def flag_segments_spanning_silence(segments: list[dict[str, Any]], vad: list[tuple[float, float]]) -> int:
    """VAD 무음 구간(≥ 2초)을 통째로 품은 세그먼트에 TIMESTAMP_UNCERTAIN을 단다.

    faster-whisper는 VAD로 무음을 잘라 이어 붙여 디코딩하므로, 긴 무음 양쪽 발화가 한 세그먼트로 합쳐질 수 있다
    (평가에서 실제 관찰 — 문서 112). 세그먼트 시작·끝은 맞아도 안쪽 문장의 시작 시각은 세그먼트 단위로 알 수 없다.
    """
    gaps = [(vad[i][1], vad[i + 1][0]) for i in range(len(vad) - 1) if vad[i + 1][0] - vad[i][1] >= SILENCE_SPAN_MS]
    n = 0
    for s in segments:
        if s["startMs"] is None or s["endMs"] is None:
            continue
        if (
            any(s["startMs"] <= g0 and g1 <= s["endMs"] for g0, g1 in gaps)
            and "TIMESTAMP_UNCERTAIN" not in s["qualityFlags"]
        ):
            s["qualityFlags"].append("TIMESTAMP_UNCERTAIN")
            n += 1
    return n


def assess(
    segments: list[dict[str, Any]],
    signal: dict[str, Any],
    audio_ms: float,
    speech_ms: float,
    language: str | None,
    language_probability: float | None,
    auto_language: bool,
) -> tuple[str, list[str]]:
    """전사 전체 품질 상태·Flag. 상태는 신호·모델 메타데이터 관찰 결과이며 내용의 정확성 보장이 아니다."""
    flags: list[str] = []
    if audio_ms < MIN_AUDIO_MS:
        return "INSUFFICIENT_AUDIO", ["INSUFFICIENT_AUDIO"]
    rms_db = signal.get("rmsDbfs")
    if rms_db is None or rms_db < LOW_RMS_DBFS:
        flags.append("LOW_AUDIO_LEVEL")
    if (signal.get("clippingRatio") or 0) > CLIPPING_RATIO_MAX:
        flags.append("EXCESSIVE_CLIPPING")
    coverage = speech_ms / audio_ms if audio_ms else 0.0
    if speech_ms <= 0 or not any(s["text"] for s in segments):
        flags.append("NO_SPEECH_DETECTED")
        return "NO_SPEECH", sorted(set(flags))
    if coverage < LOW_SPEECH_COVERAGE:
        flags.append("LOW_SPEECH_COVERAGE")
    for key in ("LOW_MODEL_SCORE", "REPETITION_SUSPECTED", "TIMESTAMP_UNCERTAIN", "CRITICAL_TERM_REVIEW_REQUIRED"):
        if any(key in s["qualityFlags"] for s in segments):
            flags.append(key)
    if auto_language and (
        language_probability is None or language_probability < LANGUAGE_PROB_LOW or language not in ("ko", "en")
    ):
        flags.append("LANGUAGE_UNCERTAIN")
    flags = sorted(set(flags))
    low = {"LOW_AUDIO_LEVEL", "EXCESSIVE_CLIPPING", "REPETITION_SUSPECTED"}
    if low & set(flags) or (
        "LOW_MODEL_SCORE" in flags
        and sum("LOW_MODEL_SCORE" in s["qualityFlags"] for s in segments) * 2 >= len(segments)
    ):
        return "LOW_QUALITY", flags
    if set(flags) - {"CRITICAL_TERM_REVIEW_REQUIRED"}:
        return "REVIEW_REQUIRED", flags
    return "VALID", flags
