"""STEP 14 Whisper 모델 레지스트리 — manifest 동일성·미설치·체크섬 불일치·미등록 모델."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from app.speech.exceptions import SttModelUnavailable
from app.speech.model_registry import MANIFEST_PATH, load_manifest, reset_verification_cache, verify_model_files

ROOT = Path(__file__).resolve().parents[4]


def test_manifest_copy_matches_setup_script_manifest() -> None:
    a = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    b = json.loads((ROOT / "scripts" / "stt-models.manifest.json").read_text(encoding="utf-8"))
    assert a == b


def test_manifest_pins_revision_and_all_files() -> None:
    specs = load_manifest()
    assert set(specs) == {"whisper-tiny", "whisper-base", "whisper-small"}
    for s in specs.values():
        assert len(s.model_revision) == 40
        assert set(s.files) == {"config.json", "model.bin", "tokenizer.json", "vocabulary.txt"}
        assert not s.model_id.endswith(".en")  # 영어 전용 모델 미사용
        meta = s.metadata()
        assert meta["modelKind"] == "PRETRAINED_MODEL" and meta["approvalStatus"] == "TECHNICAL_DEMO_ONLY"


def test_missing_and_tampered_model(tmp_path: Path) -> None:
    reset_verification_cache()
    spec = load_manifest()["whisper-tiny"]
    with pytest.raises(SttModelUnavailable) as e:
        verify_model_files(spec, tmp_path)
    assert e.value.code == "MODEL_NOT_INSTALLED"
    d = spec.directory(tmp_path)
    d.mkdir(parents=True)
    for name, meta in spec.files.items():
        (d / name).write_bytes(b"\0" * int(meta["size"]))  # 크기는 같고 내용이 다름
    with pytest.raises(SttModelUnavailable) as e:
        verify_model_files(spec, tmp_path)
    assert e.value.code == "MODEL_CHECKSUM_MISMATCH"
    (d / "config.json").write_bytes(b"{}")
    with pytest.raises(SttModelUnavailable) as e:
        verify_model_files(spec, tmp_path)
    assert e.value.code == "MODEL_CHECKSUM_MISMATCH"


def test_unregistered_model() -> None:
    from app.speech.model_loader import get_model

    with pytest.raises(SttModelUnavailable) as e:
        get_model("whisper-large-v9", Path("models/stt"))
    assert e.value.code == "MODEL_NOT_REGISTERED"
