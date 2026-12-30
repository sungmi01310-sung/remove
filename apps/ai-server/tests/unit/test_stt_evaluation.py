"""STEP 14 평가 지표 — CER·WER(자체 구현과 jiwer 교차 확인)·정규화 규칙·중요 표현 오류·RTF."""

from __future__ import annotations

import pytest

from app.speech import evaluation as ev


def test_cer_basic_cases() -> None:
    assert ev.char_counts("가나다", "가나다").rate == 0
    c = ev.char_counts("가나다", "가마다")
    assert (c.substitutions, c.deletions, c.insertions) == (1, 0, 0)
    assert ev.char_counts("가나다", "가다").deletions == 1
    assert ev.char_counts("가나다", "가나다라").insertions == 1
    assert ev.char_counts("", "가").rate is None  # 빈 정답은 비율 없음(무음 평가로 별도 집계)
    assert ev.char_counts("가나", "").rate == 1.0
    # 삽입이 많으면 100%를 넘는다(자르지 않음)
    assert ev.char_counts("네", "네네네네").rate == 3.0


def test_whitespace_and_nfc() -> None:
    assert ev.char_counts(ev.normalized("오른쪽 무릎"), ev.normalized("오른쪽무릎")).deletions == 1
    assert ev.char_counts(ev.no_space("오른쪽 무릎"), ev.no_space("오른쪽무릎")).rate == 0
    decomposed = "\u1112\u1161\u11ab"  # '한'의 자모 분해형(NFD)
    assert ev.strict(decomposed) == "한"


def test_normalization_does_not_merge_meanings() -> None:
    for a, b in [("왼쪽", "오른쪽"), ("있습니다", "없습니다"), ("다섯 번", "열 번"), ("아픕니다", "아프지 않습니다")]:
        assert ev.numeral_normalized(a) != ev.numeral_normalized(b)
    assert ev.numeral_normalized("열 번이 아니라 다섯 번") == "10번이 아니라 5번"
    assert ev.numeral_normalized("십 점 중에 삼 점") == "10점 중에 3점"
    assert ev.numeral_normalized("이십 분") == "20분"


def test_matches_jiwer() -> None:
    jiwer = pytest.importorskip("jiwer")
    refs = ["오늘은 왼쪽 어깨 상태를 확인했습니다", "열 번이 아니라 다섯 번 했습니다", "네"]
    hyps = ["오늘은 오른쪽 어깨 상태를 확인 했습니다", "10번이 아니라 5번 했습니다", "네 네"]
    mine = ev.aggregate([ev.word_counts(r, h) for r, h in zip(refs, hyps, strict=True)])
    o = jiwer.process_words(refs, hyps)
    assert (mine["substitutions"], mine["deletions"], mine["insertions"]) == (
        o.substitutions,
        o.deletions,
        o.insertions,
    )
    assert mine["microRate"] == round(o.wer, 4)
    mc = ev.aggregate([ev.char_counts(r, h) for r, h in zip(refs, hyps, strict=True)])
    oc = jiwer.process_characters(refs, hyps)
    assert mc["microRate"] == round(oc.cer, 4)


def test_micro_vs_macro() -> None:
    agg = ev.aggregate([ev.char_counts("가", "나"), ev.char_counts("가나다라마바사아자차", "가나다라마바사아자차")])
    assert agg["microRate"] == round(1 / 11, 4)
    assert agg["macroRate"] == 0.5


def test_critical_errors() -> None:
    s = {"laterality": ["왼쪽"], "terms": ["무릎"]}
    e = ev.critical_errors(s, "오른쪽 무릎이 불편합니다.")
    assert e["lateralityErrors"] == 2 and e["termsFound"] == 1  # 왼쪽 누락 + 오른쪽 삽입
    n = ev.critical_errors({"numbers": ["열 번", "다섯 번"], "negation": True}, "10번이 아니라 5번 했습니다.")
    assert n["numberErrors"] == 0 and n["negationErrors"] == 0
    n2 = ev.critical_errors({"numbers": ["열 번", "다섯 번"], "negation": True}, "10번 이라 5분 했습니다.")
    assert n2["numberErrors"] == 1 and n2["negationErrors"] == 1
    neg_ins = ev.critical_errors({}, "발목을 적지 않습니다.")
    assert neg_ins["negationErrors"] == 1  # 정답에 없는 부정 삽입도 오류


def test_term_insertions() -> None:
    assert ev.term_insertions("네.", "네. 가동범위", ["가동범위", "ROM"]) == ["가동범위"]
    assert ev.term_insertions("어깨 ROM", "어깨 ROM", ["ROM"]) == []
