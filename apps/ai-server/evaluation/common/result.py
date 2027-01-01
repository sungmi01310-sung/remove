"""평가 결과 공통 형식. 모든 엔진이 같은 필드로 JSON을 쓰고, 지표는 CSV로도 남긴다.

- 실행하지 않은 항목은 status=NOT_RUN과 reason을 쓰고 metrics에 넣지 않는다(0이나 추정값으로 채우지 않는다).
- 파일 이름의 runId는 시각과 설정 해시다. 이미 있는 결과 파일은 덮어쓰지 않는다.
"""

from __future__ import annotations

import csv
import datetime as dt
import hashlib
import json
from dataclasses import dataclass, field
from pathlib import Path

from evaluation.common.env import AI_ROOT, git_state, hardware, software

RESULTS = AI_ROOT / "evaluation" / "results"
SCHEMA_VERSION = "1"
STATUSES = ("COMPLETED", "FAILED", "NOT_RUN", "BLOCKED")
REQUIRED = (
    "schemaVersion",
    "runId",
    "engine",
    "name",
    "status",
    "dataset",
    "modelVersion",
    "modelHash",
    "algorithmVersion",
    "config",
    "configHash",
    "seed",
    "gitCommit",
    "gitDirty",
    "hardware",
    "softwareEnvironment",
    "sampleCount",
    "metrics",
    "latency",
    "memory",
    "limitations",
    "startedAt",
)


def canonical_hash(obj: object) -> str:
    s = json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False)
    return hashlib.sha256(s.encode()).hexdigest()


def file_hash(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()


def tree_hash(root: Path) -> str:
    """폴더 안 모든 파일의 상대 경로+내용 해시(모델 폴더 식별용)."""
    return canonical_hash(
        {p.relative_to(root).as_posix(): file_hash(p) for p in sorted(root.rglob("*")) if p.is_file()}
    )


@dataclass
class EvalResult:
    engine: str  # pose, posture, motion, classification, gait, speech, soap, rag, agent, performance
    name: str
    dataset: dict | None  # {datasetId, version, hash, split, dataType}
    config: dict
    metrics: dict
    sample_count: int | None
    model_version: str | None = None
    model_hash: str | None = None
    algorithm_version: str | None = None
    seed: int | None = None
    latency: dict | None = None
    memory: dict | None = None
    limitations: list[str] = field(default_factory=list)
    status: str = "COMPLETED"
    reason: str | None = None
    extra: dict = field(default_factory=dict)
    started_at: str = field(default_factory=lambda: dt.datetime.now(dt.UTC).isoformat(timespec="seconds"))

    def to_json(self) -> dict:
        if self.status not in STATUSES:
            raise ValueError(self.status)
        if self.status != "COMPLETED" and self.metrics:
            raise ValueError("metrics must be empty unless the run completed")
        if self.status != "COMPLETED" and not self.reason:
            raise ValueError("reason required")
        h = canonical_hash(self.config)
        stamp = self.started_at.replace("-", "").replace(":", "")[:15]
        return {
            "schemaVersion": SCHEMA_VERSION,
            "runId": f"{stamp}-{self.engine}-{self.name}-{h[:8]}",
            "engine": self.engine,
            "name": self.name,
            "status": self.status,
            "reason": self.reason,
            "dataset": self.dataset,
            "modelVersion": self.model_version,
            "modelHash": self.model_hash,
            "algorithmVersion": self.algorithm_version,
            "config": self.config,
            "configHash": h,
            "seed": self.seed,
            **git_state(),
            "hardware": hardware(),
            "softwareEnvironment": software(),
            "sampleCount": self.sample_count,
            "metrics": self.metrics,
            "latency": self.latency,
            "memory": self.memory,
            "limitations": self.limitations,
            "startedAt": self.started_at,
            **self.extra,
        }

    def write(self, root: Path = RESULTS) -> Path:
        d = self.to_json()
        p = root / self.engine / f"{d['runId']}.json"
        if p.exists():
            raise FileExistsError(p)
        p.parent.mkdir(parents=True, exist_ok=True)
        text = json.dumps(d, ensure_ascii=False, indent=1, allow_nan=False) + "\n"
        p.write_text(text, encoding="utf-8", newline="\n")
        with p.with_suffix(".csv").open("w", newline="", encoding="utf-8") as f:
            w = csv.writer(f, lineterminator="\n")
            w.writerow(["metric", "value"])
            w.writerows(
                sorted(flatten({"metrics": d["metrics"], "latency": d["latency"], "memory": d["memory"]}).items())
            )
        return p


def flatten(obj: object, prefix: str = "") -> dict[str, float]:
    """중첩 dict의 숫자만 'a.b.c' 이름으로 편다(목록은 제외)."""
    out: dict[str, float] = {}
    if isinstance(obj, dict):
        for k, v in obj.items():
            out.update(flatten(v, f"{prefix}.{k}" if prefix else str(k)))
    elif isinstance(obj, (int, float)) and not isinstance(obj, bool):
        out[prefix] = obj
    return out


def load_results(root: Path = RESULTS) -> list[dict]:
    rows = [json.loads(p.read_text(encoding="utf-8")) for p in sorted(root.rglob("*.json"))]
    return sorted((r for r in rows if "runId" in r), key=lambda r: (r["startedAt"], r["runId"]))


def comparable(a: dict, b: dict) -> list[str]:
    """두 결과를 나란히 비교해도 되는지. 어긋난 조건 이름을 돌려준다(빈 목록 = 같은 조건)."""
    bad = [k for k in ("engine", "sampleCount") if a.get(k) != b.get(k)]
    if (a.get("dataset") or {}).get("hash") != (b.get("dataset") or {}).get("hash"):
        bad.append("dataset.hash")
    if (a.get("dataset") or {}).get("split") != (b.get("dataset") or {}).get("split"):
        bad.append("dataset.split")
    if a.get("hardware") != b.get("hardware"):
        bad.append("hardware")
    return bad


def compare(base: dict, cand: dict, keys: list[str] | None = None) -> dict:
    fb, fc = (flatten({"metrics": r["metrics"], "latency": r["latency"], "memory": r["memory"]}) for r in (base, cand))
    rows = {}
    for k in keys or sorted(fb.keys() & fc.keys()):
        if k not in fb or k not in fc:
            continue
        d = fc[k] - fb[k]
        rows[k] = {
            "baseline": fb[k],
            "candidate": fc[k],
            "absolute": round(d, 6),
            "relative": None if fb[k] == 0 else round(d / abs(fb[k]), 6),
        }
    return {"baseline": base["runId"], "candidate": cand["runId"], "mismatch": comparable(base, cand), "rows": rows}
