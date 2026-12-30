"""PyTorch 분류 모델(학습·추론 공용). forward는 Softmax 전 Raw Logits를 반환한다(Loss는 CrossEntropyLoss).

ExerciseLSTMClassifier
    [B, T, F] → Linear(F→P) → ReLU → nn.LSTM(P→H, 2층, 단방향, dropout) → 마지막 유효 시점 Hidden State
    (pack_padded_sequence로 Padding을 건너뜀) → Linear(H→H) → ReLU → Dropout → Linear(H→C)
    LSTM 셀 내부 연산(게이트)은 PyTorch nn.LSTM을 사용한다 — 직접 구현하지 않았다(문서 78).

ExerciseCNN1DClassifier
    [B, T, F] → [B, F, T] → Conv1d(F→64,k) → ReLU → Conv1d(64→128,k) → ReLU
    → 유효 시점만 평균하는 Masked Temporal Pooling → Dropout → Linear(128→C)
"""

from __future__ import annotations

from typing import Any

import torch
from torch import nn
from torch.nn.utils.rnn import pack_padded_sequence

ARCHITECTURE_VERSION = "1.0.0"


def _check_input(x: torch.Tensor, lengths: torch.Tensor | None, feature_dim: int) -> torch.Tensor:
    if x.dim() != 3:
        raise ValueError(f"expected [B, T, F], got {tuple(x.shape)}")
    if x.shape[2] != feature_dim:
        raise ValueError(f"feature dimension {x.shape[2]} != {feature_dim}")
    if not torch.isfinite(x).all():
        raise ValueError("non-finite input")
    b, t = x.shape[0], x.shape[1]
    if lengths is None:
        return torch.full((b,), t, dtype=torch.long)
    lengths = lengths.to("cpu").long()
    if lengths.shape != (b,) or bool((lengths < 1).any()) or bool((lengths > t).any()):
        raise ValueError("invalid sequence lengths")
    return lengths


class ExerciseLSTMClassifier(nn.Module):
    def __init__(
        self,
        input_size: int,
        num_classes: int,
        projection_size: int = 64,
        hidden_size: int = 64,
        num_layers: int = 2,
        dropout: float = 0.2,
    ) -> None:
        super().__init__()
        self.config = {
            "architecture": "LSTM",
            "architectureVersion": ARCHITECTURE_VERSION,
            "inputSize": input_size,
            "numClasses": num_classes,
            "projectionSize": projection_size,
            "hiddenSize": hidden_size,
            "numLayers": num_layers,
            "dropout": dropout,
            "bidirectional": False,
            "batchFirst": True,
        }
        self.proj = nn.Sequential(nn.Linear(input_size, projection_size), nn.ReLU())
        self.lstm = nn.LSTM(
            projection_size,
            hidden_size,
            num_layers=num_layers,
            batch_first=True,
            dropout=dropout if num_layers > 1 else 0.0,
        )
        self.head = nn.Sequential(
            nn.Linear(hidden_size, hidden_size), nn.ReLU(), nn.Dropout(dropout), nn.Linear(hidden_size, num_classes)
        )

    def forward(self, x: torch.Tensor, lengths: torch.Tensor | None = None) -> torch.Tensor:
        lengths = _check_input(x, lengths, self.config["inputSize"])
        z = self.proj(x)
        packed = pack_padded_sequence(z, lengths, batch_first=True, enforce_sorted=False)
        _, (h_n, _) = self.lstm(packed)
        return self.head(h_n[-1])  # 마지막 층의 '마지막 유효 시점' Hidden State


class ExerciseCNN1DClassifier(nn.Module):
    def __init__(
        self,
        input_size: int,
        num_classes: int,
        channels: tuple[int, int] = (64, 128),
        kernel_size: int = 5,
        dropout: float = 0.2,
    ) -> None:
        super().__init__()
        self.config = {
            "architecture": "CNN1D",
            "architectureVersion": ARCHITECTURE_VERSION,
            "inputSize": input_size,
            "numClasses": num_classes,
            "channels": list(channels),
            "kernelSize": kernel_size,
            "dropout": dropout,
        }
        pad = kernel_size // 2
        self.conv = nn.Sequential(
            nn.Conv1d(input_size, channels[0], kernel_size, padding=pad),
            nn.ReLU(),
            nn.Conv1d(channels[0], channels[1], kernel_size, padding=pad),
            nn.ReLU(),
        )
        self.drop = nn.Dropout(dropout)
        self.head = nn.Linear(channels[1], num_classes)

    def forward(self, x: torch.Tensor, lengths: torch.Tensor | None = None) -> torch.Tensor:
        lengths = _check_input(x, lengths, self.config["inputSize"])
        t = x.shape[1]
        mask = (torch.arange(t)[None, :] < lengths[:, None]).to(x.dtype).to(x.device)  # [B, T]
        x = x * mask[:, :, None]  # Padding 값을 0으로(경계 Conv 영향 최소화)
        h = self.conv(x.transpose(1, 2))  # [B, C, T]
        pooled = (h * mask[:, None, :]).sum(dim=2) / mask.sum(dim=1, keepdim=True).clamp(min=1.0)
        return self.head(self.drop(pooled))


def build_model(config: dict[str, Any]) -> nn.Module:
    arch = config["architecture"]
    if arch == "LSTM":
        return ExerciseLSTMClassifier(
            config["inputSize"],
            config["numClasses"],
            config["projectionSize"],
            config["hiddenSize"],
            config["numLayers"],
            config["dropout"],
        )
    if arch == "CNN1D":
        return ExerciseCNN1DClassifier(
            config["inputSize"],
            config["numClasses"],
            tuple(config["channels"]),
            config["kernelSize"],
            config["dropout"],
        )  # type: ignore[arg-type]
    raise ValueError(f"unknown architecture: {arch}")


def parameter_count(model: nn.Module) -> int:
    return int(sum(p.numel() for p in model.parameters()))
