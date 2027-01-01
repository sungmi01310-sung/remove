"""STEP 20 평가 도구: 동의 기록, 정답 표시 형식과 일치도."""

from __future__ import annotations

import datetime as dt

import pytest

from evaluation.annotation.agreement import compare, kappa, load, match_points
from evaluation.speech.pause import first_word_kept
from evaluation.speech.run import NEG_RE
from evaluation.volunteer.consent import ITEMS, Store

HEAD = "recordingId,annotatorId,source,eventType,timeMs,endMs,label,confidence,note\n"
ALL = dict.fromkeys(ITEMS, True)


def test_required_consent_cannot_be_skipped(tmp_path):
    s = Store(tmp_path)
    with pytest.raises(PermissionError):
        s.enroll({**ALL, "ADULT": False}, 30)
    with pytest.raises(ValueError, match="every consent item"):
        s.enroll({"ADULT": True}, 30)
    assert s.participants() == []


def test_training_use_is_separate_from_evaluation(tmp_path):
    s = Store(tmp_path)
    pid = s.enroll({**ALL, "TRAINING_USE": False}, 30)
    assert s.usable(pid, "EVALUATION_USE")
    assert not s.usable(pid, "TRAINING_USE")


def test_withdrawal_erases_files_and_blocks_new_ones(tmp_path):
    s = Store(tmp_path / "store")
    src = tmp_path / "hong-gildong.json"
    src.write_text("{}", encoding="utf-8")
    pid = s.enroll(ALL, 30)
    row = s.add(pid, src, "ELBOW_FLEXION_EXTENSION")
    assert "hong" not in row["file"]
    assert s.erase(pid, "WITHDRAWN") == 1
    assert [f.name for f in s.path(pid).iterdir()] == ["consent.json"]
    with pytest.raises(PermissionError):
        s.add(pid, src, "ELBOW_FLEXION_EXTENSION")


def test_expired_participants_are_purged(tmp_path, monkeypatch):
    s = Store(tmp_path)
    pid = s.enroll(ALL, 10)
    later = dt.datetime.now(dt.UTC) + dt.timedelta(days=12)
    monkeypatch.setattr("evaluation.volunteer.consent.now", lambda: later)
    assert not s.usable(pid)
    assert s.purge_expired() == [pid]
    assert s.read(pid)["status"] == "EXPIRED"


def test_participant_id_cannot_escape_the_folder(tmp_path):
    with pytest.raises(ValueError, match="participant"):
        Store(tmp_path).path("P-../../x")


def test_model_output_is_not_accepted_as_ground_truth(tmp_path):
    f = tmp_path / "a.csv"
    f.write_text(HEAD + "r1,m1,MODEL,REP_START,100,,,HIGH,\n", encoding="utf-8")
    with pytest.raises(ValueError, match="HUMAN"):
        load(f)


def test_point_matching_is_one_to_one_and_closest():
    assert match_points([100, 200], [110], 50) == [(100, 110)]
    assert match_points([100, 140], [135, 139], 50) == [(100, 135), (140, 139)]
    assert match_points([100], [300], 50) == []


def test_agreement_report(tmp_path):
    a, b = tmp_path / "a.csv", tmp_path / "b.csv"
    a.write_text(
        HEAD + "r1,A1,HUMAN,REP_START,100,,,HIGH,\nr1,A1,HUMAN,ACTIVITY,0,1000,SQUAT,HIGH,\n", encoding="utf-8"
    )
    b.write_text(HEAD + "r1,B1,HUMAN,REP_START,140,,,HIGH,\nr1,B1,HUMAN,ACTIVITY,0,500,SQUAT,HIGH,\n", encoding="utf-8")
    r = compare(load(a), load(b), 100)
    assert r["events"]["REP_START"]["agreementF1"] == 1.0
    assert r["events"]["REP_START"]["meanDiffMs"] == 40
    assert r["activity"]["agreement"] == 0.5


def test_kappa_known_value():
    pairs = [("a", "a")] * 20 + [("a", "b")] * 5 + [("b", "a")] * 10 + [("b", "b")] * 15
    assert kappa(pairs) == 0.4
    assert kappa([("a", "a")]) is None


@pytest.mark.parametrize(
    ("text", "negative"),
    [
        ("해안 도시입니다", False),
        ("권고안 중 하나", False),
        ("조금 안된다", True),
        ("조금 안 된다", True),
        ("아프지 않다", True),
    ],
)
def test_negation_rule_ignores_words_that_end_with_an(text, negative):
    assert bool(NEG_RE.search(text + " ")) is negative


def test_first_word_check():
    assert first_word_kept("열번이 아니라 다섯 번", "앞 문장입니다 열번이 아니라 다섯 번")
    assert not first_word_kept("열번이 아니라 다섯 번", "앞 문장입니다 아니라 다섯 번")
