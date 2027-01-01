"""AI 서버 기동과 모델 메모리 해제를 실제 프로세스로 잰다.

python -m evaluation.performance.server boot --runs 5     # 분류 실행기별 서버 준비 시간과 메모리
python -m evaluation.performance.server resources         # 실제 모델을 올렸다 내린 뒤 메모리
"""

from __future__ import annotations

import argparse
import os
import secrets
import subprocess
import sys
import time
from pathlib import Path

import httpx
import psutil

from evaluation.common.result import EvalResult
from evaluation.common.stats import latency_summary

PORT = 18119
MODEL = "exercise-classifier-syn-v0.2.0"
MB = 2**20


def boot_once(runtime: str) -> dict:
    token = secrets.token_hex(24)
    env = os.environ | {
        "APP_ENV": "test",
        "AI_INTERNAL_SERVICE_TOKEN": token,
        "AI_EXERCISE_CLASSIFICATION_MODEL_ID": MODEL,
        "AI_EXERCISE_CLASSIFICATION_ALLOW_EXPERIMENTAL": "true",
        "AI_EXERCISE_CLASSIFICATION_RUNTIME": runtime,
        "AI_AGENT_ENABLED": "false",
    }
    cmd = [sys.executable, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", str(PORT)]
    t = time.perf_counter()
    p = subprocess.Popen(cmd, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)  # noqa: S603
    base, head = f"http://127.0.0.1:{PORT}", {"Authorization": f"Bearer {token}"}
    try:
        while True:
            try:
                if httpx.get(f"{base}/health/live", timeout=1).status_code == 200:
                    break
            except httpx.HTTPError:
                if p.poll() is not None or time.perf_counter() - t > 90:
                    raise RuntimeError("server did not start") from None
                time.sleep(0.02)
        boot = (time.perf_counter() - t) * 1000
        t = time.perf_counter()
        r = httpx.get(f"{base}/internal/v1/models/exercise-classification", headers=head, timeout=60)
        r.raise_for_status()
        r = r.json()
        first = (time.perf_counter() - t) * 1000
        if not r["available"] or r["activeModelId"] != MODEL:
            raise RuntimeError(f"model not served: {r['unavailableReason']}")
        root = psutil.Process(p.pid)
        rss = sum(x.memory_info().rss for x in [root, *root.children(recursive=True)])
        return {"bootMs": boot, "firstModelRequestMs": first, "rssMiB": rss / MB}
    finally:
        for x in [*psutil.Process(p.pid).children(recursive=True), p]:
            x.kill()
        p.wait()


def boot(runs: int) -> None:
    rows: dict[str, list[dict]] = {"PYTORCH": [], "ONNXRUNTIME": []}
    for _ in range(runs):
        for k in rows:  # 번갈아 재서 디스크 캐시 차이를 나눈다
            rows[k].append(boot_once(k))
    metrics = {
        k: {
            "bootMs": latency_summary([r["bootMs"] for r in v]),
            "firstModelRequestMs": latency_summary([r["firstModelRequestMs"] for r in v]),
            "serverRssMiB": round(sorted(r["rssMiB"] for r in v)[len(v) // 2], 1),
        }
        for k, v in rows.items()
    }
    res = EvalResult(
        engine="performance",
        name="server-boot",
        dataset=None,
        config={"runs": runs, "model": MODEL, "otherModelsLoaded": False},
        metrics=metrics,
        sample_count=runs * 2,
        model_version=MODEL,
        limitations=["파일이 디스크 캐시에 있는 상태다. PC를 켠 직후의 첫 기동은 더 느리다."],
    )
    print(metrics, res.write().name)


def resources() -> None:
    from app.core.config import Settings
    from app.engines.speech_transcription import SpeechTranscriptionEngine
    from app.rag.embeddings.provider import LocalEmbeddingProvider
    from app.rag.model_registry import resolve
    from app.rag.reranking.provider import LocalReranker
    from app.services.model_resources import ModelCapacityExceeded, ModelResourceManager, _process_bytes

    s = Settings(AI_STT_ENABLED=True)  # type: ignore[call-arg]
    rss = lambda: round(_process_bytes() / MB, 1)  # noqa: E731

    def build(budget_mb: int = 0) -> tuple[ModelResourceManager, list[str], dict]:
        m = ModelResourceManager(budget_mb * MB)
        SpeechTranscriptionEngine(s, m)
        root = Path(s.rag_models_dir)
        emb = LocalEmbeddingProvider(resolve(s.rag_embedding_model_id, "EMBEDDING"), root, resources=m)
        rer = LocalReranker(resolve(s.rag_reranker_model_id, "RERANKER"), root, s.rag_threads, resources=m)
        keys = [emb.spec.model_id, rer.spec.model_id, s.stt_model_id]
        return m, keys, {keys[0]: emb, keys[1]: rer}

    m, keys, _ = build()
    steps = []
    base = rss()
    for cycle in (1, 2):
        for k in keys:
            with m.lease(k):
                pass
            snap = next(x for x in m.snapshot()["models"] if x["modelId"] == k)
            steps.append({"cycle": cycle, "action": "load", "model": k, "ms": snap["loadMs"], "privateMiB": rss()})
        for k in keys:
            m.unload(k)
            steps.append({"cycle": cycle, "action": "unload", "model": k, "ms": None, "privateMiB": rss()})
    for x in steps:
        print(x)

    # 상한: 세 모델을 함께 올릴 수 없는 크기로 두고 차례로 요청한다
    sizes = {k: next(e.bytes for e in m._entries.values() if e.key == k) / MB for k in keys}  # noqa: SLF001
    budget = int(max(sizes.values()) * 1.05 + min(sizes.values()) * 0.5)
    b, _, _ = build(budget)
    order, peak = [], 0.0
    for k in [*keys, *keys]:
        with b.lease(k):
            peak = max(peak, b.snapshot()["usedBytes"] / MB)
        order.append([x["modelId"] for x in b.snapshot()["models"] if x["state"] == "READY"])
    refused = None
    big = max(sizes, key=lambda k: sizes[k])
    with b.lease(big):
        for k in keys:
            if k == big:
                continue
            try:
                with b.lease(k):
                    pass
            except ModelCapacityExceeded:
                refused = k
        still = next(x["state"] for x in b.snapshot()["models"] if x["modelId"] == big)
    metrics = {
        "basePrivateMiB": base,
        "allLoadedPrivateMiB": steps[len(keys) - 1]["privateMiB"],
        "afterUnloadPrivateMiB": [steps[2 * len(keys) - 1]["privateMiB"], steps[-1]["privateMiB"]],
        "steps": steps,
        "budget": {
            "budgetMiB": budget,
            "peakManagedMiB": round(peak, 1),
            "loads": {x["modelId"]: x["loadCount"] for x in b.snapshot()["models"]},
            "readyAfterEachRequest": order,
            "inUseModelKept": still == "READY",
            "refusedWhileBigInUse": refused,
        },
    }
    res = EvalResult(
        engine="performance",
        name="model-resources",
        dataset=None,
        config={"models": keys, "cycles": 2},
        metrics=metrics,
        sample_count=len(steps),
        limitations=[
            "해제한 뒤에도 PyTorch 같은 라이브러리 코드는 메모리에 남는다. 그래서 시작 값으로 돌아가지 않는다."
        ],
    )
    print(metrics["budget"], res.write().name)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=("boot", "resources"))
    ap.add_argument("--runs", type=int, default=5)
    a = ap.parse_args()
    boot(a.runs) if a.cmd == "boot" else resources()


if __name__ == "__main__":
    main()
