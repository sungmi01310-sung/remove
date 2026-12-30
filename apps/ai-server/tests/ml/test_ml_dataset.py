"""Dataset: Manifest 검증·체크섬·클래스 매핑·출처 메타데이터·참여자/Recording/원본 격리·Leakage·Augmentation."""

from __future__ import annotations

import copy
import json

import numpy as np
import pytest

from app.ml.exercise_classification.constants import CLASS_CODES
from tests.ml.conftest import make_recording
from training.exercise_classification.data import manifest as M
from training.exercise_classification.data.augmentation import augment_recording
from training.exercise_classification.data.build import build_split
from training.exercise_classification.data.importers import ImportError_, _check_source
from training.exercise_classification.data.recordings import frames_checksum, validate_recording
from training.exercise_classification.data.split import LeakageError, SplitError, check_leakage, participant_split


def test_manifest_is_valid_and_counts_are_separate(use_root) -> None:  # type: ignore[no-untyped-def]
    m = M.load_manifest("test-v0.0.1")
    assert m["participantCount"] == 6 and m["recordingCount"] == 30 and m["unknownEvalRecordingCount"] == 6
    assert set(m["classDistribution"]) == set(CLASS_CODES) and m["sourceDistribution"] == {"SYNTHETIC": 36}
    assert set(m["captureViewDistribution"]) == {"FRONT", "LEFT_SIDE", "RIGHT_SIDE"}
    assert m["classMapping"] == {str(i): c for i, c in enumerate(CLASS_CODES)}


def test_manifest_detects_silent_changes(use_root) -> None:  # type: ignore[no-untyped-def]
    m = json.loads(M.manifest_path("test-v0.0.1").read_text(encoding="utf-8"))
    bad = copy.deepcopy(m)
    bad["samples"][0]["label"] = "IDLE" if bad["samples"][0]["label"] != "IDLE" else "OTHER_MOTION"
    assert any("contentChecksum" in e for e in M.verify_manifest(bad))
    bad2 = copy.deepcopy(m)
    bad2["classMappingHash"] = "0" * 64
    assert "classMappingHash" in M.verify_manifest(bad2)
    bad3 = copy.deepcopy(m)
    bad3["samples"][1]["fileSha256"] = "0" * 64
    bad3["contentChecksum"] = M.content_checksum(bad3["samples"])
    assert any("file checksum" in e for e in M.verify_manifest(bad3))


def test_existing_version_cannot_be_regenerated(tiny_root) -> None:  # type: ignore[no-untyped-def]
    with pytest.raises(M.ManifestError):
        M.generate_synthetic_dataset("test-v0.0.1", 11, 6, 1, tiny_root)


def test_recording_validation_rules() -> None:
    rec = make_recording()
    assert validate_recording(rec) == []
    r = copy.deepcopy(rec)
    r["frames"][3]["relativeTimeMs"] = r["frames"][2]["relativeTimeMs"]
    r["artifactChecksum"] = frames_checksum(r["frames"])
    assert "invalid:timestampOrder" in validate_recording(r)
    r = copy.deepcopy(rec)
    r["frames"][0]["normalized"] = r["frames"][0]["normalized"][:20]
    assert "invalid:landmarks" in validate_recording(r)
    r = copy.deepcopy(rec)
    r["frames"][0]["normalized"] = None
    r["frames"][0]["detectedPoseCount"] = 1
    assert "invalid:detectedWithoutLandmarks" in validate_recording(r)
    r = {**rec, "source": "YOUTUBE"}
    assert "invalid:source" in validate_recording(r)
    r = {**rec, "email": "x@example.test"}
    assert "forbidden:email" in validate_recording(r)
    r = {**rec, "selectedExerciseType": "ELBOW_FLEXION_EXTENSION"}
    assert "forbidden:selectedExerciseType" in validate_recording(r)
    r = {**rec, "source": "CONSENTED_DEMO", "consentReference": None}
    assert "missing:consentReference" in validate_recording(r)


def test_import_requires_training_consent_or_license() -> None:
    with pytest.raises(ImportError_):
        _check_source("CONSENTED_DEMO", None, None, "IDLE")
    with pytest.raises(ImportError_):
        _check_source("LICENSED_PUBLIC_DATASET", None, None, "IDLE")
    with pytest.raises(ImportError_):
        _check_source("SYNTHETIC", None, None, "IDLE")
    with pytest.raises(ImportError_):
        _check_source("CONSENTED_DEMO", "C-1", None, "SQUAT")
    _check_source("CONSENTED_DEMO", "C-1", None, "IDLE")


def test_participant_split_isolates_groups(use_root) -> None:  # type: ignore[no-untyped-def]
    m = M.load_manifest("test-v0.0.1")
    sp = participant_split(m, 3)
    rep = check_leakage(m, sp)
    assert all(v == 0 for v in rep.values())
    g = sp["groups"]
    assert (
        not (set(g["train"]) & set(g["validation"]))
        and not (set(g["train"]) & set(g["test"]))
        and not (set(g["validation"]) & set(g["test"]))
    )
    by_id = {s["sampleId"]: s for s in m["samples"]}
    assert {by_id[i]["participantId"] for i in sp["unknownEvalSamples"]} <= set(g["test"])
    assert sp["participantIndependent"] is True and sp["counts"]["train"]["classes"].keys() == set(CLASS_CODES)


def test_leakage_check_stops_on_overlap(use_root) -> None:  # type: ignore[no-untyped-def]
    m = M.load_manifest("test-v0.0.1")
    sp = participant_split(m, 3)
    bad = copy.deepcopy(sp)
    bad["samples"]["test"].append(bad["samples"]["train"][0])
    body = {k: v for k, v in bad.items() if k != "splitManifestHash"}
    from app.ml.exercise_classification.constants import canonical_json, sha256_text

    bad["splitManifestHash"] = sha256_text(canonical_json(body))
    with pytest.raises(LeakageError):
        check_leakage(m, bad)
    tampered = copy.deepcopy(sp)
    tampered["groups"]["train"].append("X")
    with pytest.raises(LeakageError):
        check_leakage(m, tampered)  # 해시 불일치


def test_single_participant_cannot_be_participant_independent() -> None:
    m = {
        "samples": [
            {
                "sampleId": f"s{i}",
                "participantId": "P1",
                "parentSampleId": f"s{i}",
                "label": c,
                "role": "TRAINING",
                "captureView": "FRONT",
            }
            for i, c in enumerate(CLASS_CODES * 3)
        ],
        "datasetVersion": "x",
        "contentChecksum": "c",
    }
    with pytest.raises(SplitError):
        participant_split(m, 1)
    sp = participant_split(m, 1, allow_recording_level=True)
    assert sp["participantIndependent"] is False and sp["strategy"] == "RECORDING_LEVEL_ONLY"


def test_augmentation_keeps_group_keys_and_only_train(use_root) -> None:  # type: ignore[no-untyped-def]
    rec = make_recording()
    cfg = {
        k: {"enabled": True, "probability": 1.0, **p}
        for k, p in {
            "coordinateNoise": {"stdPx": 2},
            "timeScale": {"maxRatio": 0.1},
            "translation": {"maxRatio": 0.05},
            "scale": {"maxRatio": 0.1},
            "frameDropout": {"maxConsecutive": 3},
            "temporalShift": {"maxMs": 500},
            "horizontalFlip": {},
            "rotation": {"maxDegrees": 5},
        }.items()
    }
    a = augment_recording(rec, cfg, np.random.default_rng(1), 1)
    assert (a["pseudonymousParticipantId"], a["recordingId"], a["parentSampleId"], a["label"]) == (
        rec["pseudonymousParticipantId"],
        rec["recordingId"],
        rec["parentSampleId"],
        rec["label"],
    )
    assert a["sampleId"] != rec["sampleId"] and len(a["augmentation"]) == 8
    m = M.load_manifest("test-v0.0.1")
    with pytest.raises(ValueError):
        build_split(
            m, [m["samples"][0]["sampleId"]], "validation", {}, aug_cfg={"copiesPerRecording": 1, "transforms": cfg}
        )


def test_transition_windows_are_excluded_not_relabelled(use_root) -> None:  # type: ignore[no-untyped-def]
    m = M.load_manifest("test-v0.0.1")
    s = next(x for x in m["samples"] if x["label"] == "KNEE_FLEXION_EXTENSION")
    sw = build_split(m, [s["sampleId"]], "validation", {})
    assert set(sw.labels.tolist()) <= {CLASS_CODES.index("KNEE_FLEXION_EXTENSION")}
    assert sw.excluded.get("TRANSITION", 0) + sw.excluded.get("PREPARATION", 0) >= 1
