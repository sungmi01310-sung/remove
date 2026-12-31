"""LangGraph Checkpoint 테이블 준비(여러 번 실행해도 안전, 기존 데이터를 지우지 않음).

관리자 접속으로 schema `agent_checkpoint`와 최소 권한 Role을 만들고, LangGraph의 PostgresSaver.setup()을 실행한다.
임상 테이블(schema public)은 Prisma가 관리하며 이 스크립트는 건드리지 않는다.

  AGENT_CHECKPOINT_ADMIN_URL    관리자 접속 문자열(테이블·Role 생성용, 서버에는 주지 않는다)
  AI_AGENT_CHECKPOINT_URL       서버가 쓸 접속 문자열. 여기 적힌 사용자·비밀번호로 Role을 만든다
"""

from __future__ import annotations

import os
import sys

import psycopg
from langgraph.checkpoint.postgres import PostgresSaver
from psycopg import conninfo, sql
from psycopg.rows import dict_row

SCHEMA = "agent_checkpoint"


def main() -> int:
    admin, runtime = os.environ.get("AGENT_CHECKPOINT_ADMIN_URL"), os.environ.get("AI_AGENT_CHECKPOINT_URL")
    if not admin or not runtime:
        print("AGENT_CHECKPOINT_ADMIN_URL and AI_AGENT_CHECKPOINT_URL are required", file=sys.stderr)
        return 2
    info = conninfo.conninfo_to_dict(runtime)
    role, password = str(info.get("user") or ""), str(info.get("password") or "")
    # Prisma 접속 문자열의 ?schema= 는 libpq 옵션이 아니다
    admin = admin.split("?", 1)[0]
    if not role or len(password) < 16:
        print("the runtime role needs a password of at least 16 characters", file=sys.stderr)
        return 2
    if role == conninfo.conninfo_to_dict(admin).get("user"):
        print("the runtime role must not be the admin role", file=sys.stderr)
        return 2
    with psycopg.connect(admin, autocommit=True, row_factory=dict_row, prepare_threshold=0) as c:
        r, s = sql.Identifier(role), sql.Identifier(SCHEMA)
        exists = c.execute("SELECT rolsuper FROM pg_roles WHERE rolname = %s", (role,)).fetchone()
        if exists and exists["rolsuper"]:
            print("the runtime role must not be a superuser", file=sys.stderr)
            return 2
        verb = sql.SQL("ALTER" if exists else "CREATE")
        c.execute(
            sql.SQL("{} ROLE {} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD {}").format(
                verb, r, sql.Literal(password)
            )
        )
        c.execute(sql.SQL("CREATE SCHEMA IF NOT EXISTS {}").format(s))
        c.execute(sql.SQL("SET search_path TO {}").format(s))
        PostgresSaver(c).setup()
        c.execute(sql.SQL("REVOKE ALL ON SCHEMA {} FROM PUBLIC").format(s))
        c.execute(sql.SQL("GRANT USAGE ON SCHEMA {} TO {}").format(s, r))
        c.execute(sql.SQL("GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA {} TO {}").format(s, r))
        c.execute(sql.SQL("REVOKE INSERT, UPDATE, DELETE ON {}.checkpoint_migrations FROM {}").format(s, r))
        v = c.execute("SELECT max(v) AS v FROM checkpoint_migrations").fetchone()
    print(f"agent checkpoint schema is ready (version {v['v'] if v else None})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
