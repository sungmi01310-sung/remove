"""STEP 14 자원 격리 시나리오 측정 — STT가 기존 기하 분석(보행 엔진)의 지연을 얼마나 늘리는지.

  python scripts/stt_resource.py --model whisper-small --threads 2

시나리오(각 역할은 별도 프로세스 — 운영의 FastAPI 스레드 실행과 같지는 않지만 CPU 경쟁은 같은 방식으로 재현):
  A: 보행 분석(합성 좌표 300프레임) 단독 반복
  B: STT 단독(생성 음성 D_LONG 3개를 이어 붙인 긴 음성)
  C: A + B 동시
  D: STT 2개 동시(동시성 2를 허용했을 때의 RTF)
  E: STEP 13 실시간 WebSocket + STT — 로컬에서 실행하지 않음(Node 실시간 스택·Redis 필요) → NOT_RUN으로 기록
결과: docs/assets/step14/evaluation/resource/scenarios.json. 음성·전사 텍스트는 출력하지 않는다.
"""

from __future__ import annotations

import argparse
import json
import os
import platform
import subprocess
import sys
import time
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

GEO_SECONDS = 25.0


def geo_role(out: Path, seconds: float) -> None:
    import gzip

    from app.analysis.gait.engine import GaitRequest, analyze_gait
    from app.analysis.gait.synthetic import SyntheticGaitConfig, generate, to_landmark_batches
    from app.analysis.posture.config import DEFAULT_CONFIG as LIMITS
    from app.preprocessing.landmark_reader import parse_batches

    pose = {"name": "synthetic", "variant": "FULL", "version": "-", "checksum": "0" * 64, "sdk_version": "-"}
    req = GaitRequest(
        "0de30000-0000-7000-8000-00000000be14",
        "LEFT_SIDE",
        "IMAGE_LEFT_TO_RIGHT",
        "OVERGROUND",
        False,
        "SYNTHETIC_TEST",
        "1.0",
        "1.0",
        pose,
    )
    g = generate(SyntheticGaitConfig(duration_s=10.0, fps=30.0, fps_jitter=0.0))
    batches = [gzip.compress(b, mtime=0) for b in to_landmark_batches(g, 90)]

    def once() -> float:
        t0 = time.perf_counter()
        frames = parse_batches([(i + 1, gzip.decompress(b)) for i, b in enumerate(batches)], LIMITS.max_frames)
        analyze_gait(frames, req, input_artifact_hash="0" * 64)
        return (time.perf_counter() - t0) * 1000

    once()  # 워밍업(통계 제외)
    lat: list[float] = []
    started = time.time()
    end = time.perf_counter() + seconds
    stamps: list[float] = []
    while time.perf_counter() < end:
        lat.append(once())
        stamps.append(round(time.time(), 3))
    a = np.asarray(lat)
    out.write_text(
        json.dumps(
            {
                "role": "geometry",
                "window": [round(started, 2), round(time.time(), 2)],
                "calls": len(lat),
                "p50Ms": round(float(np.median(a)), 2),
                "p95Ms": round(float(np.percentile(a, 95)), 2),
                "maxMs": round(float(a.max()), 2),
                "samples": [[t, round(v, 2)] for t, v in zip(stamps, lat, strict=True)],
            }
        ),
        encoding="utf-8",
    )


def long_audio() -> tuple[bytes, float]:
    from app.speech.eval_dataset import base_items, decode16k, wav_bytes

    longs = [it for it in base_items() if it.category == "D_LONG"][:3]
    gap = np.zeros(16000, dtype=np.float32)
    parts: list[np.ndarray] = []
    for it in longs:
        parts += [decode16k(it.audio), gap]
    x = np.concatenate(parts)
    return wav_bytes(x), len(x) / 16000


def stt_role(out: Path, model: str, threads: int) -> None:
    from app.speech.model_loader import get_model
    from app.speech.pipeline import SttRuntime, transcribe_bytes

    rt = SttRuntime(models_dir=Path("models/stt"), model_id=model, cpu_threads=threads)
    get_model(model, rt.models_dir, rt.device, rt.compute_type, threads)  # 적재는 측정에서 제외(warm)
    data, dur = long_audio()
    started = time.time()
    t0 = time.perf_counter()
    r = transcribe_bytes(data, rt)
    wall = time.perf_counter() - t0
    out.write_text(
        json.dumps(
            {
                "role": "stt",
                "window": [round(started, 2), round(time.time(), 2)],
                "modelId": model,
                "audioS": round(dur, 2),
                "processingS": round(wall, 2),
                "rtf": round(wall / dur, 4),
                "inferenceMs": r["timings"]["inferenceMs"],
                "segments": len(r["segments"]),
            }
        ),
        encoding="utf-8",
    )


def spawn(role: str, out: Path, a: argparse.Namespace) -> subprocess.Popen:
    cmd = [sys.executable, __file__, "--role", role, "--out-file", str(out), "--model", a.model]
    cmd += ["--threads", str(a.threads)]
    return subprocess.Popen(cmd)  # noqa: S603 - 셸 미사용·고정 인자


def run(a: argparse.Namespace) -> None:
    tmp = Path(a.tmp)
    tmp.mkdir(parents=True, exist_ok=True)

    def go(roles: list[str]) -> list[dict]:
        outs = [tmp / f"{r}-{i}.json" for i, r in enumerate(roles)]
        for o in outs:
            o.unlink(missing_ok=True)
        procs = [spawn(r, o, a) for r, o in zip(roles, outs, strict=True)]
        for p in procs:
            if p.wait() != 0:
                raise SystemExit("role failed")
        return [json.loads(o.read_text(encoding="utf-8")) for o in outs]

    scen = []
    (geo_a,) = go(["geo"])
    scen.append({"id": "A", "label": "보행 분석 단독", "geometryP95Ms": geo_a["p95Ms"], "geometry": geo_a})
    (stt_b,) = go(["stt"])
    scen.append({"id": "B", "label": "STT 단독", "sttRtf": stt_b["rtf"], "stt": [stt_b]})
    stt_c, geo_c = go(["stt", "geo"])
    overlap = max(0.0, min(stt_c["window"][1], geo_c["window"][1]) - max(stt_c["window"][0], geo_c["window"][0]))
    w0, w1 = stt_c["window"]
    inside = np.asarray([v for t, v in geo_c["samples"] if w0 <= t <= w1])
    during = {
        "calls": int(inside.size),
        "p50Ms": round(float(np.median(inside)), 2) if inside.size else None,
        "p95Ms": round(float(np.percentile(inside, 95)), 2) if inside.size else None,
    }
    scen.append(
        {
            "id": "C",
            "geometryDuringStt": during,
            "overlapS": round(overlap, 2),
            "label": "보행 분석 + STT 동시",
            "geometryP95Ms": during["p95Ms"],
            "sttRtf": stt_c["rtf"],
            "geometry": geo_c,
            "stt": [stt_c],
        }
    )
    d1, d2 = go(["stt", "stt"])
    scen.append({"id": "D", "label": "STT 2개 동시", "sttRtf": max(d1["rtf"], d2["rtf"]), "stt": [d1, d2]})
    scen.append(
        {
            "id": "E",
            "label": "실시간 WebSocket + STT",
            "status": "NOT_RUN",
            "reason": "로컬에 Redis·Node 실시간 스택 없음",
        }
    )
    res = {
        "measuredAt": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "environment": {
            "platform": platform.platform(),
            "processor": platform.processor(),
            "cpuCount": os.cpu_count(),
            "sttCpuThreads": a.threads,
        },
        "note": "역할별 별도 프로세스. 보행 입력은 합성 좌표, STT 입력은 생성 음성(TTS). 실제 환자 데이터 아님",
        "geometryWindowS": GEO_SECONDS,
        "scenarios": scen,
    }
    for sc in scen:
        if "geometry" in sc:
            sc["geometry"].pop("samples", None)
    out = Path(a.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(res, ensure_ascii=False, indent=1), encoding="utf-8")
    for s in scen:
        print(s["id"], s.get("geometryP95Ms"), s.get("sttRtf"), s.get("status", ""))


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", default="whisper-small")
    ap.add_argument("--threads", type=int, default=2)
    ap.add_argument("--role")
    ap.add_argument("--out-file")
    ap.add_argument("--tmp", default="evaluation/stt/derived/resource")
    ap.add_argument("--out", default="../../docs/assets/step14/evaluation/resource/scenarios.json")
    a = ap.parse_args()
    if a.role == "geo":
        geo_role(Path(a.out_file), GEO_SECONDS)
    elif a.role == "stt":
        stt_role(Path(a.out_file), a.model, a.threads)
    else:
        run(a)


if __name__ == "__main__":
    main()
