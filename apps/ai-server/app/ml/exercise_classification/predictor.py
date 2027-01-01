"""PyTorch 추론기 — 검증된 패키지의 실제 가중치만 로드한다(랜덤 가중치·고정 Label 대체 없음).

- 서버 기동 후 첫 요청 시 1회 로드(관리되는 Lazy Loading) + Warm-up, 이후 재사용(요청마다 디스크 로드 안 함)
- torch.load(weights_only=True) → build_model(config) → load_state_dict(strict=True, 모양 검사) → eval()
- torch.inference_mode(), 최대 Window 수·배치 크기 제한, CPU 스레드 수 제한(다른 엔진과 충돌 방지)
- ONNX Runtime을 고르면 PyTorch를 불러오지 않는다(STEP 20). 결과 차이는 문서 166의 일치 시험으로 확인한다
- CUDA는 설정으로 요청하고 실제 사용 가능할 때만. 사용한 장치를 결과에 기록(조용한 전환 없음)
"""

from __future__ import annotations

import threading
import time
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from app.ml.exercise_classification.constants import CLASS_CODES
from app.ml.exercise_classification.decision import aggregate, softmax, window_decision
from app.ml.exercise_classification.package import ModelUnavailable, VerifiedPackage
from app.ml.exercise_classification.pipeline import prepare_session
from app.preprocessing.landmark_reader import FrameArrays

MAX_WINDOWS = 400
BATCH_SIZE = 32


@dataclass
class LoadedModel:
    package: VerifiedPackage
    model: object
    device: str
    load_ms: float
    warmup_ms: float


class Predictor:
    """runtime: PYTORCH(weights.pt) 또는 ONNXRUNTIME(model.onnx, 같은 가중치를 변환한 파일). 조용히 바꾸지 않는다."""

    def __init__(
        self, package: VerifiedPackage, device: str = "cpu", threads: int = 2, runtime: str = "PYTORCH"
    ) -> None:
        self._package = package
        self._device_req = device
        self._threads = max(1, threads)
        self._runtime = runtime
        self._loaded: LoadedModel | None = None
        self._lock = threading.Lock()

    @property
    def package(self) -> VerifiedPackage:
        return self._package

    def _file(self) -> Path:
        if self._runtime == "ONNXRUNTIME":
            if self._package.onnx_path is None:
                raise ModelUnavailable("ONNX_MODEL_MISSING")
            return self._package.onnx_path
        return self._package.directory / "weights.pt"

    def weight_bytes(self) -> int:
        return self._file().stat().st_size

    def installed(self) -> bool:
        return self._file().is_file()

    def unload(self) -> None:
        with self._lock:
            self._loaded = None

    def _load_torch(self) -> tuple[object, str]:
        try:
            import torch

            from app.ml.exercise_classification.models import build_model
        except ImportError as exc:  # PyTorch 미설치 서버
            raise ModelUnavailable("TORCH_NOT_INSTALLED") from exc
        torch.set_num_threads(self._threads)
        device = "cpu"
        if self._device_req == "cuda":
            if not torch.cuda.is_available():
                raise ModelUnavailable("CUDA_NOT_AVAILABLE")
            device = "cuda"
        state = torch.load(self._file(), map_location="cpu", weights_only=True)
        model = build_model(self._package.model_config)
        try:
            model.load_state_dict(state, strict=True)
        except RuntimeError as exc:
            raise ModelUnavailable("MODEL_WEIGHT_SHAPE_MISMATCH", str(exc)[:200]) from exc
        return model.to(device).eval(), device

    def _load_onnx(self) -> tuple[object, str]:
        if self._device_req != "cpu":
            raise ModelUnavailable("ONNX_RUNTIME_CPU_ONLY")
        try:
            import onnxruntime as ort
        except ImportError as exc:
            raise ModelUnavailable("ONNXRUNTIME_NOT_INSTALLED") from exc
        opt = ort.SessionOptions()
        opt.intra_op_num_threads = self._threads
        opt.inter_op_num_threads = 1
        return ort.InferenceSession(str(self._file()), opt, providers=["CPUExecutionProvider"]), "cpu"

    def load(self) -> LoadedModel:
        with self._lock:
            if self._loaded is not None:
                return self._loaded
            t0 = time.perf_counter()
            model, device = self._load_onnx() if self._runtime == "ONNXRUNTIME" else self._load_torch()
            t1 = time.perf_counter()
            seq = self._package.preprocessing["sequence"]
            shape = (1, int(seq["windowSize"]), int(self._package.model_config["inputSize"]))
            self._forward(model, device, np.zeros(shape, dtype=np.float32))
            self._loaded = LoadedModel(
                self._package,
                model,
                device,
                round((t1 - t0) * 1000.0, 3),
                round((time.perf_counter() - t1) * 1000.0, 3),
            )
            return self._loaded

    def _forward(self, model: object, device: str, x: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        if self._runtime == "ONNXRUNTIME":
            logits, emb = model.run(["logits", "embedding"], {"x": x})  # type: ignore[attr-defined]
            return logits, emb
        import torch

        with torch.inference_mode():
            emb = model.embed(torch.from_numpy(x).to(device))  # type: ignore[attr-defined]
            return model.head(model.drop(emb)).float().cpu().numpy(), emb.float().cpu().numpy()  # type: ignore[attr-defined]

    def outputs(self, x: np.ndarray) -> tuple[np.ndarray, np.ndarray | None]:
        """(logits, embedding). Window가 없으면 빈 배열."""
        lm = self.load()
        x = x.astype(np.float32, copy=False)
        if not np.isfinite(x).all():
            raise ValueError("model input must be finite")
        parts = [self._forward(lm.model, lm.device, x[k : k + BATCH_SIZE]) for k in range(0, x.shape[0], BATCH_SIZE)]
        if not parts:
            return np.zeros((0, len(CLASS_CODES))), None
        return np.concatenate([p[0] for p in parts]), np.concatenate([p[1] for p in parts])

    def logits(self, x: np.ndarray) -> np.ndarray:
        return self.outputs(x)[0]

    def predict(self, frames: FrameArrays) -> dict:
        pkg = self._package
        lm = self.load()
        t0 = time.perf_counter()
        prep = prepare_session(frames, pkg.feature_schema["featureSet"], pkg.normalizer, pkg.preprocessing["sequence"])
        t_prep = time.perf_counter()
        if prep.x.shape[0] > MAX_WINDOWS:
            raise ValueError("too many windows")
        logits, emb = self.outputs(prep.x)
        t_fwd = time.perf_counter()
        probs = softmax(logits.astype(np.float64), pkg.temperature)
        unknown = (
            pkg.unknown_detector.flag(logits, emb, pkg.temperature)
            if pkg.unknown_detector and emb is not None
            else None
        )
        windows = []
        acc_pos = {int(w): k for k, w in enumerate(prep.accepted_index)}
        wb = prep.windows
        for i in range(wb.count):
            row: dict = {
                "windowStartMs": round(wb.start_ms[i], 3),
                "windowEndMs": round(wb.end_ms[i], 3),
                "observedRatio": wb.observed_ratio[i],
                "qualityStatus": "ACCEPTED" if wb.accepted[i] else str(wb.reject_reason[i]),
                "predictedClass": None,
                "score": None,
                "decision": None,
            }
            if i in acc_pos:
                k = acc_pos[i]
                p = probs[k]
                j = int(p.argmax())
                row.update(
                    {
                        "predictedClass": CLASS_CODES[j],
                        "score": round(float(p[j]), 6),
                        "decision": "UNKNOWN"
                        if unknown is not None and unknown[k]
                        else window_decision(p, pkg.thresholds),
                    }
                )
            windows.append(row)
        if prep.protocol_status is not None:
            dec = aggregate(np.zeros((0, len(CLASS_CODES))), pkg.thresholds)
            status, action = prep.protocol_status, "RECORD_MORE_DATA"
        else:
            dec = aggregate(probs, pkg.thresholds, unknown)
            status, action = dec.status, dec.recommended_next_action
        t_end = time.perf_counter()
        return {
            "classificationStatus": status,
            "predictedExerciseType": dec.predicted if status == "CLASSIFIED" else None,
            "predictedScore": dec.score,
            "scoreMargin": dec.margin,
            "top2Class": dec.top2_class,
            "top2Score": dec.top2_score,
            "windowAgreement": dec.window_agreement,
            "classScores": dec.class_scores,
            "recommendedNextAction": action,
            "windowPredictions": windows,
            "observationSummary": prep.summary,
            "inferenceDevice": lm.device,
            "timingsMs": {
                "preprocessing": round((t_prep - t0) * 1000.0, 3),
                "forward": round((t_fwd - t_prep) * 1000.0, 3),
                "postprocessing": round((t_end - t_fwd) * 1000.0, 3),
                "modelLoad": lm.load_ms,
                "warmup": lm.warmup_ms,
            },
        }
