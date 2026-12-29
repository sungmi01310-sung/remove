"""실행 중인 AI 서버 스모크 테스트 (합성 좌표).

  AI_INTERNAL_SERVICE_TOKEN=... python scripts/smoke_test.py http://127.0.0.1:8000

확인: 공개 health, 내부 API Token 필수(401), capabilities, PIPELINE_CHECK 90° 계산.
Token 값은 출력하지 않는다.
"""

from __future__ import annotations

import os
import sys
import uuid

import httpx


def main() -> int:
    base = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8000"
    token = os.environ.get("AI_INTERNAL_SERVICE_TOKEN")
    if not token:
        print("AI_INTERNAL_SERVICE_TOKEN 환경변수가 필요합니다")
        return 2
    auth = {"Authorization": f"Bearer {token}"}
    with httpx.Client(base_url=base, timeout=10) as c:
        assert c.get("/health/live").status_code == 200
        assert c.get("/internal/v1/capabilities").status_code == 401, "내부 API가 Token 없이 열려 있음"
        ready = c.get("/internal/v1/health/ready", headers=auth).json()
        print("ready:", ready)
        caps = c.get("/internal/v1/capabilities", headers=auth).json()
        print("capabilities:", {x["type"]: x["available"] for x in caps["capabilities"]})
        body = {
            "schemaVersion": "1.0",
            "jobId": str(uuid.uuid4()),
            "attemptId": str(uuid.uuid4()),
            "attemptNumber": 1,
            "organizationId": str(uuid.uuid4()),
            "analysisType": "PIPELINE_CHECK",
            "input": {"points": [[1, 0], [0, 0], [0, 1]]},
        }
        r = c.post("/internal/v1/analysis/execute", json=body, headers=auth)
        r.raise_for_status()
        data = r.json()
        angle = next(m["value"] for m in data["metrics"] if m["code"] == "ANGLE_BETWEEN_VECTORS")
        print("engine:", data["engine"], "angle:", angle, "durationMs:", data["execution"]["durationMs"])
        assert abs(angle - 90.0) < 1e-9
    print("SMOKE OK")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
