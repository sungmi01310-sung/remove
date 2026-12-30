"""PyTorch 추론기 — 검증된 패키지의 실제 가중치만 로드한다(랜덤 가중치·고정 Label 대체 없음).

- 서버 기동 후 첫 요청 시 1회 로드(관리되는 Lazy Loading) + Warm-up, 이후 재사용(요청마다 디스크 로드 안 함)
- torch.load(weights_only=True) → build_model(config) → load_state_dict(strict=True, 모양 검사) → eval()
- torch.inference_mode(), 최대 Window 수·배치 크기 제한, CPU 스레드 수 제한(다른 엔진과 충돌 방지)
- CUDA는 설정으로 요청하고 실제 사용 가능할 때만. 사용한 장치를 결과에 기록(조용한 전환 없음)
"""

from __future__ import annotations

import threading
import time
from dataclasses import dataclass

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
    def __init__(self, package: VerifiedPackage, device: str = "cpu", threads: int = 2) -> None:
        self._package = package
        self._device_req = device
        self._threads = threads
        self._loaded: LoadedModel | None = None
        self._lock = threading.Lock()

    @property
    def package(self) -> VerifiedPackage:
        return self._package

    def load(self) -> LoadedModel:
        with self._lock:
            if self._loaded is not None:
                return self._loaded
            try:
                import torch

                from app.ml.exercise_classification.models import build_model
            except ImportError as exc:  # PyTorch 미설치 서버
                raise ModelUnavailable("TORCH_NOT_INSTALLED") from exc
            torch.set_num_threads(max(1, self._threads))
            device = "cpu"
            if self._device_req == "cuda":
                if not torch.cuda.is_available():
                    raise ModelUnavailable("CUDA_NOT_AVAILABLE")
                device = "cuda"
            t0 = time.perf_counter()
            state = torch.load(self._package.directory / "weights.pt", map_location="cpu", weights_only=True)
            model = build_model(self._package.model_config)
            try:
                model.load_state_dict(state, strict=True)
            except RuntimeError as exc:
                raise ModelUnavailable("MODEL_WEIGHT_SHAPE_MISMATCH", str(exc)[:200]) from exc
            model.to(device).eval()
            load_ms = (time.perf_counter() - t0) * 1000.0
            t1 = time.perf_counter()
            seq = self._package.preprocessing["sequence"]
            with torch.inference_mode():
                model(
                    torch.zeros(
                        (1, int(seq["windowSize"]), int(self._package.model_config["inputSize"])), device=device
                    )
                )
            self._loaded = LoadedModel(
                self._package, model, device, round(load_ms, 3), round((time.perf_counter() - t1) * 1000.0, 3)
            )
            return self._loaded

    def logits(self, x: np.ndarray) -> np.ndarray:
        import torch

        lm = self.load()
        out = []
        with torch.inference_mode():
            for k in range(0, x.shape[0], BATCH_SIZE):
                xb = torch.from_numpy(x[k : k + BATCH_SIZE]).to(lm.device)
                out.append(lm.model(xb).float().cpu().numpy())  # type: ignore[operator]
        return np.concatenate(out, axis=0) if out else np.zeros((0, len(CLASS_CODES)))

    def predict(self, frames: FrameArrays) -> dict:
        pkg = self._package
        lm = self.load()
        t0 = time.perf_counter()
        prep = prepare_session(frames, pkg.feature_schema["featureSet"], pkg.normalizer, pkg.preprocessing["sequence"])
        t_prep = time.perf_counter()
        if prep.x.shape[0] > MAX_WINDOWS:
            raise ValueError("too many windows")
        logits = self.logits(prep.x) if prep.x.shape[0] else np.zeros((0, len(CLASS_CODES)))
        t_fwd = time.perf_counter()
        probs = softmax(logits.astype(np.float64), pkg.temperature)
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
                p = probs[acc_pos[i]]
                j = int(p.argmax())
                row.update(
                    {
                        "predictedClass": CLASS_CODES[j],
                        "score": round(float(p[j]), 6),
                        "decision": window_decision(p, pkg.thresholds),
                    }
                )
            windows.append(row)
        if prep.protocol_status is not None:
            dec = aggregate(np.zeros((0, len(CLASS_CODES))), pkg.thresholds)
            status, action = prep.protocol_status, "RECORD_MORE_DATA"
        else:
            dec = aggregate(probs, pkg.thresholds)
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
