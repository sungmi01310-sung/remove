"""PyTorch 분류 모델(학습·추론 공용). forward는 Softmax 전 Raw Logits를 반환한다(Loss는 CrossEntropyLoss).

ExerciseLSTMClassifier
    [B, T, F] → Linear(F→P) → ReLU → nn.LSTM(P→H, 2층, 단방향, dropout) → 마지막 유효 시점 Hidden State
    (pack_padded_sequence로 Padding을 건너뜀) → Linear(H→H) → ReLU → Dropout → Linear(H→C)
    LSTM 셀 내부 연산(게이트)은 PyTorch nn.LSTM을 사용한다 — 직접 구현하지 않았다(문서 78).

ExerciseCNN1DClassifier
    [B, T, F] → [B, F, T] → Conv1d(F→64,k) → ReLU → Conv1d(64→128,k) → ReLU
    → 유효 시점만 평균하는 Masked Temporal Pooling → Dropout → Linear(128→C)

ExerciseDSCNN1DClassifier(STEP 20 경량 후보)
    [B, F, T] → Conv1d(F→C,1) → (Depthwise Conv1d(dilation 1·2·4) → BatchNorm → Pointwise Conv1d → ReLU + 잔차) × 3
    → 유효 시점의 평균과 최댓값을 이어 붙임 → Dropout → Linear(2C→클래스)

모든 모델은 embed()로 마지막 선형층에 들어가는 벡터를 돌려준다(Unknown 판정의 거리 계산에 사용).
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
    # ONNX로 변환할 때는 값에 따른 분기를 그래프에 넣을 수 없다. 그 검사는 Predictor가 추론 전에 한다
    if not torch.compiler.is_exporting() and not torch.isfinite(x).all():
        raise ValueError("non-finite input")
    b, t = x.shape[0], x.shape[1]
    if lengths is None:
        return torch.full((b,), t, dtype=torch.long)
    lengths = lengths.to("cpu").long()
    if lengths.shape != (b,) or bool((lengths < 1).any()) or bool((lengths > t).any()):
        raise ValueError("invalid sequence lengths")
    return lengths


def _length_mask(x: torch.Tensor, lengths: torch.Tensor) -> torch.Tensor:
    """유효 시점 1, Padding 0인 [B, T]."""
    return (torch.arange(x.shape[1])[None, :] < lengths[:, None]).to(x.dtype).to(x.device)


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
        return self.head(self.embed(x, lengths))

    def embed(self, x: torch.Tensor, lengths: torch.Tensor | None = None) -> torch.Tensor:
        lengths = _check_input(x, lengths, self.config["inputSize"])
        z = self.proj(x)
        packed = pack_padded_sequence(z, lengths, batch_first=True, enforce_sorted=False)
        _, (h_n, _) = self.lstm(packed)
        return h_n[-1]  # 마지막 층의 '마지막 유효 시점' Hidden State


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
        return self.head(self.drop(self.embed(x, lengths)))

    def embed(self, x: torch.Tensor, lengths: torch.Tensor | None = None) -> torch.Tensor:
        mask = _length_mask(x, _check_input(x, lengths, self.config["inputSize"]))
        x = x * mask[:, :, None]  # Padding 값을 0으로(경계 Conv 영향 최소화)
        h = self.conv(x.transpose(1, 2))  # [B, C, T]
        return (h * mask[:, None, :]).sum(dim=2) / mask.sum(dim=1, keepdim=True).clamp(min=1.0)


class _SeparableBlock(nn.Module):
    def __init__(self, channels: int, kernel_size: int, dilation: int) -> None:
        super().__init__()
        pad = (kernel_size // 2) * dilation
        self.depthwise = nn.Conv1d(
            channels, channels, kernel_size, padding=pad, dilation=dilation, groups=channels, bias=False
        )
        self.norm = nn.BatchNorm1d(channels)
        self.pointwise = nn.Conv1d(channels, channels, 1)

    def forward(self, h: torch.Tensor) -> torch.Tensor:
        return h + torch.relu(self.pointwise(self.norm(self.depthwise(h))))


class ExerciseDSCNN1DClassifier(nn.Module):
    def __init__(
        self,
        input_size: int,
        num_classes: int,
        channels: int = 48,
        kernel_size: int = 5,
        dilations: tuple[int, ...] = (1, 2, 4),
        dropout: float = 0.2,
    ) -> None:
        super().__init__()
        self.config = {
            "architecture": "DSCNN1D",
            "architectureVersion": ARCHITECTURE_VERSION,
            "inputSize": input_size,
            "numClasses": num_classes,
            "channels": channels,
            "kernelSize": kernel_size,
            "dilations": list(dilations),
            "dropout": dropout,
        }
        self.stem = nn.Conv1d(input_size, channels, 1)
        self.blocks = nn.ModuleList(_SeparableBlock(channels, kernel_size, d) for d in dilations)
        self.drop = nn.Dropout(dropout)
        self.head = nn.Linear(2 * channels, num_classes)

    def forward(self, x: torch.Tensor, lengths: torch.Tensor | None = None) -> torch.Tensor:
        return self.head(self.drop(self.embed(x, lengths)))

    def embed(self, x: torch.Tensor, lengths: torch.Tensor | None = None) -> torch.Tensor:
        mask = _length_mask(x, _check_input(x, lengths, self.config["inputSize"]))[:, None, :]  # [B, 1, T]
        h = torch.relu(self.stem(x.transpose(1, 2) * mask))
        for block in self.blocks:
            h = block(h) * mask
        mean = h.sum(dim=2) / mask.sum(dim=2).clamp(min=1.0)
        peak = (h - (1.0 - mask) * 1e4).amax(dim=2)  # Padding 시점은 최댓값 후보에서 뺀다
        return torch.cat([mean, peak], dim=1)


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
    if arch == "DSCNN1D":
        return ExerciseDSCNN1DClassifier(
            config["inputSize"],
            config["numClasses"],
            config["channels"],
            config["kernelSize"],
            tuple(config["dilations"]),
            config["dropout"],
        )
    raise ValueError(f"unknown architecture: {arch}")


def parameter_count(model: nn.Module) -> int:
    return int(sum(p.numel() for p in model.parameters()))
