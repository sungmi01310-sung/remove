"""선택한 분류 모델의 ONNX 변환·양자화·일치 확인과 속도 비교.

  python -m evaluation.classification.export convert   # 변환 + Validation에서 출력 차이·정확도 비교
  python -m evaluation.classification.export latency   # 실행 방식마다 새 프로세스: 시작 시간·추론 시간·메모리(다른 작업이 없을 때)

- INT8 보정은 Train Window로만 한다. 채택 판단은 Validation으로 한다(Test는 final.py에서 이미 한 번 썼다).
- 속도 측정은 실제로 추론한 결과다. 변환만 된 모델을 최적화로 세지 않는다.
"""

from __future__ import annotations

import json
import subprocess
import sys
import time
from pathlib import Path

import numpy as np

from evaluation.common.env import AI_ROOT

OUT = AI_ROOT / "experiments" / "step20" / "onnx"
KINDS = ("PYTORCH_FP32", "ORT_FP32", "ORT_INT8_STATIC", "ORT_INT8_DYNAMIC")
FILES = {
    "ORT_FP32": "model.onnx",
    "ORT_INT8_STATIC": "model-int8-static.onnx",
    "ORT_INT8_DYNAMIC": "model-int8-dynamic.onnx",
}


def selected() -> dict:
    return json.loads((AI_ROOT / "evaluation" / "classification" / "selected.json").read_text(encoding="utf-8"))


def export_onnx(model, sample: np.ndarray, path: Path) -> None:  # type: ignore[no-untyped-def]
    """출력 logits·embedding, 배치 크기만 가변(시간 길이는 학습과 같은 Window 크기로 고정)."""
    import torch

    class WithEmbedding(torch.nn.Module):
        def __init__(self) -> None:
            super().__init__()
            self.m = model

        def forward(self, x):  # type: ignore[no-untyped-def]
            e = self.m.embed(x)
            return self.m.head(e), e

    path.parent.mkdir(parents=True, exist_ok=True)
    prog = torch.onnx.export(
        WithEmbedding().eval(),
        (torch.from_numpy(sample[:2]),),
        input_names=["x"],
        output_names=["logits", "embedding"],
        dynamic_shapes=({0: torch.export.Dim("batch", min=1, max=512)},),
        dynamo=True,
        external_data=False,
    )
    prog.save(str(path), external_data=False)


def quantize(src: Path, calib: np.ndarray) -> None:
    from onnxruntime.quantization import CalibrationDataReader, QuantType, quantize_dynamic, quantize_static
    from onnxruntime.quantization.shape_inference import quant_pre_process

    pre = src.with_name("model-pre.onnx")
    quant_pre_process(str(src), str(pre), skip_symbolic_shape=True)

    class Reader(CalibrationDataReader):
        def __init__(self) -> None:
            self.it = iter([{"x": calib[i : i + 16]} for i in range(0, len(calib), 16)])

        def get_next(self) -> dict | None:  # type: ignore[override]
            return next(self.it, None)

    quantize_static(str(pre), str(src.with_name(FILES["ORT_INT8_STATIC"])), Reader(), per_channel=True)
    quantize_dynamic(str(pre), str(src.with_name(FILES["ORT_INT8_DYNAMIC"])), weight_type=QuantType.QUInt8)


def session(path: Path, threads: int = 2):  # type: ignore[no-untyped-def]
    import onnxruntime as ort

    opt = ort.SessionOptions()
    opt.intra_op_num_threads, opt.inter_op_num_threads = threads, 1
    return ort.InferenceSession(str(path), opt, providers=["CPUExecutionProvider"])


def run_ort(sess, x: np.ndarray, batch: int = 64) -> tuple[np.ndarray, np.ndarray]:  # type: ignore[no-untyped-def]
    parts = [sess.run(["logits", "embedding"], {"x": x[i : i + batch]}) for i in range(0, len(x), batch)]
    return np.concatenate([p[0] for p in parts]), np.concatenate([p[1] for p in parts])


def convert() -> None:
    from evaluation.classification import data as D
    from evaluation.classification import unknown as U
    from evaluation.classification.final import forward, load_run
    from evaluation.classification.train import embed
    from evaluation.common.datasets import dataset_ref
    from evaluation.common.result import EvalResult, file_hash
    from training.exercise_classification.train import metrics as MT

    sel = selected()
    cfg = D.load_config()
    model, norm, weights = load_run(sel["arch"], sel["features"], sel["seed"])
    tr, va, uv = (D.windows(cfg, p) for p in ("train", "validation", "unknownValidation"))
    x = {k: D.tensor(s, sel["features"], norm).astype(np.float32) for k, s in (("tr", tr), ("va", va), ("uv", uv))}
    export_onnx(model, x["va"], OUT / FILES["ORT_FP32"])
    rng = np.random.default_rng(0)
    quantize(OUT / FILES["ORT_FP32"], x["tr"][rng.choice(len(x["tr"]), 512, replace=False)])
    base = {k: (forward(model, v), embed(model, v)) for k, v in x.items()}
    temp = MT.fit_temperature(base["va"][0], va.labels)
    metrics: dict = {}
    for kind in KINDS:
        if kind == "PYTORCH_FP32":
            o, size = base, weights.stat().st_size
        else:
            s = session(OUT / FILES[kind])
            o, size = {k: run_ort(s, v) for k, v in x.items()}, (OUT / FILES[kind]).stat().st_size
            for n in (1, 7, 33):  # 가변 배치 확인
                one = run_ort(s, x["va"][:n], n)[0]
                if one.shape != (n, base["va"][0].shape[1]):
                    raise SystemExit(f"{kind}: batch {n} 실패")
        lv, ev = o["va"]
        p = U.softmax(lv, temp)
        par = U.fit(sel["unknownMethod"], o["tr"][1], tr.labels)
        sv, su = (U.scores(par, *o[k], temp) for k in ("va", "uv"))
        metrics[kind] = {
            "sizeBytes": size,
            "validationMacroF1": MT.classification_report(va.labels, lv.argmax(1))["macroF1"],
            "validationEce": MT.ece(p, va.labels)[0],
            "unknownAuroc": U.detection(sv, su)["auroc"],
            "maxAbsLogitDifference": float(np.abs(lv - base["va"][0]).max()),
            "maxAbsEmbeddingDifference": float(np.abs(ev - base["va"][1]).max()),
            "labelAgreement": float((lv.argmax(1) == base["va"][0].argmax(1)).mean()),
        }
        print(kind, metrics[kind])
    EvalResult(
        "classification",
        "onnx-parity",
        dataset_ref("synthetic-motion", cfg["dataset"]["version"], "validation"),
        {
            "arch": sel["arch"],
            "features": sel["features"],
            "seed": sel["seed"],
            "calibrationWindows": 512,
            "calibrationSplit": "train",
            "static": "QDQ S8S8 per-channel",
            "dynamic": "weights U8",
        },
        metrics,
        int(va.count),
        model_version=f"{sel['arch']}-{sel['features']}-s{sel['seed']}",
        model_hash=file_hash(weights),
        seed=0,
        limitations=["합성 데이터 Validation에서만 비교했다."],
        extra={"onnxHash": {k: file_hash(OUT / v) for k, v in FILES.items()}},
    ).write()


def probe(kind: str) -> dict:
    """새 프로세스에서 import부터 첫 추론까지, 그다음 반복 추론."""
    import psutil

    me = psutil.Process()
    rss0, t0 = me.memory_info().rss, time.perf_counter()
    sel = selected()
    if kind == "PYTORCH_FP32":
        import torch

        from evaluation.classification.final import load_run

        torch.set_num_threads(2)
        model, _, _ = load_run(sel["arch"], sel["features"], sel["seed"])
        dim = model.config["inputSize"]

        def run(x):  # type: ignore[no-untyped-def]
            with torch.inference_mode():
                return model(torch.from_numpy(x)).numpy()
    else:
        s = session(OUT / FILES[kind])
        dim = s.get_inputs()[0].shape[2]

        def run(x):  # type: ignore[no-untyped-def]
            return s.run(["logits"], {"x": x})[0]

    load = time.perf_counter() - t0
    rng = np.random.default_rng(1)
    t = time.perf_counter()
    run(rng.normal(size=(1, 40, dim)).astype(np.float32))
    first = time.perf_counter() - t
    out = {"importAndLoadMs": load * 1000, "firstInferenceMs": first * 1000, "ms": {}}
    for b in (1, 16):
        xs = rng.normal(size=(b, 40, dim)).astype(np.float32)
        [run(xs) for _ in range(20)]
        ms = []
        for _ in range(500):
            t = time.perf_counter()
            run(xs)
            ms.append((time.perf_counter() - t) * 1000)
        out["ms"][f"batch{b}"] = ms
    out["rssIncreaseMiB"] = (me.memory_info().rss - rss0) / 2**20
    return out


def latency() -> None:
    from evaluation.common.result import EvalResult
    from evaluation.common.stats import latency_summary

    metrics: dict = {k: {} for k in KINDS}
    for kind in KINDS:
        runs = []
        for _ in range(5):  # 시작 시간은 프로세스를 새로 띄워 5번
            p = subprocess.run(  # noqa: S603 - 고정 인자
                [sys.executable, "-m", "evaluation.classification.export", "probe", kind],
                capture_output=True,
                text=True,
                encoding="utf-8",
                cwd=AI_ROOT,
                check=True,
            )
            runs.append(json.loads(p.stdout.splitlines()[-1]))
        metrics[kind] = {
            "importAndLoadMs": latency_summary([r["importAndLoadMs"] for r in runs]),
            "firstInferenceMs": latency_summary([r["firstInferenceMs"] for r in runs]),
            "rssIncreaseMiB": float(np.median([r["rssIncreaseMiB"] for r in runs])),
            **{b: latency_summary([x for r in runs for x in r["ms"][b]]) for b in ("batch1", "batch16")},
        }
        m = metrics[kind]
        print(
            kind,
            "load",
            m["importAndLoadMs"]["medianMs"],
            "b1",
            m["batch1"]["medianMs"],
            m["batch1"]["p95Ms"],
            "b16",
            m["batch16"]["medianMs"],
            "rss",
            round(m["rssIncreaseMiB"]),
        )
    EvalResult(
        "performance",
        "classifier-runtime",
        None,
        {"kinds": KINDS, "threads": 2, "processes": 5, "repeats": 500, "window": 40},
        metrics,
        2500,
        model_version=selected()["arch"],
        limitations=["난수 입력의 추론 시간이다(전처리 제외).", "이 PC(Windows, i3-14100F) 결과다."],
    ).write()


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "probe":
        print(json.dumps(probe(sys.argv[2])))
    elif cmd in ("convert", "latency"):
        {"convert": convert, "latency": latency}[cmd]()
    else:
        raise SystemExit(__doc__)
