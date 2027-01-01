"""평가 결과 파일(evaluation/results)을 로컬 MLflow에 기록한다.

    .venv-mlflow/Scripts/python evaluation/mlops/mlflow_sink.py [--store mlruns-dir]

- 원본은 언제나 결과 JSON이다. MLflow는 비교 화면용 사본이며, 다시 실행해도 같은 runId는 한 번만 기록한다.
- 숫자 지표·설정·결과 파일만 올린다. 전사문·프롬프트·입력 데이터·모델 파일은 올리지 않는다(ALLOWED_FILES).
- 저장소는 이 PC의 SQLite다. 원격 주소는 받지 않는다. MLflow의 사용 통계 전송은 끈다.
- Registry를 대신하지 않는다: 배포 기준은 models/exercise_classification/registry.json 하나다.
MLflow는 별도 가상환경(.venv-mlflow)에만 설치한다(서비스·학습 환경의 의존성을 바꾸지 않기 위함).
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from datetime import datetime
from pathlib import Path

os.environ.setdefault("MLFLOW_DISABLE_TELEMETRY", "true")
os.environ.setdefault("DO_NOT_TRACK", "true")
os.environ.setdefault("MLFLOW_DISABLE_AGENT_HINT", "1")

AI_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(AI_ROOT))

from evaluation.common.result import RESULTS, flatten, load_results  # noqa: E402

EXPERIMENTS = {
    "pose": "remove-pose-evaluation",
    "posture": "remove-posture-evaluation",
    "motion": "remove-motion-analysis",
    "classification": "remove-exercise-classification",
    "gait": "remove-gait-evaluation",
    "speech": "remove-whisper-evaluation",
    "soap": "remove-soap-extraction",
    "llm": "remove-llm-inference",
    "rag": "remove-rag-evaluation",
    "agent": "remove-agent-evaluation",
    "performance": "remove-performance-benchmark",
    "websocket": "remove-performance-benchmark",
    "rest": "remove-performance-benchmark",
    "database": "remove-performance-benchmark",
    "pdf": "remove-performance-benchmark",
}
ALLOWED_FILES = (".json", ".csv")


def params_of(row: dict) -> dict[str, str]:
    ds = row.get("dataset") or {}
    hw = row.get("hardware") or {}
    out = {f"config.{k}": v for k, v in row["config"].items()}
    out |= {f"dataset.{k}": v for k, v in ds.items()}
    out |= {k: row.get(k) for k in ("modelVersion", "modelHash", "algorithmVersion", "seed", "sampleCount")}
    out |= {"cpu": hw.get("cpu"), "ramGiB": hw.get("ramGiB")}
    return {
        k[:250]: (v if isinstance(v, str) else json.dumps(v, ensure_ascii=False))[:500]
        for k, v in out.items()
        if v is not None
    }


def metric_name(s: str) -> str:
    return "".join(c if c.isascii() and (c.isalnum() or c in "_-./ ") else "_" for c in s)[:250]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--store", type=Path, default=AI_ROOT / ".mlflow")
    a = ap.parse_args()
    from mlflow import MlflowClient
    from mlflow.entities import Metric, Param, RunTag

    a.store.mkdir(parents=True, exist_ok=True)
    client = MlflowClient(tracking_uri=f"sqlite:///{(a.store / 'mlflow.db').as_posix()}")
    artifacts = (a.store / "artifacts").resolve().as_uri()
    ids: dict[str, str] = {}
    added = skipped = 0
    for row in load_results():
        name = EXPERIMENTS[row["engine"]]
        if name not in ids:
            e = client.get_experiment_by_name(name)
            ids[name] = e.experiment_id if e else client.create_experiment(name, f"{artifacts}/{name}")
        rid = row["runId"]
        if client.search_runs([ids[name]], f"tags.`remove.runId` = '{rid}'", max_results=1):
            skipped += 1
            continue
        start = int(datetime.fromisoformat(row["startedAt"].replace("Z", "+00:00")).timestamp() * 1000)
        tags = {
            "remove.runId": rid,
            "remove.status": row["status"],
            "remove.dataType": str((row.get("dataset") or {}).get("dataType")),
            "mlflow.source.git.commit": str(row.get("gitCommit")),
            "remove.gitDirty": str(row.get("gitDirty")),
        }
        run = client.create_run(ids[name], start_time=start, run_name=row["name"], tags=tags)
        metrics = flatten({"metrics": row["metrics"], "latency": row["latency"], "memory": row["memory"]})
        uniq = {metric_name(k): float(v) for k, v in metrics.items()}
        items = [Metric(k, v, start, 0) for k, v in uniq.items()]
        params = [Param(k, v) for k, v in params_of(row).items()]
        for i in range(0, max(len(items), 1), 900):
            client.log_batch(run.info.run_id, metrics=items[i : i + 900], params=params[:100] if i == 0 else [])
        if row["limitations"]:
            client.log_batch(run.info.run_id, tags=[RunTag("limitations", " / ".join(row["limitations"])[:4900])])
        for f in sorted((RESULTS / row["engine"]).glob(f"{rid}.*")):
            if f.suffix in ALLOWED_FILES:
                client.log_artifact(run.info.run_id, str(f))
        client.set_terminated(run.info.run_id, "FINISHED" if row["status"] == "COMPLETED" else "FAILED")
        added += 1
    print(json.dumps({"added": added, "alreadyLogged": skipped, "experiments": sorted(ids)}, ensure_ascii=False))


if __name__ == "__main__":
    main()
