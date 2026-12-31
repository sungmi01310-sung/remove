"""AI 서버를 새로 띄운 직후의 운동 분류 모델 조회 시간을 잰다(백엔드 제한 AI_SERVER_TIMEOUT_MS=3000과 비교).

  python scripts/cold_start_probe.py --runs 3 --out ../../docs/assets/step16/benchmarks/cold-start.json
"""

from __future__ import annotations

import argparse
import json
import os
import secrets
import subprocess
import sys
import time
from pathlib import Path

import httpx

PORT = 18109


def probe(load: int) -> dict:
    token = secrets.token_hex(24)
    env = os.environ | {"APP_ENV": "test", "AI_INTERNAL_SERVICE_TOKEN": token, "AI_RAG_ENABLED": "true"}
    burn = "import time\nt=time.time()\nwhile time.time()-t<60: pass"
    busy = [subprocess.Popen([sys.executable, "-c", burn]) for _ in range(load)]  # noqa: S603
    cmd = [sys.executable, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", str(PORT)]
    t = time.perf_counter()
    p = subprocess.Popen(cmd, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)  # noqa: S603
    base = f"http://127.0.0.1:{PORT}"
    try:
        while True:
            try:
                if httpx.get(f"{base}/health/live", timeout=1).status_code == 200:
                    break
            except httpx.HTTPError:
                time.sleep(0.05)
        boot = time.perf_counter() - t
        ms = []
        for _ in range(3):
            t = time.perf_counter()
            r = httpx.get(
                f"{base}/internal/v1/models/exercise-classification",
                headers={"Authorization": f"Bearer {token}"},
                timeout=60,
            )
            r.raise_for_status()
            ms.append(round((time.perf_counter() - t) * 1000))
        return {"busyProcesses": load, "bootSeconds": round(boot, 1), "firstMs": ms[0], "nextMs": ms[1:]}
    finally:
        for x in (p, *busy):
            x.kill()
            x.wait()


def main() -> None:
    a = argparse.ArgumentParser()
    a.add_argument("--runs", type=int, default=3)
    a.add_argument("--loads", default="0,8")
    a.add_argument("--out", type=Path)
    x = a.parse_args()
    rows = [probe(int(n)) for n in x.loads.split(",") for _ in range(x.runs)]
    for r in rows:
        print(r)
    if x.out:
        body = {"timeoutMs": 3000, "note": "busyProcesses: 함께 돌린 CPU 부하 프로세스 수", "runs": rows}
        x.out.write_text(json.dumps(body, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()
