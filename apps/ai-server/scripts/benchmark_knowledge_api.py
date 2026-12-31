"""STEP 16 전체 경로 측정: 실행 중인 NestJS API를 실제 사용자처럼 호출한다(문서 등록 → 처리 → 공개 → 검색 → 답변).

  BENCH_PASSWORD=… python scripts/benchmark_knowledge_api.py --api http://localhost:14100/api/v1 --origin http://localhost:13100 --out …

테스트 DB(데모 계정)에서만 쓴다. 문서는 합성 말뭉치, 질문은 dev split이다. 질문·답변 본문은 결과에 저장하지 않는다.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import time
from collections import Counter
from datetime import datetime
from pathlib import Path

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.rag.evaluation.metrics import percentile  # noqa: E402
from scripts.evaluate_knowledge_retrieval import DATA, questions  # noqa: E402

MIME = {"PDF": "application/pdf", "MARKDOWN": "text/markdown", "TXT": "text/plain"}
EXT = {"PDF": "pdf", "MARKDOWN": "md", "TXT": "txt"}


class Client:
    def __init__(self, api: str, origin: str, email: str) -> None:
        self.http = httpx.Client(headers={"origin": origin}, timeout=60)
        self.api = api
        self.http.get(f"{api}/auth/csrf")
        self.call("POST", "/auth/login", {"email": email, "password": os.environ["BENCH_PASSWORD"]})

    def raw(self, method: str, path: str, body: dict | None = None) -> httpx.Response:
        h = {"x-csrf-token": httpx.URL(f"http://x/?{self.http.cookies.get('remove_csrf') or ''}").query.decode()}
        return self.http.request(method, self.api + path, json=body if method != "GET" else None, headers=h)

    def call(self, method: str, path: str, body: dict | None = None) -> dict:
        r = self.raw(method, path, body)
        if r.status_code >= 400:
            raise SystemExit(f"{method} {path} {r.status_code} {r.text[:300]}")
        return r.json()["data"]


def stats(xs: list[float]) -> dict:
    return {"n": len(xs), "p50": round(percentile(xs, 50), 1), "p95": round(percentile(xs, 95), 1)} if xs else {"n": 0}


def seconds(a: str | None, b: str | None) -> float | None:
    if not a or not b:
        return None
    return (datetime.fromisoformat(b) - datetime.fromisoformat(a)).total_seconds()


def register(c: Client, d: dict, data: bytes) -> dict:
    mime = MIME[d["format"]]
    name = f"{d['versionId'].replace('@', '-')}.{EXT[d['format']]}"
    f = {"purpose": "RAG_DOCUMENT", "fileName": name, "mimeType": mime, "sizeBytes": len(data)}
    up = c.call("POST", "/files/upload-intent", f | {"sha256": hashlib.sha256(data).hexdigest()})
    headers = up.get("requiredHeaders") or up.get("headers") or {"content-type": mime}
    r = httpx.put(up["uploadUrl"], content=data, headers=headers, timeout=60)
    r.raise_for_status()
    fid = up.get("fileId") or up["file"]["id"]
    c.call("POST", f"/files/{fid}/complete")
    body = {"fileId": fid, "title": d["title"], "category": d["category"], "usageRightsConfirmed": True}
    return c.call("POST", "/knowledge/documents", body | {"versionLabel": d["version"]})["versions"][0]


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--api", required=True)
    p.add_argument("--origin", required=True)
    p.add_argument("--out", type=Path, required=True)
    p.add_argument("--answers", type=int, default=4)
    p.add_argument("--burst", type=int, default=3)
    a = p.parse_args()
    admin = Client(a.api, a.origin, "admin.demo@example.test")
    c = Client(a.api, a.origin, "therapist.demo@example.test")
    member = c.call("GET", "/auth/me")["activeMembership"]["id"]
    admin.call("PUT", f"/admin/knowledge/permissions/{member}", {"canManage": True, "canPublish": True})

    files = json.loads((DATA / "corpus_checksums.json").read_text(encoding="utf-8"))
    docs = json.loads((DATA / "corpus_manifest.json").read_text(encoding="utf-8"))["documents"]
    docs = [d for d in docs if d["scope"] == "ORG_A" and d["status"] == "PUBLISHED"]
    ingest, chunks = [], 0
    for d in docs:
        v = register(c, d, (DATA / "corpus" / files[d["versionId"]]["file"]).read_bytes())
        t = time.perf_counter()
        c.call("POST", f"/knowledge/versions/{v['id']}/ingest")
        while True:
            s = c.call("GET", f"/knowledge/versions/{v['id']}/status")
            if s["status"] in ("READY_FOR_REVIEW", "FAILED"):
                break
            time.sleep(0.05)
        if s["status"] == "FAILED":
            raise SystemExit(f"처리 실패 {d['versionId']} {s.get('errorCode')}")
        ingest.append((time.perf_counter() - t) * 1000)
        chunks += s.get("chunkCount") or 0
        c.call("POST", f"/knowledge/versions/{v['id']}/publish", {"contentReviewed": True})

    qs = [q for q in questions("dev") if q["questionType"] not in ("CROSS_TENANT",)]
    res: dict = {
        "note": "합성 문서·dev 질문. 개발 PC 1대, 사용자 1명. 테스트 DB",
        "documents": len(docs),
        "chunks": chunks,
        "ingestRequestToReviewMs": stats(ingest),
        "search": {},
    }
    errors: Counter[str] = Counter()
    for strategy in ("DENSE_ONLY", "LEXICAL_ONLY", "HYBRID_RRF", "HYBRID_RRF_RERANK"):
        ms, stages = [], []
        for q in qs:
            t = time.perf_counter()
            r = c.raw("POST", "/knowledge/search", {"query": q["question"], "limit": 5, "strategy": strategy})
            if r.status_code != 200:
                errors[f"search:{r.status_code}"] += 1
                continue
            ms.append((time.perf_counter() - t) * 1000)
            stages.append(((r.json()["data"].get("debug") or {}).get("timings")) or {})
        keys = sorted({k for s in stages for k in s})
        res["search"][strategy] = {
            "apiMs": stats(ms),
            "stageP50Ms": {k: round(percentile([s[k] for s in stages if s.get(k) is not None], 50), 1) for k in keys},
        }
        print(strategy, res["search"][strategy], flush=True)

    answerable = [q for q in qs if q["answerable"]]

    def ask(q: dict) -> tuple[str, float]:
        t = time.perf_counter()
        return c.call("POST", "/knowledge/questions", {"question": q["question"]})["questionId"], t

    def wait(qid: str, t: float) -> dict:
        while True:
            s = c.call("GET", f"/knowledge/questions/{qid}/status")
            if s["jobStatus"] in ("SUCCEEDED", "FAILED", "CANCELLED"):
                break
            time.sleep(0.2)
        ms = (time.perf_counter() - t) * 1000
        v = c.call("GET", f"/knowledge/questions/{qid}/result")
        tm = (v.get("debug") or {}).get("timings") or {}
        return {
            "answerStatus": v["answerStatus"],
            "isMock": v["isMock"],
            "apiMs": round(ms),
            "serverSeconds": seconds(v["createdAt"], v["completedAt"]),
            "stages": tm,
            "queueAndOverheadMs": round(ms - tm["totalMs"]) if tm.get("totalMs") else None,
        }

    n = a.answers
    res["answersSequential"] = [wait(*ask(q)) for q in answerable[:n]]
    print(json.dumps(res["answersSequential"], ensure_ascii=False), flush=True)
    burst = [ask(q) for q in answerable[n : n + a.burst]]
    res["answersBurst"] = [wait(*x) for x in burst]
    res["errors"] = dict(errors)
    a.out.parent.mkdir(parents=True, exist_ok=True)
    a.out.write_text(json.dumps(res, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
    print(json.dumps(res["answersBurst"], ensure_ascii=False))


if __name__ == "__main__":
    main()
