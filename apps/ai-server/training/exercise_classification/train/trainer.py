"""PyTorch Training / Validation Loop + Early Stopping + Checkpoint.

Epoch: model.train() → (zero_grad → forward → CrossEntropyLoss(Raw Logits, 클래스 가중치는 Train 분포) → backward
→ gradient clipping → optimizer.step()) → Validation(model.eval() + inference_mode, Gradient 없음)
→ ReduceLROnPlateau(Validation Macro F1) → Early Stopping(Validation Macro F1, patience) → Best/Last Checkpoint.
Loss는 처리한 Sample 수로 가중 평균한다. NaN·Inf Loss가 나오면 TrainingFailed로 중단한다.
Test 데이터는 이 모듈에 전달하지 않는다(모델 선택·Early Stopping·Scheduler는 Validation만 사용).
"""

from __future__ import annotations

import copy
import csv
import json
import time
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
import torch
from torch import nn

from app.ml.exercise_classification.constants import NUM_CLASSES
from app.ml.exercise_classification.models import build_model, parameter_count
from training.exercise_classification.data.dataset import ExerciseSequenceDataset, make_loader, seed_everything
from training.exercise_classification.train.metrics import classification_report


class TrainingFailed(RuntimeError):
    def __init__(self, code: str, detail: str = "") -> None:
        super().__init__(f"{code}: {detail}")
        self.code = code


@dataclass
class EarlyStopping:
    patience: int
    mode: str = "max"
    min_delta: float = 1e-4
    best: float | None = None
    best_epoch: int = 0
    bad_epochs: int = 0

    def step(self, value: float, epoch: int) -> bool:
        """개선이면 True. stop 여부는 should_stop."""
        better = self.best is None or (
            value > self.best + self.min_delta if self.mode == "max" else value < self.best - self.min_delta
        )
        if better:
            self.best, self.best_epoch, self.bad_epochs = value, epoch, 0
            return True
        self.bad_epochs += 1
        return False

    @property
    def should_stop(self) -> bool:
        return self.bad_epochs >= self.patience


@dataclass
class TrainResult:
    model: nn.Module
    model_config: dict
    best_epoch: int
    stopped_epoch: int
    stopped_early: bool
    history: list[dict] = field(default_factory=list)
    best_state: dict = field(default_factory=dict)
    total_seconds: float = 0.0
    parameter_count: int = 0
    class_weights: list[float] = field(default_factory=list)
    initial_weight_checksum: str = ""
    final_weight_checksum: str = ""


def state_checksum(state: dict) -> str:
    import hashlib

    h = hashlib.sha256()
    for k in sorted(state):
        h.update(k.encode())
        h.update(state[k].detach().cpu().numpy().tobytes())
    return h.hexdigest()


def class_weights_from_train(y: np.ndarray) -> np.ndarray:
    counts = np.bincount(y, minlength=NUM_CLASSES).astype(np.float64)
    w = np.where(counts > 0, counts.sum() / (NUM_CLASSES * np.maximum(counts, 1)), 0.0)
    return w


def resolve_device(req: str) -> str:
    if req == "cuda" or (req == "auto" and torch.cuda.is_available()):
        if not torch.cuda.is_available():
            raise TrainingFailed("CUDA_NOT_AVAILABLE")
        return "cuda"
    return "cpu"


def predict_logits(model: nn.Module, x: np.ndarray, device: str, batch_size: int = 256) -> np.ndarray:
    model.eval()
    out = []
    with torch.inference_mode():
        for k in range(0, x.shape[0], batch_size):
            out.append(model(torch.from_numpy(x[k : k + batch_size]).to(device)).float().cpu().numpy())
    return np.concatenate(out) if out else np.zeros((0, NUM_CLASSES))


def train_model(cfg: dict, train: ExerciseSequenceDataset, val: ExerciseSequenceDataset, run_dir: Path) -> TrainResult:
    seed_everything(int(cfg["seed"]))
    device = resolve_device(str(cfg.get("device", "auto")))
    mcfg = {**cfg["model"], "inputSize": int(train.x.shape[2]), "numClasses": NUM_CLASSES}
    model = build_model(mcfg).to(device)
    model_config = model.config  # type: ignore[assignment]
    init_sum = state_checksum(model.state_dict())
    ytr = train.y.numpy()
    weights = (
        class_weights_from_train(ytr)
        if cfg.get("classWeighting", "train_inverse_frequency") == "train_inverse_frequency"
        else np.ones(NUM_CLASSES)
    )
    loss_fn = nn.CrossEntropyLoss(weight=torch.tensor(weights, dtype=torch.float32, device=device))
    opt = torch.optim.AdamW(model.parameters(), lr=float(cfg["learningRate"]), weight_decay=float(cfg["weightDecay"]))
    sched = torch.optim.lr_scheduler.ReduceLROnPlateau(
        opt, mode="max", factor=float(cfg.get("schedulerFactor", 0.5)), patience=int(cfg.get("schedulerPatience", 3))
    )
    stopper = EarlyStopping(int(cfg["patience"]), mode="max")
    train_loader = make_loader(train, int(cfg["batchSize"]), True, int(cfg["seed"]))
    val_loader = make_loader(val, 256, False, int(cfg["seed"]))
    history: list[dict] = []
    best_state: dict = {}
    run_dir.mkdir(parents=True, exist_ok=True)
    t_all = time.perf_counter()
    epoch = 0
    for epoch in range(1, int(cfg["maxEpochs"]) + 1):
        t0 = time.perf_counter()
        model.train()
        tot, n = 0.0, 0
        preds, ys = [], []
        for b in train_loader:
            x = b["features"].to(device)
            y = b["label"].to(device)
            opt.zero_grad(set_to_none=True)
            logits = model(x, b["sequence_length"])
            loss = loss_fn(logits, y)
            if not torch.isfinite(loss):
                raise TrainingFailed("NON_FINITE_LOSS", f"epoch {epoch}")
            loss.backward()
            if cfg.get("gradClipNorm"):
                nn.utils.clip_grad_norm_(model.parameters(), float(cfg["gradClipNorm"]))
            opt.step()
            tot += float(loss.item()) * y.shape[0]
            n += y.shape[0]
            preds.append(logits.argmax(1).detach().cpu().numpy())
            ys.append(y.cpu().numpy())
        tr_rep = classification_report(np.concatenate(ys), np.concatenate(preds))
        model.eval()
        vtot, vn = 0.0, 0
        vp, vy = [], []
        with torch.inference_mode():
            for b in val_loader:
                x = b["features"].to(device)
                y = b["label"].to(device)
                logits = model(x, b["sequence_length"])
                vtot += float(loss_fn(logits, y).item()) * y.shape[0]
                vn += y.shape[0]
                vp.append(logits.argmax(1).cpu().numpy())
                vy.append(y.cpu().numpy())
        va_rep = classification_report(np.concatenate(vy), np.concatenate(vp))
        lr = float(opt.param_groups[0]["lr"])
        sched.step(va_rep["macroF1"])
        improved = stopper.step(va_rep["macroF1"], epoch)
        if improved:
            best_state = copy.deepcopy({k: v.detach().cpu() for k, v in model.state_dict().items()})
            torch.save(best_state, run_dir / "best.pt")
        torch.save({k: v.detach().cpu() for k, v in model.state_dict().items()}, run_dir / "last.pt")
        row = {
            "epoch": epoch,
            "trainLoss": round(tot / max(n, 1), 6),
            "validationLoss": round(vtot / max(vn, 1), 6),
            "trainAccuracy": tr_rep["accuracy"],
            "validationAccuracy": va_rep["accuracy"],
            "trainMacroF1": tr_rep["macroF1"],
            "validationMacroF1": va_rep["macroF1"],
            "learningRate": lr,
            "elapsedTimeSeconds": round(time.perf_counter() - t0, 4),
            "improved": improved,
        }
        history.append(row)
        with (run_dir / "training-history.jsonl").open("a", encoding="utf-8") as f:
            f.write(json.dumps(row) + "\n")
        if stopper.should_stop:
            break
    with (run_dir / "training-history.csv").open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(history[0].keys()))
        w.writeheader()
        w.writerows(history)
    model.load_state_dict(best_state)  # 최종 평가는 Best Checkpoint
    model.eval()
    return TrainResult(
        model=model,
        model_config=model_config,
        best_epoch=stopper.best_epoch,
        stopped_epoch=epoch,
        stopped_early=stopper.should_stop,
        history=history,
        best_state=best_state,
        total_seconds=round(time.perf_counter() - t_all, 3),
        parameter_count=parameter_count(model),
        class_weights=[round(float(v), 6) for v in weights],
        initial_weight_checksum=init_sum,
        final_weight_checksum=state_checksum(best_state),
    )
