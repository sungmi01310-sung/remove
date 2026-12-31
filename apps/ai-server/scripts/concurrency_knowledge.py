"""STEP 16 동시 실행 측정(실제 모델, CPU). 역할마다 별도 프로세스로 돌려 서로의 지연을 얼마나 늘리는지 본다.

  python scripts/concurrency_knowledge.py --out ../../docs/assets/step16/benchmarks/concurrency.json

모든 역할이 모델을 올린 뒤 함께 시작한다. LLM이나 STT가 있으면 그 작업이 끝날 때까지, 없으면 --seconds 동안 잰다.
운영에서는 AI 서버 한 프로세스가 여러 작업을 맡으므로 수치가 같지는 않다. 질문·문서·모델 출력은 저장하지 않는다.
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import tempfile
import time
from collections.abc import Callable
from pathlib import Path

import httpx
import numpy as np

sys.path[:0] = [str(Path(__file__).resolve().parents[1]), str(Path(__file__).resolve().parent)]

LLM_URL = "http://127.0.0.1:11435"
LLM_ID = "qwen3-4b-instruct-q4km"
QUESTION = "카메라와 대상자 사이의 거리는 몇 m로 하나요?"
LONG = {"stt", "answer", "soap"}  # 한 번만 실행하고, 끝나면 측정 구간도 끝난다


def passages(n: int) -> list[str]:
    from scripts.evaluate_knowledge_retrieval import DATA

    ps = [p for d in sorted((DATA / "corpus").glob("*.md")) for p in d.read_text(encoding="utf-8").split("\n## ")]
    return (ps * 3)[:n]


def embed_role() -> Callable[[], object]:
    from app.rag.embeddings.provider import LocalEmbeddingProvider
    from app.rag.model_registry import resolve
    from scripts.evaluate_knowledge_retrieval import MODELS

    emb = LocalEmbeddingProvider(resolve("multilingual-e5-small", "EMBEDDING"), MODELS, 2)
    ps = passages(16)
    return lambda: emb.embed(ps, "PASSAGE", 16)


def search_role() -> Callable[[], object]:
    """질문 임베딩 + 후보 20개 재정렬(DB 조회 제외)"""
    from app.rag.embeddings.provider import LocalEmbeddingProvider
    from app.rag.model_registry import resolve
    from app.rag.reranking.provider import LocalReranker
    from scripts.evaluate_knowledge_retrieval import MODELS

    emb = LocalEmbeddingProvider(resolve("multilingual-e5-small", "EMBEDDING"), MODELS, 2)
    rr = LocalReranker(resolve("mmarco-mminilmv2-l12", "RERANKER"), MODELS, 2)
    ps = passages(20)

    def once() -> None:
        emb.embed([QUESTION], "QUERY", 1)
        rr.score(QUESTION, ps)

    return once


def posture_role() -> Callable[[], object]:
    from app.analysis.posture.analyzer import analyze
    from app.analysis.posture.config import DEFAULT_CONFIG
    from tests.posture_fixtures import BASE_FRONT, static_session, to_frame_arrays
    from tests.unit.test_posture_aggregation import meta

    frames = to_frame_arrays(static_session(BASE_FRONT, 300, jitter=1.0))
    m = meta()
    return lambda: analyze(frames, m, DEFAULT_CONFIG)


def classifier_role() -> Callable[[], object]:
    from app.ml.exercise_classification.package import load_registry, verify_package
    from app.ml.exercise_classification.predictor import Predictor

    reg = Path("models/exercise_classification/registry.json")
    m = load_registry(reg)["models"][0]
    pkg = verify_package(reg.parent / m["path"], m.get("packageChecksum"))
    p = Predictor(pkg, "cpu", 2)
    size = (32, int(pkg.preprocessing["sequence"]["windowSize"]), int(pkg.model_config["inputSize"]))
    x = np.random.default_rng(0).normal(size=size).astype(np.float32)
    return lambda: p.logits(x)


def stt_role() -> Callable[[], object]:
    from stt_resource import long_audio

    from app.speech.model_loader import get_model
    from app.speech.pipeline import SttRuntime, transcribe_bytes

    rt = SttRuntime(models_dir=Path("models/stt"), model_id="whisper-tiny", cpu_threads=2)
    get_model("whisper-tiny", rt.models_dir, rt.device, rt.compute_type, 2)
    data, _ = long_audio()

    def once() -> None:
        for _ in range(3):
            transcribe_bytes(data, rt)

    return once


def soap_role() -> Callable[[], object]:
    import evaluate_therapy_note as ev

    from app.llm.model_registry import load_manifest
    from app.llm.providers import OllamaProvider

    provider = OllamaProvider(LLM_URL, load_manifest()[LLM_ID], timeout_s=600)
    cases = {c["caseId"]: c for c in json.loads(ev.DATASET.read_text(encoding="utf-8"))["cases"]}

    def once() -> None:
        r = ev.run_case(cases["D04"], provider, LLM_ID)
        if r["error"]:
            raise SystemExit(f"LLM 실패: {r['error']}")

    return once


def answer_role() -> Callable[[], object]:
    from app.llm.model_registry import load_manifest
    from app.llm.providers import GenerationConfig, OllamaProvider
    from app.rag.generation.pipeline import AnswerConfig, answer_question
    from app.rag.generation.prompts import DEFAULT_RAG_PROMPT, RAG_PROMPTS
    from app.rag.retrieval.ranking import Candidate, RankingConfig

    provider = OllamaProvider(LLM_URL, load_manifest()[LLM_ID], timeout_s=600)
    ps = passages(5)  # 시나리오끼리 비교할 수 있도록 항상 같은 Prompt. 캐시는 reset_llm이 비운다
    cs = [
        Candidate(f"c{i}", f"d{i}", f"v{i}", f"문서 {i}", (), p, 0, len(p), dense_rank=i + 1) for i, p in enumerate(ps)
    ]
    cfg = AnswerConfig(GenerationConfig(temperature=0.0, seed=42, top_p=1.0, num_ctx=4096, max_output_tokens=768))

    def once() -> None:
        s = answer_question(
            QUESTION, cs, RankingConfig("DENSE_ONLY"), None, provider, RAG_PROMPTS[DEFAULT_RAG_PROMPT], cfg
        )
        if s.status == "GENERATION_FAILED":
            raise SystemExit(f"답변 실패: {s.reason}")

    return once


ROLES = {
    "embed": embed_role,
    "search": search_role,
    "posture": posture_role,
    "classifier": classifier_role,
    "stt": stt_role,
    "soap": soap_role,
    "answer": answer_role,
}


def reset_llm(num_ctx: int) -> None:
    """모델을 내렸다가 다시 올려 이전 시나리오의 Prompt 캐시를 비운다(적재 시간은 측정에서 뺀다)."""
    for keep in (0, "10m"):
        body = {"model": "qwen3:4b-instruct", "keep_alive": keep, "options": {"num_ctx": num_ctx}}
        httpx.post(f"{LLM_URL}/api/generate", json=body, timeout=300).raise_for_status()


def child(role: str, d: Path, delay: float) -> None:
    once = ROLES[role]()
    if role not in LONG:
        for _ in range(3):
            once()
    (d / f"{role}.ready").touch()
    while not (d / "go").exists():
        time.sleep(0.01)
    time.sleep(delay)
    samples = []
    while not (d / "stop").exists():
        t0 = time.time()
        once()
        samples.append([t0, time.time()])
        if role in LONG:
            break
    (d / f"{role}.json").write_text(json.dumps(samples), encoding="utf-8")


def scenario(roles: list[str], seconds: float) -> dict:
    if {"soap", "answer"} & set(roles):
        reset_llm(8192 if "soap" in roles else 4096)  # 첫 요청이 쓰는 설정. 설정이 다르면 Ollama가 모델을 다시 올린다

    def delay(r: str) -> str:
        return "3" if r == "answer" and "soap" in roles else "0"  # SOAP이 이미 도는 중에 답변을 요청한다

    with tempfile.TemporaryDirectory() as tmp:
        d = Path(tmp)
        procs = {
            r: subprocess.Popen([sys.executable, __file__, "--role", r, "--dir", tmp, "--delay", delay(r)])  # noqa: S603 - 자기 자신만 실행
            for r in roles
        }

        def alive() -> None:
            if any(p.poll() not in (None, 0) for p in procs.values()):
                for p in procs.values():
                    p.kill()
                raise SystemExit(f"{roles} 실패")

        while not all((d / f"{r}.ready").exists() for r in roles):
            alive()
            time.sleep(0.1)
        (d / "go").touch()
        end = time.time() + seconds
        long = [r for r in roles if r in LONG]
        while (any(not (d / f"{r}.json").exists() for r in long)) if long else time.time() < end:
            alive()
            time.sleep(0.05)
        (d / "stop").touch()
        for p in procs.values():
            p.wait()
        alive()
        data = {r: json.loads((d / f"{r}.json").read_text(encoding="utf-8")) for r in roles}
    out = {}
    for r, xs in data.items():
        if r in LONG:
            out[r] = {"seconds": round(xs[0][1] - xs[0][0], 1)}
        else:
            # 긴 작업이 도는 구간 안에서 끝난 호출만 센다
            lo = max((data[x][0][0] for x in long), default=xs[0][0])
            hi = min((data[x][0][1] for x in long), default=xs[-1][1])
            ms = np.asarray([(b - a) * 1000 for a, b in xs if a >= lo and b <= hi])
            out[r] = {
                "calls": int(ms.size),
                "p50Ms": round(float(np.median(ms)), 1),
                "p95Ms": round(float(np.percentile(ms, 95)), 1),
            }
    return out


SCENARIOS = {
    "embed": ["embed"],
    "search": ["search"],
    "posture": ["posture"],
    "classifier": ["classifier"],
    "stt": ["stt"],
    "answer": ["answer"],
    "soap": ["soap"],
    "stt+embed": ["stt", "embed"],
    "posture+search": ["posture", "search"],
    "classifier+search": ["classifier", "search"],
    "answer+search": ["answer", "search"],
    "soap+answer": ["soap", "answer"],
}


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--role")
    p.add_argument("--dir", type=Path)
    p.add_argument("--delay", type=float, default=0)
    p.add_argument("--out", type=Path)
    p.add_argument("--seconds", type=float, default=12.0)
    p.add_argument("--only", default=",".join(SCENARIOS))
    a = p.parse_args()
    if a.role:
        child(a.role, a.dir, a.delay)
        return
    res = json.loads(a.out.read_text(encoding="utf-8")) if a.out.exists() else {"scenarios": {}}
    res["note"] = (
        "시나리오마다 1회. 역할별 별도 프로세스, 모델당 2스레드, 합성 문서·합성 좌표·생성 음성. soap+answer는 SOAP 시작 3초 뒤 답변 요청."
    )
    for s in a.only.split(","):
        res["scenarios"][s] = scenario(SCENARIOS[s], a.seconds)
        a.out.parent.mkdir(parents=True, exist_ok=True)
        a.out.write_text(json.dumps(res, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
        print(s, json.dumps(res["scenarios"][s]), flush=True)


if __name__ == "__main__":
    main()
