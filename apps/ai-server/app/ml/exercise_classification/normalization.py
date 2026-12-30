"""Feature 표준화(z-score). 반드시 Train Window로만 fit하고 Validation·Test·추론에는 저장된 통계를 적용한다.

- 평균·표준편차는 유효(Mask=1) 값만으로 계산한다. Mask Feature(_VALID)는 0/1 그대로 둔다(mean 0, std 1).
- 적용 후 무효 값은 0(= Train 평균)으로 채운다. 무효 여부는 Mask Feature와 validity mask로 모델에 전달된다.
- std가 매우 작으면(상수 Feature) 1로 둔다.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray

from app.ml.exercise_classification.constants import canonical_json, sha256_text

STD_FLOOR = 1e-6


@dataclass(frozen=True)
class Normalizer:
    feature_names: tuple[str, ...]
    mean: tuple[float, ...]
    std: tuple[float, ...]
    fitted_on: str  # "TRAIN" 외 값은 거부
    sample_count: int

    @staticmethod
    def fit(x: NDArray[np.float64], valid: NDArray[np.bool_], names: list[str], fitted_on: str = "TRAIN") -> Normalizer:
        if fitted_on != "TRAIN":
            raise ValueError("normalizer must be fitted on the TRAIN split only")
        if x.ndim != 3 or x.shape != valid.shape or x.shape[2] != len(names):
            raise ValueError("shape mismatch")
        flat = x.reshape(-1, x.shape[2])
        vflat = valid.reshape(-1, x.shape[2])
        mean, std = [], []
        for k, name in enumerate(names):
            if name.endswith("_VALID"):
                mean.append(0.0)
                std.append(1.0)
                continue
            col = flat[vflat[:, k], k]
            if col.size == 0:
                mean.append(0.0)
                std.append(1.0)
                continue
            m = float(col.mean())
            sd = float(col.std())
            mean.append(m)
            std.append(sd if sd > STD_FLOOR else 1.0)
        return Normalizer(tuple(names), tuple(mean), tuple(std), fitted_on, int(x.shape[0]))

    def apply(self, x: NDArray[np.float64], valid: NDArray[np.bool_]) -> NDArray[np.float32]:
        if x.shape[-1] != len(self.feature_names):
            raise ValueError("feature dimension mismatch")
        z = (x - np.asarray(self.mean)) / np.asarray(self.std)
        z = np.where(valid & np.isfinite(z), z, 0.0)
        return z.astype(np.float32)

    def to_json(self) -> dict:
        body = {
            "featureNames": list(self.feature_names),
            "mean": list(self.mean),
            "std": list(self.std),
            "fittedOn": self.fitted_on,
            "trainWindowCount": self.sample_count,
        }
        return {**body, "hash": sha256_text(canonical_json(body))}

    @staticmethod
    def from_json(d: dict) -> Normalizer:
        body = {k: d[k] for k in ("featureNames", "mean", "std", "fittedOn", "trainWindowCount")}
        if d.get("hash") != sha256_text(canonical_json(body)):
            raise ValueError("normalization statistics hash mismatch")
        if d["fittedOn"] != "TRAIN":
            raise ValueError("normalizer not fitted on TRAIN")
        return Normalizer(
            tuple(d["featureNames"]), tuple(d["mean"]), tuple(d["std"]), d["fittedOn"], int(d["trainWindowCount"])
        )
