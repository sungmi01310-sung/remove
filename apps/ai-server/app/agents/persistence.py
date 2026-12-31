"""PostgreSQL Checkpointer(LangGraph PostgresSaver)와 같은 대화의 동시 실행 방지.

- 테이블은 schema `agent_checkpoint`에만 있고 scripts/setup_agent_checkpoint.py(관리자 접속)가 만든다.
  이 서버의 Role은 그 테이블의 읽기·쓰기만 할 수 있고, 임상 테이블(public)은 볼 수 없다.
- 저장에 실패하면 실행을 성공으로 처리하지 않는다(durability=sync: 다음 단계 전에 저장을 끝낸다).
"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

import psycopg
from langgraph.checkpoint.postgres import PostgresSaver
from langgraph.checkpoint.serde.jsonplus import JsonPlusSerializer
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool, PoolTimeout

from app.agents.errors import AgentError

SCHEMA = "agent_checkpoint"
EXPECTED_VERSION = len(PostgresSaver.MIGRATIONS) - 1
DB_ERRORS = (psycopg.Error, PoolTimeout)


class CheckpointManager:
    def __init__(self, url: str, max_size: int = 6) -> None:
        self.pool: ConnectionPool[Any] = ConnectionPool(
            url,
            min_size=0,
            max_size=max_size,
            open=False,
            timeout=10,
            kwargs={
                "autocommit": True,
                "prepare_threshold": 0,
                "row_factory": dict_row,
                "connect_timeout": 5,
                "options": f"-c search_path={SCHEMA}",
            },
        )
        # pickle 복원을 끄고 기본 자료형만 되살린다
        self.saver = PostgresSaver(self.pool, serde=JsonPlusSerializer(pickle_fallback=False))
        self._opened = False

    def open(self) -> None:
        if not self._opened:
            self.pool.open(wait=False)
            self._opened = True

    def close(self) -> None:
        if self._opened:
            self.pool.close()
            self._opened = False

    def version(self) -> int:
        self.open()
        with self.pool.connection() as c:
            row = c.execute("SELECT max(v) AS v FROM checkpoint_migrations").fetchone()
        return int(row["v"]) if row and row["v"] is not None else -1

    def ready(self) -> bool:
        """설치된 LangGraph가 기대하는 테이블 버전과 같을 때만 사용한다."""
        try:
            return self.version() == EXPECTED_VERSION
        except DB_ERRORS:
            return False

    def count(self) -> int:
        self.open()
        with self.pool.connection() as c:
            return int(c.execute("SELECT count(DISTINCT thread_id) AS n FROM checkpoints").fetchone()["n"])  # type: ignore[index]

    @contextmanager
    def thread_lock(self, thread_id: str) -> Iterator[None]:
        """같은 Thread를 두 곳에서 동시에 실행하지 못하게 한다. 연결이 끊기면 DB가 잠금을 푼다."""
        self.open()
        with self.pool.connection() as c:
            key = f"agent-thread:{thread_id}"
            row = c.execute("SELECT pg_try_advisory_lock(hashtextextended(%s, 0)) AS ok", (key,)).fetchone()
            if not row or not row["ok"]:
                raise AgentError("AGENT_THREAD_BUSY", retryable=True)
            try:
                yield
            finally:
                if not c.closed:
                    c.execute("SELECT pg_advisory_unlock(hashtextextended(%s, 0))", (key,))

    def delete(self, thread_ids: list[str]) -> int:
        self.open()
        n = 0
        for t in thread_ids:
            with self.thread_lock(t):
                with self.pool.connection() as c:
                    n += int(
                        c.execute("SELECT count(*) AS n FROM checkpoints WHERE thread_id = %s", (t,)).fetchone()["n"]  # type: ignore[index]
                        > 0
                    )
                self.saver.delete_thread(t)
        return n
