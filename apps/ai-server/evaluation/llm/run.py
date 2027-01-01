"""로컬 LLM(Ollama) 실행 비용: 적재, 프롬프트 처리, 생성, 문맥 길이, 기능 전환, 메모리.

  python -m evaluation.llm.run --model qwen3-4b-instruct-q4km        # 다른 작업이 없을 때

- 시간은 Ollama가 응답에 적어 주는 단계별 시간(load/prompt_eval/eval)이다.
- 기능 전환: 치료 일지는 num_ctx 8192, 문서 답변은 4096을 쓴다. Ollama는 num_ctx가 바뀌면 모델을 다시 올린다.
- 프롬프트는 합성 상담(dev)이다. 입력과 출력 본문은 저장하지 않는다.
"""

from __future__ import annotations

import argparse
import re
import subprocess
import threading
import time

import httpx

from app.llm.extraction import extraction_json_schema
from app.llm.model_registry import load_manifest
from app.llm.prompts import get_prompt, render_messages
from evaluation.common.datasets import dataset_ref
from evaluation.common.result import EvalResult
from evaluation.common.stats import latency_summary
from evaluation.soap.run import cases, segments


class DockerMemory:
    """docker stats로 컨테이너 메모리 최댓값을 읽는다(약 2초 간격이라 짧은 최고점은 놓칠 수 있다)."""

    def __init__(self, name: str) -> None:
        self.name, self.peak, self.samples = name, 0.0, 0
        self._stop = threading.Event()

    def read(self) -> float | None:
        out = subprocess.run(  # noqa: S603
            ["docker", "stats", "--no-stream", "--format", "{{.MemUsage}}", self.name],  # noqa: S607
            capture_output=True,
            text=True,
            check=False,
        ).stdout
        m = re.match(r"([\d.]+)([KMG])iB", out.strip())
        return None if not m else round(float(m[1]) * {"K": 1 / 1024, "M": 1, "G": 1024}[m[2]], 1)

    def _loop(self) -> None:
        while not self._stop.is_set():
            v = self.read()
            if v is not None:
                self.peak, self.samples = max(self.peak, v), self.samples + 1

    def __enter__(self) -> DockerMemory:
        self._t = threading.Thread(target=self._loop, daemon=True)
        self._t.start()
        return self

    def __exit__(self, *_: object) -> None:
        self._stop.set()
        self._t.join(timeout=10)


class Client:
    def __init__(self, base: str, upstream: str) -> None:
        self.http = httpx.Client(base_url=base, timeout=900)
        self.model = upstream

    def unload(self) -> None:
        self.http.post("/api/generate", json={"model": self.model, "keep_alive": 0}).raise_for_status()
        for _ in range(60):
            if not self.http.get("/api/ps").json()["models"]:
                return
            time.sleep(0.5)
        raise RuntimeError("model did not unload")

    def chat(self, messages: list[dict], num_ctx: int, num_predict: int, schema: dict | None = None) -> dict:
        t = time.perf_counter()
        r = self.http.post(
            "/api/chat",
            json={
                "model": self.model,
                "messages": messages,
                "stream": False,
                "keep_alive": "10m",
                **({"format": schema} if schema else {}),
                "options": {"temperature": 0, "seed": 42, "num_ctx": num_ctx, "num_predict": num_predict},
            },
        )
        r.raise_for_status()
        d = r.json()
        ms = lambda k: round(d.get(k, 0) / 1e6, 1)  # noqa: E731
        return {
            "wallMs": round((time.perf_counter() - t) * 1000, 1),
            "loadMs": ms("load_duration"),
            "promptMs": ms("prompt_eval_duration"),
            "promptTokens": d.get("prompt_eval_count"),
            "generateMs": ms("eval_duration"),
            "outputTokens": d.get("eval_count"),
        }


def rate(rows: list[dict], tokens: str, ms: str) -> float | None:
    total = sum(r[ms] for r in rows)
    return round(sum(r[tokens] or 0 for r in rows) / total * 1000, 2) if total else None


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", default="qwen3-4b-instruct-q4km")
    ap.add_argument("--base-url", default="http://127.0.0.1:11435")
    ap.add_argument("--container", default="remove-ollama")
    ap.add_argument("--repeat", type=int, default=3)
    a = ap.parse_args()
    spec = load_manifest()[a.model]
    c = Client(a.base_url, spec.upstream_tag)
    dev = cases("dev")[:4]
    prompts = []
    for x in dev:
        system, user = render_messages(get_prompt("tn-extract-v1"), segments(x))
        prompts.append([{"role": "system", "content": system}, {"role": "user", "content": user}])
    schema = extraction_json_schema()
    short = [
        [{"role": "user", "content": f"{i}번 안내를 한 문장으로 요약하세요: 의자에 앉아 무릎을 폅니다."}]
        for i in range(20)
    ]
    metrics: dict = {}
    with DockerMemory(a.container) as mem:
        for ctx in (8192, 4096):
            cold, warm, ram = [], [], []
            for i in range(a.repeat):
                c.unload()
                cold.append(c.chat(prompts[0], ctx, 8, schema))
                # 프롬프트 앞부분(지시문)은 같고 상담만 다르다 = 서비스에서 연달아 들어온 요청
                warm += [c.chat(prompts[1 + (i + k) % 3], ctx, 64, schema) for k in range(2)]
                ram.append(mem.read())
            metrics[f"ctx{ctx}"] = {
                "coldLoadMs": latency_summary([r["loadMs"] for r in cold]),
                "coldPromptMs": latency_summary([r["promptMs"] for r in cold]),
                "warmLoadMs": latency_summary([r["loadMs"] for r in warm]),
                "warmPromptMs": latency_summary([r["promptMs"] for r in warm]),
                "promptTokens": cold[0]["promptTokens"],
                "promptTokensPerSecondCold": rate(cold, "promptTokens", "promptMs"),
                "generateTokensPerSecond": rate(warm, "outputTokens", "generateMs"),
                "containerMiB": max(x for x in ram if x is not None),
            }
            print(ctx, metrics[f"ctx{ctx}"], flush=True)
        for name, pair in (("switch8192and4096", (8192, 4096)), ("same8192", (8192, 8192))):
            c.unload()
            rows = []
            for i in range(2 * a.repeat):
                rows.append(c.chat(short[i], pair[i % 2], 16))
            metrics[name] = {
                "loadMsAfterFirst": latency_summary([r["loadMs"] for r in rows[1:]]),
                "wallMsAfterFirst": latency_summary([r["wallMs"] for r in rows[1:]]),
            }
            print(name, metrics[name], flush=True)
    res = EvalResult(
        engine="llm",
        name=f"cost-{a.model}",
        dataset=dataset_ref("therapy-note-ko", "v1", "dev"),
        config={"model": spec.upstream_tag, "repeat": a.repeat, "prompt": "tn-extract-v1", "device": "cpu"},
        metrics=metrics,
        sample_count=a.repeat * 6 + a.repeat * 4,
        model_version=a.model,
        model_hash=spec.expected_digest,
        memory={"containerPeakMiB": mem.peak, "samples": mem.samples},
        limitations=["개발 PC의 CPU 추론이다.", "메모리는 약 2초 간격 표본의 최댓값이다."],
    )
    print(res.write().name)


if __name__ == "__main__":
    main()
