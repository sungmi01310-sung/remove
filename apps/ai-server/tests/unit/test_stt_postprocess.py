"""STEP 14 Segment·Timestamp·품질 Flag·중요 표현·신호 품질 — 모델 없이 결정적으로 검증."""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np

from app.speech.postprocess import assess, build_segments, flag_segments_spanning_silence, repetition_suspected
from app.speech.quality import signal_metrics
from app.speech.terminology import DOMAIN_PROMPT, DOMAIN_TERMS, critical_spans


@dataclass
class W:
    start: float
    end: float
    word: str
    probability: float | None


@dataclass
class S:
    start: float
    end: float
    text: str
    avg_logprob: float = -0.3
    no_speech_prob: float = 0.01
    compression_ratio: float = 1.0
    temperature: float = 0.0
    words: list[W] = field(default_factory=list)


def test_segments_keep_model_timestamps_and_flag_out_of_range() -> None:
    segs, unc = build_segments(
        [S(0.0, 1.2, " 네."), S(1.0, 9.9, " 끝", words=[W(1.0, 1.5, " 끝", None)])], audio_ms=3000
    )
    assert segs[0]["startMs"] == 0 and segs[0]["endMs"] == 1200
    assert segs[1]["startMs"] == 1000 and segs[1]["endMs"] == 9900  # 재배치하지 않음
    assert "TIMESTAMP_UNCERTAIN" in segs[1]["qualityFlags"] and unc
    assert segs[1]["words"][0]["probability"] is None  # 없으면 null


def test_low_score_no_speech_and_repetition_flags() -> None:
    segs, _ = build_segments(
        [
            S(0, 1, " 아", avg_logprob=-1.5),
            S(1, 2, " 음", no_speech_prob=0.9),
            S(2, 3, " 오른쪽" + "," * 40, compression_ratio=6.8),
        ],
        4000,
    )
    assert "LOW_MODEL_SCORE" in segs[0]["qualityFlags"]
    assert "NO_SPEECH_PROBABILITY_HIGH" in segs[1]["qualityFlags"]
    assert "REPETITION_SUSPECTED" in segs[2]["qualityFlags"]
    assert repetition_suspected("가 나 다 가 나 다 가 나 다", 1.0)
    assert not repetition_suspected("오른쪽 무릎이 불편합니다", 1.0)


def test_segment_spanning_long_vad_silence_is_flagged() -> None:
    """VAD로 잘린 6초 무음을 사이에 둔 두 발화가 한 세그먼트로 합쳐진 경우(평가에서 관찰) → TIMESTAMP_UNCERTAIN."""
    segs, _ = build_segments(
        [S(0.0, 11.59, " 지난주보다 걷는 시간이 조금 늘었습니다. 어제는 운동을 하지 않았습니다.")], 12000
    )
    assert flag_segments_spanning_silence(segs, [(0, 3000), (9600, 11600)]) == 1
    assert "TIMESTAMP_UNCERTAIN" in segs[0]["qualityFlags"]
    ok, _ = build_segments([S(0.0, 2.9, " 지난주보다"), S(9.6, 11.6, " 어제는")], 12000)
    assert flag_segments_spanning_silence(ok, [(0, 3000), (9600, 11600)]) == 0
    short_gap, _ = build_segments([S(0.0, 4.0, " 가 나")], 5000)
    assert flag_segments_spanning_silence(short_gap, [(0, 1500), (2500, 4000)]) == 0  # 1초 무음은 표시 안 함


def test_assess_statuses() -> None:
    sig_ok = {"rmsDbfs": -20.0, "clippingRatio": 0.0}
    segs, _ = build_segments([S(0, 1, " 걷는 시간이 늘었습니다.")], 2000)
    assert assess(segs, sig_ok, 2000, 1500, "ko", 1.0, False) == ("VALID", [])
    assert assess([], sig_ok, 2000, 0, "ko", 1.0, False)[0] == "NO_SPEECH"
    assert assess(segs, sig_ok, 200, 0, "ko", 1.0, False) == ("INSUFFICIENT_AUDIO", ["INSUFFICIENT_AUDIO"])
    status, flags = assess(segs, {"rmsDbfs": -60.0, "clippingRatio": 0.0}, 2000, 1500, "ko", 1.0, False)
    assert status == "LOW_QUALITY" and "LOW_AUDIO_LEVEL" in flags
    status, flags = assess(segs, sig_ok, 2000, 1500, "ja", 0.3, True)
    assert status == "REVIEW_REQUIRED" and "LANGUAGE_UNCERTAIN" in flags
    crit, _ = build_segments([S(0, 1, " 왼쪽 무릎이 아픕니다.")], 2000)
    status, flags = assess(crit, sig_ok, 2000, 1500, "ko", 1.0, False)
    assert status == "VALID" and flags == ["CRITICAL_TERM_REVIEW_REQUIRED"]  # 표시는 하되 신호 품질은 정상


def test_critical_spans_mark_but_do_not_correct() -> None:
    text = "왼쪽 무릎이 아프지 않고 열 번이 아니라 5번 했습니다"
    cats = {s["category"] for s in critical_spans(text)}
    assert {"LATERALITY", "BODY_PART", "PAIN", "NEGATION", "NUMBER_OR_COUNT"} <= cats
    assert critical_spans("지난주보다 걷는 시간이 조금 늘었습니다") == [] or all(
        s["category"] == "TIME_OR_DATE" for s in critical_spans("지난주보다 걷는 시간이 조금 늘었습니다")
    )


def test_domain_prompt_contains_terms_only() -> None:
    assert "ROM" in DOMAIN_TERMS and "가동범위" in DOMAIN_TERMS
    # 평가 정답 문장·환자 이름을 넣지 않는다(용어 목록만)
    assert "Elastic band 운동을 진행했습니다" not in DOMAIN_PROMPT and "습니다" not in DOMAIN_PROMPT


def test_signal_metrics_formulas() -> None:
    x = np.zeros(16000, dtype=np.float32)
    x[:8000] = 0.5
    x[100:200] = 1.0
    m = signal_metrics(x)
    rms = float(np.sqrt(np.mean(x.astype(np.float64) ** 2)))
    assert abs(m["rmsAmplitude"] - round(rms, 6)) < 1e-9
    assert m["peakAmplitude"] == 1.0
    assert m["clippingRatio"] == round(100 / 16000, 6)
    assert 0.45 < m["silenceRatio"] < 0.55
    assert signal_metrics(np.zeros(16000, dtype=np.float32))["rmsDbfs"] is None
