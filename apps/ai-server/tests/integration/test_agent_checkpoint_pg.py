"""실제 PostgreSQL Checkpointer: 권한 분리, 프로세스 종료 후 다른 프로세스에서 재개, 동시 재개 차단, 삭제.

AGENT_CHECKPOINT_TEST_ADMIN_URL이 있을 때만 실행한다(예: postgresql://…/remove_test). CI에서는 반드시 설정한다.
"""

from __future__ import annotations

import json
import os
import pickle
import secrets
import subprocess
import sys
import uuid
from pathlib import Path

import psycopg
import pytest
from psycopg import conninfo

from app.agents.persistence import EXPECTED_VERSION, CheckpointManager
from tests.integration.agent_checkpoint_worker import FileGateway

ADMIN = os.environ.get("AGENT_CHECKPOINT_TEST_ADMIN_URL", "").split("?", 1)[0]
pytestmark = pytest.mark.skipif(not ADMIN, reason="AGENT_CHECKPOINT_TEST_ADMIN_URL is not set")
APP = Path(__file__).resolve().parents[2]
REQUEST = "최근 한 달간의 기록으로 다음 상담을 준비해 줘."


@pytest.fixture(scope="module")
def url() -> str:
    db = conninfo.conninfo_to_dict(ADMIN)["dbname"]
    runtime = conninfo.make_conninfo(ADMIN, user=f"agent_{db}"[:60], password=secrets.token_urlsafe(24))
    env = {**os.environ, "AGENT_CHECKPOINT_ADMIN_URL": ADMIN, "AI_AGENT_CHECKPOINT_URL": runtime}
    for _ in range(2):  # 다시 실행해도 안전
        r = subprocess.run([sys.executable, "scripts/setup_agent_checkpoint.py"], cwd=APP, env=env, capture_output=True)  # noqa: S603
        assert r.returncode == 0, r.stderr.decode()
    return runtime


class Proc:
    def __init__(self, tmp: Path, url: str, request: str = REQUEST):
        self.path, self.url = tmp / "gateway.pkl", url
        gw = FileGateway(request)
        gw.path = self.path
        gw.save()

    @property
    def gw(self) -> FileGateway:
        return pickle.loads(self.path.read_bytes())  # noqa: S301

    def start(self, mode: str = "RUN", die: str = "-", when: str = "-", resume: dict | None = None, hold: float = 0):  # type: ignore[no-untyped-def]
        return subprocess.Popen(  # noqa: S603
            [
                sys.executable, "-m", "tests.integration.agent_checkpoint_worker",
                str(self.path), mode, die, when, json.dumps(resume), str(hold),
            ],
            cwd=APP, env={**os.environ, "AI_AGENT_CHECKPOINT_URL": self.url, "PYTHONUTF8": "1"},
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, encoding="utf-8",
        )  # fmt: skip

    def run(self, *a, **k) -> dict:  # type: ignore[no-untyped-def]
        p = self.start(*a, **k)
        out, err = p.communicate(timeout=90)
        if p.returncode == 9:
            return {"status": "KILLED"}
        assert p.returncode == 0, err
        return json.loads(out)


def test_runtime_role_cannot_see_clinical_tables_or_change_schema(url: str) -> None:
    with psycopg.connect(ADMIN, autocommit=True) as c:
        c.execute("CREATE TABLE IF NOT EXISTS public.agent_scope_probe (id int)")
    try:
        with psycopg.connect(url, autocommit=True) as c:
            for q in (
                "SELECT * FROM public.agent_scope_probe",
                "CREATE TABLE agent_checkpoint.x (id int)",
                "INSERT INTO agent_checkpoint.checkpoint_migrations VALUES (999)",
            ):
                with pytest.raises(psycopg.errors.InsufficientPrivilege):
                    c.execute(q)
    finally:
        with psycopg.connect(ADMIN, autocommit=True) as c:
            c.execute("DROP TABLE public.agent_scope_probe")
    m = CheckpointManager(url)
    assert m.version() == EXPECTED_VERSION and m.ready()
    m.close()


def test_review_wait_survives_process_restart(tmp_path: Path, url: str) -> None:
    p = Proc(tmp_path, url)
    assert p.run()["status"] == "WAITING_FOR_REVIEW"
    before = p.gw
    out = p.run("RESUME", resume=before.decision())
    assert out == {"status": "COMPLETED", "error": None, "llm": 0}
    assert p.gw.calls == before.calls and len(p.gw.drafts) == 1


@pytest.mark.parametrize(
    ("node", "when"),
    [
        ("validate_plan", "after"),
        ("aggregate_evidence", "before"),
        ("synthesize_response", "before"),
        ("persist_draft", "after"),
    ],
)
def test_killed_process_is_continued_by_another(tmp_path: Path, url: str, node: str, when: str) -> None:
    p = Proc(tmp_path, url)
    assert p.run(die=node, when=when)["status"] == "KILLED"
    assert p.run()["status"] == "WAITING_FOR_REVIEW"
    gw = p.gw
    assert len(gw.calls) == len(set(gw.calls)) == 7 and len(gw.drafts) == 1
    assert gw.nodes().count("classify_intent") == 1


def test_killed_before_final_commit(tmp_path: Path, url: str) -> None:
    p = Proc(tmp_path, url)
    p.run()
    decision = p.gw.decision()
    assert p.run("RESUME", die="finalize", when="before", resume=decision)["status"] == "KILLED"
    assert p.run("RESUME", resume=decision)["status"] == "COMPLETED"
    assert len(p.gw.drafts) == 1


def test_only_one_of_two_processes_resumes(tmp_path: Path, url: str) -> None:
    p = Proc(tmp_path, url)
    p.run()
    decision = p.gw.decision()
    procs = [p.start("RESUME", resume=decision, hold=3) for _ in range(2)]
    out = sorted((json.loads(x.communicate(timeout=90)[0]) for x in procs), key=lambda r: r["status"])
    assert [r["status"] for r in out] == ["COMPLETED", "ERROR"] and out[1]["error"] == "AGENT_THREAD_BUSY"


def test_thread_delete_removes_all_checkpoints(tmp_path: Path, url: str) -> None:
    p = Proc(tmp_path, url)
    p.run()
    m = CheckpointManager(url)
    tid = p.gw.thread_id
    try:
        with psycopg.connect(ADMIN) as c:
            q = "SELECT (SELECT count(*) FROM agent_checkpoint.checkpoints WHERE thread_id=%s)" + "".join(  # noqa: S608
                f" + (SELECT count(*) FROM agent_checkpoint.{t} WHERE thread_id=%s)"  # noqa: S608
                for t in ("checkpoint_blobs", "checkpoint_writes")
            )
            assert c.execute(q, (tid,) * 3).fetchone()[0] > 0  # type: ignore[index]
            # 저장된 바이트에 기록 내용·요청 문장이 없는지 실제 테이블에서 확인
            raw = c.execute(
                "SELECT string_agg(encode(blob,'hex'),'') FROM agent_checkpoint.checkpoint_blobs WHERE thread_id=%s",
                (tid,),
            ).fetchone()[0]  # type: ignore[index]
            for text in ("왼쪽 무릎", "다음 상담", "어깨선"):
                assert text.encode().hex() not in raw
            assert m.delete([tid, str(uuid.uuid4())]) == 1
            assert c.execute(q, (tid,) * 3).fetchone()[0] == 0  # type: ignore[index]
    finally:
        m.close()
