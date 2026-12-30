"""STEP 14 STT 평가·벤치마크 — 실제 faster-whisper 모델로 생성 음성 평가 데이터를 전사하고 지표를 계산한다.

사용:
  python scripts/stt_evaluate.py --models whisper-tiny,whisper-base,whisper-small --configs default,novad,prompt \
      --out ../../docs/assets/step14/evaluation
- (모델, 설정)마다 별도 프로세스에서 실행 → Cold Start·Peak RSS(psutil 50 ms 샘플링)를 깨끗하게 잰다.
- 모든 음성은 GENERATED_TEST_AUDIO(TTS)다. 결과를 실제 사람·상담 음성 성능으로 해석하지 않는다.
- 실행하지 않은 모델·설정은 결과에 넣지 않는다.
"""

from __future__ import annotations

import argparse
import json
import os
import platform
import statistics
import subprocess
import sys
import threading
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

CONFIGS = {
    "default": {"vad_filter": True, "domain_prompt": False},
    "novad": {"vad_filter": False, "domain_prompt": False},
    "prompt": {"vad_filter": True, "domain_prompt": True},
}


def pct(xs: list[float], p: float) -> float | None:
    if not xs:
        return None
    s = sorted(xs)
    return round(s[min(len(s) - 1, int(round(p / 100 * (len(s) - 1))))], 4)


def worker(model_id: str, config: str, threads: int, out_path: Path) -> None:
    import psutil

    from app.speech.eval_dataset import base_items, derived_items
    from app.speech.model_loader import runtime_versions
    from app.speech.pipeline import DecodingConfig, SttRuntime, transcribe_bytes

    proc = psutil.Process()
    peak = {"rss": proc.memory_info().rss}
    stop = threading.Event()

    def sample() -> None:
        while not stop.is_set():
            peak["rss"] = max(peak["rss"], proc.memory_info().rss)
            time.sleep(0.05)

    th = threading.Thread(target=sample, daemon=True)
    th.start()
    base = base_items()
    items = base + derived_items(base)
    rt = SttRuntime(models_dir=Path("models/stt"), model_id=model_id, cpu_threads=threads)
    cfg = DecodingConfig(**CONFIGS[config])
    rss_before = proc.memory_info().rss
    results = []
    for it in items:
        r = transcribe_bytes(it.audio, rt, cfg)
        results.append(
            {
                "sampleId": it.sample_id,
                "category": it.category,
                "split": it.split,
                "derived": it.derived,
                "reference": it.reference,
                "hypothesis": r["transcriptionText"],
                "tags": it.tags,
                "speechOnsetsMs": it.speech_onsets_ms,
                "segments": [
                    {"startMs": s["startMs"], "endMs": s["endMs"], "text": s["text"], "flags": s["qualityFlags"]}
                    for s in r["segments"]
                ],
                "qualityStatus": r["qualityStatus"],
                "qualityFlags": r["qualityFlags"],
                "language": r["language"],
                "audioDurationMs": r["audioDurationMs"],
                "speechDurationMs": r["speechDurationMs"],
                "timings": r["timings"],
                "processingTimeMs": r["processingTimeMs"],
                "realTimeFactor": r["realTimeFactor"],
                "decodingConfigHash": r["decodingConfigHash"],
            }
        )
    stop.set()
    th.join()
    model_dir = Path("models/stt") / model_id
    size = sum(p.stat().st_size for p in model_dir.rglob("*") if p.is_file())
    out_path.write_text(
        json.dumps(
            {
                "modelId": model_id,
                "config": config,
                "decodingConfig": results[0] and transcribe_config_record(cfg, model_id),
                "cpuThreads": threads,
                "computeType": "int8",
                "device": "cpu",
                "runtimeVersions": runtime_versions(),
                "modelBytes": size,
                "rssBeforeModelMb": round(rss_before / 2**20, 1),
                "peakRssMb": round(peak["rss"] / 2**20, 1),
                "results": results,
            },
            ensure_ascii=False,
            indent=1,
        ),
        encoding="utf-8",
    )


def transcribe_config_record(cfg: object, model_id: str) -> dict:
    from app.speech.model_registry import load_manifest

    return cfg.as_record(model_id, load_manifest()[model_id].model_revision)  # type: ignore[attr-defined]


def summarize(run: dict) -> dict:
    from app.speech import evaluation as ev
    from app.speech.terminology import DOMAIN_TERMS

    res = run["results"]
    spoken = [r for r in res if r["reference"]]
    silent = [r for r in res if not r["reference"]]

    def rates(rows: list[dict]) -> dict:
        return {
            "cerStrict": ev.aggregate(
                [ev.char_counts(ev.strict(r["reference"]), ev.strict(r["hypothesis"])) for r in rows]
            ),
            "cerNormalized": ev.aggregate(
                [ev.char_counts(ev.normalized(r["reference"]), ev.normalized(r["hypothesis"])) for r in rows]
            ),
            "cerWhitespaceInsensitive": ev.aggregate(
                [ev.char_counts(ev.no_space(r["reference"]), ev.no_space(r["hypothesis"])) for r in rows]
            ),
            "cerNumeralNormalized": ev.aggregate(
                [
                    ev.char_counts(
                        ev.numeral_normalized(r["reference"]).replace(" ", ""),
                        ev.numeral_normalized(r["hypothesis"]).replace(" ", ""),
                    )
                    for r in rows
                ]
            ),
            "wer": ev.aggregate(
                [ev.word_counts(ev.normalized(r["reference"]), ev.normalized(r["hypothesis"])) for r in rows]
            ),
            "samples": len(rows),
        }

    by_split = {s: rates([r for r in spoken if r["split"] == s and not r["derived"]]) for s in ("dev", "test")}
    test_rows = [r for r in spoken if r["split"] == "test"]
    by_cat: dict[str, dict] = {}
    for c in sorted({r["category"] for r in test_rows}):
        by_cat[c] = rates([r for r in test_rows if r["category"] == c])
    crit_tot: dict[str, int] = {}
    examples = []
    for r in test_rows:
        ce = ev.critical_errors({**r["tags"]}, r["hypothesis"])
        for k, v in ce.items():
            if isinstance(v, int):
                crit_tot[k] = crit_tot.get(k, 0) + v
        if ce["lateralityErrors"] or ce["negationErrors"] or ce["numberErrors"]:
            examples.append(
                {
                    "sampleId": r["sampleId"],
                    "reference": r["reference"],
                    "hypothesis": r["hypothesis"],
                    "lateralityErrors": ce["lateralityErrors"],
                    "negationErrors": ce["negationErrors"],
                    "numberErrors": ce["numberErrors"],
                }
            )
    insertions = []
    for r in spoken:
        ins = ev.term_insertions(r["reference"], r["hypothesis"], DOMAIN_TERMS)
        if ins:
            insertions.append({"sampleId": r["sampleId"], "terms": ins})
    silence = {
        "items": len(silent),
        "falseTranscriptions": sum(1 for r in silent if r["hypothesis"].strip()),
        "insertedCharacters": sum(len(ev.no_space(r["hypothesis"])) for r in silent),
        "noSpeechDetected": sum(1 for r in silent if r["qualityStatus"] == "NO_SPEECH"),
        "hypotheses": {r["sampleId"]: r["hypothesis"] for r in silent},
    }
    onset_err = []
    out_of_range = 0
    ordering = 0
    for r in res:
        prev = -1
        for s in r["segments"]:
            if (
                s["startMs"] is None
                or s["endMs"] is None
                or s["startMs"] < 0
                or s["endMs"] < s["startMs"]
                or s["endMs"] > r["audioDurationMs"] + 500
            ):
                out_of_range += 1
            if s["startMs"] is not None and s["startMs"] < prev:
                ordering += 1
            prev = s["startMs"] if s["startMs"] is not None else prev
        for onset in r["speechOnsetsMs"]:
            starts = [s["startMs"] for s in r["segments"] if s["startMs"] is not None]
            if starts:
                onset_err.append(min(abs(st - onset) for st in starts))
    rtf = [r["realTimeFactor"] for r in res if r["realTimeFactor"] is not None]
    inf = [r["timings"]["inferenceMs"] for r in res]
    total_audio = sum(r["audioDurationMs"] for r in res)
    total_proc = sum(r["processingTimeMs"] for r in res)
    load = next((r["timings"]["modelLoadMs"] for r in res if r["timings"]["modelColdStart"]), None)
    return {
        "modelId": run["modelId"],
        "config": run["config"],
        "cpuThreads": run["cpuThreads"],
        "runtimeVersions": run["runtimeVersions"],
        "modelBytes": run["modelBytes"],
        "peakRssMb": run["peakRssMb"],
        "accuracy": {"bySplit": by_split, "testByCategory": by_cat},
        "criticalTest": crit_tot,
        "criticalErrorExamples": examples,
        "domainTermInsertions": insertions,
        "silence": silence,
        "timestamps": {
            "onsetReference": "에너지 기반 기준(깨끗한 TTS에서 -40 dBFS 첫 프레임) — 사람이 표시한 정답 아님",
            "onsetSamples": len(onset_err),
            "onsetMaeMs": round(statistics.mean(onset_err), 1) if onset_err else None,
            "onsetErrorsMs": [round(e) for e in onset_err],
            "outOfRangeSegments": out_of_range,
            "orderingErrors": ordering,
        },
        "performance": {
            "modelLoadMs": load,
            "items": len(res),
            "totalAudioS": round(total_audio / 1000, 2),
            "totalProcessingS": round(total_proc / 1000, 2),
            "overallRtf": round(total_proc / total_audio, 4) if total_audio else None,
            "rtfP50": pct(rtf, 50),
            "rtfP95": pct(rtf, 95),
            "inferenceMsP50": pct(inf, 50),
            "inferenceMsP95": pct(inf, 95),
        },
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--models", default="whisper-tiny,whisper-base,whisper-small")
    ap.add_argument("--configs", default="default")
    ap.add_argument("--threads", type=int, default=2)
    ap.add_argument("--out", default="../../docs/assets/step14/evaluation")
    ap.add_argument("--worker", nargs=3)
    a = ap.parse_args()
    if a.worker:
        worker(a.worker[0], a.worker[1], a.threads, Path(a.worker[2]))
        return
    out = Path(a.out)
    (out / "runs").mkdir(parents=True, exist_ok=True)
    summaries = []
    for m in a.models.split(","):
        for c in a.configs.split(","):
            path = out / "runs" / f"{m}-{c}.json"
            t0 = time.perf_counter()
            cmd = [sys.executable, __file__, "--threads", str(a.threads), "--worker", m, c, str(path)]
            subprocess.run(cmd, check=True)  # noqa: S603 - 셸 미사용·고정 인자
            run = json.loads(path.read_text(encoding="utf-8"))
            s = summarize(run)
            s["wallClockS"] = round(time.perf_counter() - t0, 1)
            summaries.append(s)
            print(
                m,
                c,
                "CER(norm,test)",
                s["accuracy"]["bySplit"]["test"]["cerNormalized"]["microRate"],
                "RTF",
                s["performance"]["overallRtf"],
                flush=True,
            )
    import ctranslate2

    env = {
        "python": platform.python_version(),
        "platform": platform.platform(),
        "machine": platform.machine(),
        "processor": platform.processor(),
        "cpuCount": os.cpu_count(),
        "cudaDevices": ctranslate2.get_cuda_device_count(),
        "note": "CPU int8 측정만 수행(GPU 측정 없음)",
    }
    (out / "summary.json").write_text(
        json.dumps(
            {
                "dataset": "remove-stt-ko-eval-v1 (GENERATED_TEST_AUDIO, TTS Heami)",
                "environment": env,
                "runs": summaries,
                "measuredAt": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
            },
            ensure_ascii=False,
            indent=1,
        ),
        encoding="utf-8",
    )


if __name__ == "__main__":
    main()
