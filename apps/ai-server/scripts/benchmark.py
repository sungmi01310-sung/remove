"""PIPELINE_CHECK 실행 시간 측정 (합성 좌표만 사용).

  # 1) 인프로세스(ASGI, 네트워크 없음): FastAPI 라우팅 + 검증 + NumPy 연산
  python scripts/benchmark.py --inprocess --requests 200

  # 2) 실제 HTTP(uvicorn 실행 중): AI_INTERNAL_SERVICE_TOKEN 환경변수 필요
  python scripts/benchmark.py --url http://127.0.0.1:8000 --requests 200

동시성 1·5·10으로 측정하고 cold(첫 요청)와 warm을 구분한다. 결과는 표준 출력(Markdown 표)으로만 낸다.
이 수치는 실제 AI 모델 추론·실시간 Pose 추정 성능이 아니다.
"""

from __future__ import annotations

import argparse
import asyncio
import os
import platform
import statistics
import sys
import time
import uuid
from pathlib import Path

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

POINTS = [[1.0, 0.0], [0.0, 0.0], [0.0, 1.0]]
ORG = "01940000-0000-7000-8000-00000000a001"


def body() -> dict:
    return {
        "schemaVersion": "1.0",
        "jobId": str(uuid.uuid4()),
        "attemptId": str(uuid.uuid4()),
        "attemptNumber": 1,
        "organizationId": ORG,
        "analysisType": "PIPELINE_CHECK",
        "input": {"points": POINTS},
    }


def pct(values: list[float], p: float) -> float:
    s = sorted(values)
    k = max(0, min(len(s) - 1, round(p / 100 * len(s) + 0.5) - 1))
    return s[k]


async def run(client: httpx.AsyncClient, total: int, concurrency: int) -> dict:
    latencies: list[float] = []
    engine_ms: list[float] = []
    failures = 0
    sem = asyncio.Semaphore(concurrency)

    async def one() -> None:
        nonlocal failures
        async with sem:
            t0 = time.perf_counter()
            r = await client.post("/internal/v1/analysis/execute", json=body())
            dt = (time.perf_counter() - t0) * 1000
            if r.status_code == 200:
                data = r.json()
                angle = next(m["value"] for m in data["metrics"] if m["code"] == "ANGLE_BETWEEN_VECTORS")
                if abs(angle - 90.0) > 1e-6:
                    failures += 1
                    return
                latencies.append(dt)
                engine_ms.append(data["execution"]["durationMs"])
            else:
                failures += 1

    started = time.perf_counter()
    await asyncio.gather(*(one() for _ in range(total)))
    wall = time.perf_counter() - started
    return {
        "concurrency": concurrency,
        "requests": total,
        "success": len(latencies),
        "failure": failures,
        "avg": statistics.fmean(latencies) if latencies else 0,
        "median": statistics.median(latencies) if latencies else 0,
        "p95": pct(latencies, 95) if latencies else 0,
        "max": max(latencies) if latencies else 0,
        "engine_avg": statistics.fmean(engine_ms) if engine_ms else 0,
        "throughput": len(latencies) / wall if wall else 0,
    }


async def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--inprocess", action="store_true")
    ap.add_argument("--url")
    ap.add_argument("--requests", type=int, default=200)
    args = ap.parse_args()

    token = os.environ.get("AI_INTERNAL_SERVICE_TOKEN", "")
    if args.inprocess:
        token = token or "benchmark-only-internal-token-0123456789abcdef"  # noqa: S105 - 로컬 측정 전용
        os.environ["AI_INTERNAL_SERVICE_TOKEN"] = token
        os.environ.setdefault("APP_ENV", "test")
        os.environ.setdefault("LOG_LEVEL", "WARNING")
        os.environ.setdefault("AI_MAX_CONCURRENT_EXECUTIONS", "16")
        from app.core.config import get_settings
        from app.main import create_app

        get_settings.cache_clear()
        app = create_app()
        transport = httpx.ASGITransport(app=app)
        base = "http://ai-inprocess"
        mode = "in-process ASGI (네트워크 없음)"
    else:
        if not args.url or not token:
            raise SystemExit("--url과 AI_INTERNAL_SERVICE_TOKEN 환경변수가 필요합니다")
        transport = None
        base = args.url
        mode = f"HTTP {args.url}"

    headers = {"Authorization": f"Bearer {token}"}
    async with httpx.AsyncClient(transport=transport, base_url=base, headers=headers, timeout=30) as client:
        t0 = time.perf_counter()
        cold = await client.post("/internal/v1/analysis/execute", json=body())
        cold_ms = (time.perf_counter() - t0) * 1000
        assert cold.status_code == 200, cold.text
        results = [await run(client, args.requests, c) for c in (1, 5, 10)]

    print(f"- 모드: {mode}")
    print(
        f"- Python {platform.python_version()} · {platform.system()} {platform.release()} · {platform.machine()} · CPU {os.cpu_count()}"
    )
    print(f"- Cold 첫 요청: {cold_ms:.2f} ms")
    print()
    print(
        "| 동시성 | 요청 | 성공 | 실패 | 평균(ms) | 중앙값(ms) | p95(ms) | 최대(ms) | 엔진 연산 평균(ms) | 처리량(req/s) |"
    )
    print("|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|")
    for r in results:
        print(
            f"| {r['concurrency']} | {r['requests']} | {r['success']} | {r['failure']} | {r['avg']:.2f} | {r['median']:.2f} |"
            f" {r['p95']:.2f} | {r['max']:.2f} | {r['engine_avg']:.3f} | {r['throughput']:.1f} |"
        )


if __name__ == "__main__":
    asyncio.run(main())
