"""PyTorch Dataset / DataLoader.

ExerciseSequenceDataset은 이미 정규화된 Window 텐서·Label·Mask를 감싼다. 반환:
    {"features": [T, F], "validity_mask": [T] (실제 관측 시점=1, 보간·결측=0), "sequence_length": int, "label": int,
    "sample_id": str}
- 고정 길이 Window라 Padding은 없다. 가변 길이 입력은 sequence_length 뒤를 Padding으로 보고 모델이 무시한다(테스트로
  검증).
- Augmentation은 좌표·각도 일관성을 위해 Recording 단위로 미리 적용한다(augmentation.py). online 변형은 사용하지 않는다.
- Train만 shuffle. 난수 Generator·worker seed 고정. Windows 호환을 위해 num_workers 기본 0.
"""

from __future__ import annotations

import random

import numpy as np
import torch
from torch.utils.data import DataLoader, Dataset


class ExerciseSequenceDataset(Dataset):
    def __init__(
        self,
        x: np.ndarray,
        labels: np.ndarray,
        observed: np.ndarray,
        sample_ids: list[str],
        lengths: np.ndarray | None = None,
    ) -> None:
        if (
            x.ndim != 3
            or x.shape[0] != labels.shape[0]
            or observed.shape != x.shape[:2]
            or len(sample_ids) != x.shape[0]
        ):
            raise ValueError("dataset shape mismatch")
        if not np.isfinite(x).all():
            raise ValueError("non-finite features")
        self.x = torch.from_numpy(np.ascontiguousarray(x, dtype=np.float32))
        self.y = torch.from_numpy(labels.astype(np.int64))
        self.obs = torch.from_numpy(observed.astype(np.float32))
        self.lengths = torch.from_numpy(
            (lengths if lengths is not None else np.full(x.shape[0], x.shape[1])).astype(np.int64)
        )
        self.ids = list(sample_ids)

    def __len__(self) -> int:
        return int(self.y.shape[0])

    def __getitem__(self, i: int) -> dict:
        return {
            "features": self.x[i],
            "validity_mask": self.obs[i],
            "sequence_length": self.lengths[i],
            "label": self.y[i],
            "sample_id": self.ids[i],
        }


def seed_everything(seed: int) -> None:
    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)
    torch.cuda.manual_seed_all(seed)
    torch.use_deterministic_algorithms(True, warn_only=True)
    torch.backends.cudnn.benchmark = False


def _worker_init(worker_id: int) -> None:
    s = torch.initial_seed() % 2**32
    np.random.seed(s + worker_id)
    random.seed(s + worker_id)


def make_loader(
    ds: ExerciseSequenceDataset,
    batch_size: int,
    shuffle: bool,
    seed: int,
    num_workers: int = 0,
    pin_memory: bool = False,
    sampler=None,
) -> DataLoader:  # type: ignore[no-untyped-def]
    g = torch.Generator()
    g.manual_seed(seed)
    return DataLoader(
        ds,
        batch_size=batch_size,
        shuffle=shuffle and sampler is None,
        sampler=sampler,
        generator=g,
        num_workers=num_workers,
        worker_init_fn=_worker_init,
        pin_memory=pin_memory,
        drop_last=False,
    )
