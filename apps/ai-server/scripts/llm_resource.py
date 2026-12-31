"""STEP 15 동시 처리 측정 — 로컬 LLM 추론이 보행 분석(CPU) 지연에 주는 영향과 그 반대(문서 123).

  python scripts/llm_resource.py --out ../../docs/assets/step15/evaluation/concurrency.json

시나리오: A 보행 분석 단독 / B LLM 단독 / C 동시(LLM 실행 구간 안의 보행 호출만 집계).
LLM 입력은 dev split 합성 상담 1건(D04)이다. 같은 Prompt의 KV 캐시가 결과를 바꾸지 않도록 매번 다른 사례(D01)로 캐시를 바꾼 뒤 측정한다.
보행은 별도 프로세스, LLM은 Ollama 컨테이너에서 돈다. 상담 문장·모델 출력은 저장하지 않는다.
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Any

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))

import evaluate_therapy_note as ev  # noqa: E402
from stt_resource import geo_role  # noqa: E402

from app.llm.model_registry import load_manifest  # noqa: E402
from app.llm.providers import OllamaProvider  # noqa: E402


def stats(values: list[float]) -> dict[str, Any]:
    a = np.asarray(values)
    return {
        "calls": len(values),
        "p50Ms": round(float(np.median(a)), 1),
        "p95Ms": round(float(np.percentile(a, 95)), 1),
    }


def spawn_geo(out: Path, seconds: float) -> subprocess.Popen[bytes]:
    return subprocess.Popen([sys.executable, __file__, "--geo-out", str(out), "--seconds", str(seconds)])  # noqa: S603


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", default="qwen3-4b-instruct-q4km")
    ap.add_argument("--base-url", default="http://127.0.0.1:11435")
    ap.add_argument("--out", default="")
    ap.add_argument("--geo-out", default="")
    ap.add_argument("--seconds", type=float, default=20.0)
    a = ap.parse_args()
    if a.geo_out:
        geo_role(Path(a.geo_out), a.seconds)
        return 0

    provider = OllamaProvider(a.base_url, load_manifest()[a.model], timeout_s=600)
    provider.verify()
    cases = {c["caseId"]: c for c in json.loads(ev.DATASET.read_text(encoding="utf-8"))["cases"]}

    def llm() -> dict[str, Any]:
        started = time.time()
        r = ev.run_case(cases["D04"], provider, a.model)
        if r["error"]:
            raise SystemExit(f"LLM 실패: {r['error']}")
        return {"window": [started, time.time()], "seconds": r["seconds"], "completionTokens": r["completionTokens"]}

    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp) / "geo.json"
        if spawn_geo(out, a.seconds).wait() != 0:
            raise SystemExit("보행 측정 실패")
        alone = [v for _, v in json.loads(out.read_text(encoding="utf-8"))["samples"]]
        ev.run_case(cases["D01"], provider, a.model)  # 모델 적재 + 캐시 교체(집계 제외)
        llm_alone = llm()
        ev.run_case(cases["D01"], provider, a.model)
        proc = spawn_geo(out, llm_alone["seconds"] * 2 + 15)
        time.sleep(5)  # 보행 프로세스 준비(import·워밍업)
        llm_both = llm()
        if proc.wait() != 0:
            raise SystemExit("보행 측정 실패")
        w0, w1 = llm_both["window"]
        geo = json.loads(out.read_text(encoding="utf-8"))
        covered = geo["window"][0] <= w0 and geo["window"][1] >= w1
        inside = [v for t, v in geo["samples"] if w0 <= t <= w1]
    for x in (llm_alone, llm_both):
        x.pop("window")
    report = {
        "measuredAt": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "modelId": a.model,
        "numCtx": ev.CFG.num_ctx,
        "note": "각 시나리오 1회 실행. 합성 좌표 300프레임·합성 상담 D04. 실제 환자 데이터 아님",
        "gaitAlone": stats(alone),
        "llmAlone": llm_alone,
        "concurrent": {"gaitDuringLlm": stats(inside), "llm": llm_both, "gaitCoveredWholeLlmRun": covered},
    }
    print(json.dumps(report, ensure_ascii=False, indent=1))
    if a.out:
        Path(a.out).parent.mkdir(parents=True, exist_ok=True)
        Path(a.out).write_text(json.dumps(report, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
