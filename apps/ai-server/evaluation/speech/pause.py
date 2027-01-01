"""일시정지·재개 뒤 첫 단어가 빠지는 문제(STEP 14에서 한 번 관찰)를 두 부분으로 나눠 확인한다.

  python -m evaluation.speech.pause source <폴더>      가짜 마이크용 WAV(TTS 음성 이어 붙임)를 만든다
  (apps/frontend) node e2e/tools/recorder-pause.mjs <폴더>/source.wav <폴더>
  python -m evaluation.speech.pause recorder <폴더>    녹음기: 녹음에서 빠진 길이와 실제로 멈춰 있던 시간을 비교한다
  python -m evaluation.speech.pause decoder --model whisper-small   인식기: 이어 붙은 음성에서 뒤 문장의 첫 단어가 남는지

decoder는 FLEURS dev 발화 두 개를 이어 붙인다. 뒤 발화의 시작을 소리가 나기 직전(0 ms)·300 ms 전에서 자르거나, 이미 말하는
중간(첫 150 ms를 잃음)에서 자른다. VAD를 켠 것과 끈 것을 함께 본다.
"""

from __future__ import annotations

import argparse
import json
from dataclasses import replace
from pathlib import Path

import numpy as np

from app.speech import evaluation as ev
from app.speech.eval_dataset import SR, base_items, decode16k, wav_bytes
from app.speech.pipeline import DecodingConfig, SttRuntime, transcribe_bytes
from evaluation.common.datasets import dataset_ref
from evaluation.common.env import AI_ROOT
from evaluation.common.result import EvalResult, tree_hash
from evaluation.speech.fleurs import DATASET, load

CUTS = {"gap1000ms": None, "before300ms": 300, "before0ms": 0, "inside150ms": -150}


def source(out: Path) -> None:
    out.mkdir(parents=True, exist_ok=True)
    parts = [decode16k(b.audio) for b in base_items()]
    (out / "source.wav").write_bytes(wav_bytes(np.concatenate(parts)[: SR * 60]))


def envelope_shift(rec: np.ndarray, src: np.ndarray, at: int, width: int) -> tuple[float, float]:
    """녹음의 [at, at+width)가 원본의 어디인지(샘플)와 정규화 상관."""
    w = rec[at : at + width].astype(np.float64)
    w = w - w.mean()
    n = 1 << (src.size + width - 1).bit_length()
    corr = np.fft.irfft(np.fft.rfft(src, n) * np.conj(np.fft.rfft(w, n)), n)[: src.size - width]
    c = np.concatenate([[0.0], np.cumsum(src.astype(np.float64) ** 2)])
    energy = np.sqrt(np.maximum(c[width:][: corr.size] - c[:-width][: corr.size], 1e-9))
    score = np.abs(corr) / (energy * np.linalg.norm(w) + 1e-9)
    i = int(np.argmax(score))
    return float(i), float(score[i])


def recorder(out: Path) -> None:
    src = decode16k((out / "source.wav").read_bytes())
    rows, agent = [], None
    for meta in sorted(out.glob("rec-*.json")):
        m = json.loads(meta.read_text(encoding="utf-8"))
        agent = m["userAgent"]
        rec = decode16k(meta.with_suffix(".webm").read_bytes())
        played = 0.0  # 녹음 시간축에서 각 이음매의 위치
        last = 0.0
        for k, (a, b) in enumerate(m["pauses"]):
            played += a - last
            last = b
            seam = int(played / 1000 * SR)
            w = int(1.2 * SR)
            before = envelope_shift(rec, src, seam - w - int(0.3 * SR), w)
            after = envelope_shift(rec, src, seam + int(0.3 * SR), w)
            skipped = (after[0] - before[0] - (w + 0.6 * SR)) / SR * 1000
            rows.append(
                {
                    "recording": meta.stem,
                    "pause": k + 1,
                    "pausedMs": round(b - a, 1),
                    "skippedMs": round(skipped, 1),
                    "extraLossMs": round(skipped - (b - a), 1),
                    "correlation": round(min(before[1], after[1]), 3),
                }
            )
    ok = [r for r in rows if r["correlation"] >= 0.5]
    loss = np.array([r["extraLossMs"] for r in ok])
    for r in rows:
        print(r)
    res = EvalResult(
        engine="speech",
        name="recorder-pause",
        dataset=dataset_ref("remove-stt-ko-tts", "v1"),
        config={"recorder": "MediaRecorder audio/webm;codecs=opus timeslice 1000", "userAgent": agent},
        metrics={
            "pauses": len(rows),
            "aligned": len(ok),
            "extraLossMs": {
                "median": round(float(np.median(loss)), 1),
                "min": round(float(loss.min()), 1),
                "max": round(float(loss.max()), 1),
            },
            "rows": rows,
        },
        sample_count=len(rows),
        limitations=[
            "가짜 마이크(파일 재생)와 Edge에서만 쟀다. 실제 마이크, Safari, Firefox는 확인하지 않았다.",
            "extraLossMs가 음수면 멈춰 있던 시간보다 적게 빠졌다는 뜻이다(멈추기 직전 처리 중이던 소리가 들어감).",
        ],
    )
    print(res.write().name, res.metrics["extraLossMs"])


def first_word_kept(ref: str, hyp: str) -> bool:
    """뒤 문장 첫 어절의 글자 절반 이상이 전사에 남았는지. 앞 문장 뒤쪽과 섞이지 않도록 뒤 문장과 정렬한 구간만 본다."""
    r, h = ev.no_space(ref), ev.no_space(hyp)
    word = ev.no_space(ref.split()[0] if len(ref.split()[0]) > 1 else "".join(ref.split()[:2]))
    n, m = len(r), len(h)
    # r 전체를 h의 어느 위치에서든 시작해 맞춘다(h의 앞부분 건너뛰기는 무료)
    d = np.zeros((n + 1, m + 1), dtype=int)
    d[:, 0] = np.arange(n + 1)
    for i in range(1, n + 1):
        for j in range(1, m + 1):
            d[i, j] = min(d[i - 1, j - 1] + (r[i - 1] != h[j - 1]), d[i - 1, j] + 1, d[i, j - 1] + 1)
    i, j, hit = n, int(np.argmin(d[n])), 0
    while i > 0:
        if j > 0 and d[i, j] == d[i - 1, j - 1] + (r[i - 1] != h[j - 1]):
            hit += i <= len(word) and r[i - 1] == h[j - 1]
            i, j = i - 1, j - 1
        elif d[i, j] == d[i - 1, j] + 1:
            i -= 1
        else:
            j -= 1
    return hit * 2 >= len(word)


def onset(x: np.ndarray) -> int:
    """사람 음성의 시작: 10 ms 단위 에너지가 발화 최댓값보다 25 dB 낮은 값을 처음 넘는 곳."""
    f = SR // 100
    rms = np.sqrt(np.mean(x[: x.size // f * f].reshape(-1, f) ** 2, axis=1))
    return int(np.nonzero(rms > rms.max() * 10 ** (-25 / 20))[0][0]) * f


def decoder(model: str, pairs: int, threads: int) -> None:
    items = load("dev", pairs * 2)
    rt = SttRuntime(models_dir=AI_ROOT / "models" / "stt", model_id=model, cpu_threads=threads, compute_type="int8")
    base = DecodingConfig()
    out: dict[str, dict] = {}
    for vad in (True, False):
        for name, cut in CUTS.items():
            kept, lost = 0, []
            for a, b in zip(items[::2], items[1::2], strict=True):
                x, y = decode16k(a.path.read_bytes()), decode16k(b.path.read_bytes())
                s = onset(y)
                tail = y if cut is None else y[max(0, s - int(cut * SR / 1000)) :]
                joint = [x, np.zeros(SR, np.float32), tail] if cut is None else [x, tail]
                audio = wav_bytes(np.concatenate(joint))
                t = transcribe_bytes(audio, rt, replace(base, vad_filter=vad))["transcriptionText"]
                good = first_word_kept(b.reference, t)
                kept += good
                if not good:
                    lost.append(b.sample_id)
            out[f"{name}-{'vad' if vad else 'novad'}"] = {"kept": kept, "pairs": pairs, "lostSampleIds": lost}
            print(model, name, "vad" if vad else "novad", kept, "/", pairs, flush=True)
    EvalResult(
        engine="speech",
        name=f"resume-first-word-{model}",
        dataset=dataset_ref(*DATASET, split=f"dev:first{pairs * 2}"),
        config={"decoding": base.as_record(model, ""), "cutsMs": {k: v for k, v in CUTS.items()}, "pairs": pairs},
        metrics=out,
        sample_count=pairs * len(out),
        model_version=model,
        model_hash=tree_hash(AI_ROOT / "models" / "stt" / model),
        seed=base.random_seed,
        limitations=[
            "서로 다른 화자의 낭독을 이어 붙였다. 한 사람이 말하다 멈춘 상담 녹음이 아니다.",
            "첫 어절 글자의 절반 이상이 남으면 남은 것으로 셌다.",
        ],
    ).write()


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=("source", "recorder", "decoder"))
    ap.add_argument("dir", type=Path, nargs="?")
    ap.add_argument("--model", default="whisper-small")
    ap.add_argument("--pairs", type=int, default=20)
    ap.add_argument("--threads", type=int, default=2)
    a = ap.parse_args()
    if a.cmd == "decoder":
        decoder(a.model, a.pairs, a.threads)
    else:
        {"source": source, "recorder": recorder}[a.cmd](a.dir)


if __name__ == "__main__":
    main()
