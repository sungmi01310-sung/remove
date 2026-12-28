-- ─────────────────────────────────────────────────────────────
-- RE:MOVE 로컬 개발용 PostgreSQL 계정·데이터베이스 생성 (멱등 — 여러 번 실행해도 안전)
--
-- 실행(관리자 계정 postgres, 비밀번호는 pgpass.conf 또는 프롬프트로 입력 — 이 파일에 쓰지 않는다):
--   psql -h 127.0.0.1 -U postgres -d postgres -v dev_password="<remove_dev 비밀번호>" \
--        -f infrastructure/scripts/db/create-local-databases.sql
--
-- 생성 대상
--   role     remove_dev   : 앱·Prisma 전용 계정 (SUPERUSER/CREATEDB/CREATEROLE 없음)
--   database remove_db     : 개발 DB (시연 Seed 데이터)
--   database remove_test   : 통합 테스트 전용 DB (테스트가 데이터를 지우고 다시 만든다)
--   database remove_shadow : Prisma migrate dev 전용 shadow DB (Prisma가 내용을 초기화한다)
--
-- 이 스크립트는 기존 DB·역할을 삭제하거나 덮어쓰지 않는다(이미 있으면 건너뜀).
-- 기존 remove_dev 의 비밀번호를 바꾸려면 별도로 ALTER ROLE 을 실행한다.
-- ─────────────────────────────────────────────────────────────
\set ON_ERROR_STOP on

SELECT format('CREATE ROLE remove_dev LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE', :'dev_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'remove_dev') \gexec

SELECT format('CREATE DATABASE %I OWNER remove_dev ENCODING %L TEMPLATE template0', d, 'UTF8')
FROM unnest(ARRAY['remove_db', 'remove_test', 'remove_shadow']) AS d
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = d) \gexec

-- 다른 계정의 기본 접속 권한 제거(소유자 remove_dev 와 관리자만 접속)
REVOKE ALL ON DATABASE remove_db FROM PUBLIC;
REVOKE ALL ON DATABASE remove_test FROM PUBLIC;
REVOKE ALL ON DATABASE remove_shadow FROM PUBLIC;

SELECT r.rolname, r.rolsuper, r.rolcreatedb, d.datname, pg_get_userbyid(d.datdba) AS owner
FROM pg_database d JOIN pg_roles r ON r.rolname = 'remove_dev'
WHERE d.datname IN ('remove_db', 'remove_test', 'remove_shadow')
ORDER BY d.datname;
