"""STEP 11 ML 테스트 공용 Fixture — 작은 Synthetic 데이터셋(실제 사람 데이터 아님)을 임시 폴더에 만든다."""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pytest

from training.exercise_classification.data import manifest as M
from training.exercise_classification.data import synthetic
from training.exercise_classification.data.manifest import finish_recording


@pytest.fixture(scope="session")
def tiny_root(tmp_path_factory: pytest.TempPathFactory) -> Path:
    root = tmp_path_factory.mktemp("datasets")
    M.generate_synthetic_dataset("test-v0.0.1", 11, 6, 1, root, duration_range=(8.0, 10.0))
    return root


@pytest.fixture()
def use_root(tiny_root: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    monkeypatch.setattr(M, "DATASETS_ROOT", tiny_root)
    return tiny_root


def make_recording(
    label: str = "ELBOW_FLEXION_EXTENSION",
    subtype: str = "ELBOW_FLEXION",
    view: str = "FRONT",
    seed: int = 3,
    duration: float = 10.0,
) -> dict:
    rng = np.random.default_rng(seed)
    prof = synthetic.make_profile("T-P000", rng)
    raw = synthetic.generate_recording(rng, prof, label, subtype, f"T-R{seed}", view=view, duration_s=duration)
    return finish_recording(
        raw,
        "T-P000",
        "SYNTHETIC",
        "TEST",
        ("SYNTHETIC_GENERATOR", synthetic.GENERATOR_VERSION),
        None,
        "SYNTHETIC_GENERATED",
        seed,
    )
