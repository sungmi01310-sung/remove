"""별도 프로세스로 Graph를 실행하는 도우미(테스트 전용). 지정한 Node에서 프로세스를 바로 끝낸다(os._exit)."""

from __future__ import annotations

import json
import os
import pickle
import sys
import time
from pathlib import Path

from app.agents.errors import AgentError
from app.agents.graph import NODES, ExecContext, build_graph
from app.agents.llm import AgentLlm
from app.agents.persistence import CheckpointManager
from app.agents.runner import run_graph
from app.llm.model_registry import resolve_model
from app.llm.providers import GenerationConfig, MockProvider
from tests.agent_fakes import FakeGateway


class FileGateway(FakeGateway):
    """프로세스가 죽어도 남는 임상 DB 역할. 상태를 바꿀 때마다 파일에 쓴다."""

    path: Path

    def __getstate__(self) -> dict:
        return {k: v for k, v in self.__dict__.items() if k != "_lock"}

    def __setstate__(self, state: dict) -> None:
        import threading

        self.__dict__.update(state, _lock=threading.Lock())

    def save(self) -> None:
        tmp = self.path.with_suffix(".tmp")
        tmp.write_bytes(pickle.dumps(self))
        os.replace(tmp, self.path)

    def _saved(name: str):  # type: ignore[no-untyped-def,misc]  # noqa: N805
        def call(self, *a, **k):  # type: ignore[no-untyped-def]
            out = getattr(FakeGateway, name)(self, *a, **k)
            with self._lock:
                self.save()
            return out

        return call

    run_tool = _saved("run_tool")
    put_artifact = _saved("put_artifact")
    create_draft = _saved("create_draft")
    events = _saved("events")


def main() -> int:
    gw_path, mode, die_at, when, resume, hold = Path(sys.argv[1]), *sys.argv[2:7]
    gw: FileGateway = pickle.loads(gw_path.read_bytes())  # noqa: S301 - 이 테스트가 방금 쓴 파일
    gw.path = gw_path

    def wrap(name: str):  # type: ignore[no-untyped-def]
        def run(state, ctx):  # type: ignore[no-untyped-def]
            if name == die_at and when == "before":
                os._exit(9)
            out = NODES[name](state, ctx)
            if name == die_at and when == "after":
                os._exit(9)
            return out

        return run

    manager = CheckpointManager(os.environ["AI_AGENT_CHECKPOINT_URL"])
    graph = build_graph(manager.saver, {die_at: wrap(die_at)} if die_at != "-" else None)
    provider = MockProvider(resolve_model("mock-rule-extractor", "test", "mock"))
    ctx = ExecContext(gw, AgentLlm(provider, GenerationConfig(0, 1, 1, 4096, 900), _budget()), time.monotonic() + 60)
    try:
        with manager.thread_lock(gw.thread_id):
            time.sleep(float(hold))
            out = run_graph(graph, gw.req(mode, json.loads(resume) or None), ctx)
        print(json.dumps({"status": out.status, "error": out.error_code, "llm": len(provider.calls)}))
    except AgentError as exc:
        print(json.dumps({"status": "ERROR", "error": exc.code, "llm": len(provider.calls)}))
    finally:
        manager.close()
    return 0


def _budget():  # type: ignore[no-untyped-def]
    from app.agents.budget import DEFAULT_BUDGET

    return DEFAULT_BUDGET


if __name__ == "__main__":
    sys.modules["agent_checkpoint_worker"] = sys.modules["__main__"]
    raise SystemExit(main())
