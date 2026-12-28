-- ─────────────────────────────────────────────────────────────
-- RE:MOVE 로컬 DB 생성 — DBeaver / pgAdmin 용 (psql 메타명령 없음)
--  1) postgres(관리자) 계정으로 "postgres" DB에 접속한다.
--  2) Auto-Commit 모드에서 실행한다(CREATE DATABASE는 트랜잭션 안에서 실행할 수 없음).
--     DBeaver: 상단 툴바 Auto-Commit ON → "Execute SQL Script"(Alt+X)
--  3) __REMOVE_DEV_PASSWORD__ 를 apps/backend/.env 의 DATABASE_URL 에 있는 비밀번호로 바꾼다.
--  이미 존재하는 역할·DB가 있으면 해당 CREATE DATABASE 문은 오류가 나며, 그 줄은 건너뛰면 된다.
--  이 스크립트는 어떤 DB·역할도 삭제하지 않는다.
-- ─────────────────────────────────────────────────────────────

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'remove_dev') THEN
    CREATE ROLE remove_dev LOGIN PASSWORD '__REMOVE_DEV_PASSWORD__' NOSUPERUSER NOCREATEDB NOCREATEROLE;
  END IF;
END
$$;

CREATE DATABASE remove_db     OWNER remove_dev ENCODING 'UTF8' TEMPLATE template0;
CREATE DATABASE remove_test   OWNER remove_dev ENCODING 'UTF8' TEMPLATE template0;
CREATE DATABASE remove_shadow OWNER remove_dev ENCODING 'UTF8' TEMPLATE template0;

REVOKE ALL ON DATABASE remove_db     FROM PUBLIC;
REVOKE ALL ON DATABASE remove_test   FROM PUBLIC;
REVOKE ALL ON DATABASE remove_shadow FROM PUBLIC;

-- 확인
SELECT d.datname, pg_get_userbyid(d.datdba) AS owner
FROM pg_database d
WHERE d.datname IN ('remove_db', 'remove_test', 'remove_shadow')
ORDER BY d.datname;
