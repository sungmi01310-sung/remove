# 13. Prisma · PostgreSQL 설정 및 운영 가이드 (STEP 03)

## 1. 선택한 버전과 이유

| 항목 | 버전 | 근거 |
|---|---|---|
| prisma (CLI) | **7.10.1** | `@prisma/client`·`@prisma/adapter-pg`와 같은 버전으로 고정. npm `latest`인 **8.0.1**(조사 시점 기준 배포 6일차)은 짝이 되는 `@prisma/client`·`@prisma/adapter-pg` 8.x가 없고(둘 다 latest가 7.10.1) 패키지 구조가 크게 달라져 CLI와 Client의 호환을 보장할 수 없음. 낮춘 것이 아니라 **호환되는 최신 조합**을 고른 것 |
| @prisma/client | 7.10.1 | 위와 동일 |
| @prisma/adapter-pg | 7.10.1 | Prisma 7은 Driver Adapter가 필수. PostgreSQL은 `pg` 드라이버 사용 |
| pg | 8.23.1 | STEP 02부터 사용 중(adapter peer `^8.16.3` 충족) |
| dotenv | 18.0.10 | Prisma 7은 `.env`를 자동으로 로드하지 않음 → `prisma.config.ts`와 seed에서 명시적으로 로드 |
| tsx | 4.23.16 | `prisma db seed`가 TypeScript seed를 실행 |
| bcryptjs | 3.0.3 (dev) | Seed 데모 비밀번호 해시. 순수 JS라 이 PC의 앱 제어 정책에 막히지 않음. bcrypt `$2b$` 형식이라 STEP 05의 bcrypt 검증과 호환 |
| PostgreSQL | 로컬 **18.6**(Windows 서비스) / Docker·CI **17-alpine** | 둘 다 지원 범위(Prisma 7 PostgreSQL 지원 버전). 운영 기준은 STEP 22에서 확정 |

**호환성 확인 결과**

| 항목 | 결과 |
|---|---|
| Node 24.20 | Prisma 7 요구(`^20.19 \|\| ^22.12 \|\| >=24.0`) 충족 |
| TypeScript 6.0.3 | Prisma 7 요구(≥5.4) 충족 |
| NestJS 12 (ESM) | generator `moduleFormat = "esm"`, `importFileExtension = "js"`로 nodenext 해석과 일치 |
| Yarn 4 | 빌드 스크립트가 비활성이지만, Prisma 7 Client는 Rust 쿼리 엔진이 없음. 스키마 엔진 바이너리는 패키지에 포함되어 있어 별도 다운로드가 필요 없음(이 PC에서 실행 확인) |

## 2. 파일 구성

```
apps/backend/
├── prisma.config.ts              # Prisma 7 CLI 설정(스키마·마이그레이션 경로, seed 명령, datasource URL)
├── prisma/
│   ├── schema.prisma             # 모델·enum·인덱스(기준)
│   ├── migrations/
│   │   ├── migration_lock.toml
│   │   └── 20261228050944_init_remove_schema/migration.sql   # 생성 SQL + 검토 후 추가한 CHECK·트리거
│   └── seed.ts                   # 가상 데모 데이터(멱등)
├── src/generated/prisma/         # prisma generate 산출물 (Git 제외)
├── src/database/
│   ├── prisma.module.ts          # @Global PrismaModule
│   ├── prisma.service.ts         # 단일 PrismaClient + PrismaPg adapter, ping(), latestMigration()
│   └── enum-sync.spec.ts         # Prisma enum ↔ shared-types 동기화 테스트
├── test/database/                # DB 통합 테스트(실제 PostgreSQL, remove_test)
└── vitest.config.db.ts
infrastructure/scripts/db/
├── create-local-databases.sql          # psql용(멱등, 비밀번호는 -v 변수로 주입)
└── create-local-databases.dbeaver.sql  # DBeaver/pgAdmin용(비밀번호 자리 표시)
```

### generator 설정

```prisma
generator client {
  provider               = "prisma-client"        // Prisma 7 신규 generator (node_modules가 아닌 소스 경로에 생성)
  output                 = "../src/generated/prisma"
  runtime                = "nodejs"
  moduleFormat           = "esm"
  generatedFileExtension = "ts"
  importFileExtension    = "js"                   // NestJS nodenext 해석
  previewFeatures        = ["partialIndexes"]     // 부분 유니크 인덱스
}
datasource db {
  provider = "postgresql"                          // URL은 schema가 아닌 prisma.config.ts에서 지정(v7)
}
```

생성된 Client는 Git에 넣지 않습니다. 루트 스크립트(`dev:backend`, `build:backend`, `test:*`, `typecheck`)와 CI·Dockerfile이 먼저 `prisma generate`를 실행합니다. Yarn 4는 postinstall을 실행하지 않고, Prisma 7은 migrate 후에 generate를 자동으로 실행하지 않기 때문입니다.

## 3. 환경변수 (apps/backend/.env)

| 변수 | 용도 | 예 (호스트 실행) |
|---|---|---|
| `DATABASE_URL` | 앱·CLI 대상 DB | `postgresql://remove_dev:***@127.0.0.1:5432/remove_db?schema=public` |
| `SHADOW_DATABASE_URL` | `migrate dev` 전용 shadow DB | `.../remove_shadow?schema=public` |
| `TEST_DATABASE_URL` | DB 통합 테스트 전용. **DB 이름이 `_test`로 끝나야 실행됨** | `.../remove_test?schema=public` |
| `DATABASE_POOL_MAX` | 커넥션 풀 크기(선택, 기본 10) | `10` |
| `SEED_DEMO_PASSWORD` | 데모 계정 비밀번호(선택). 없으면 `password_hash=null`(로그인 불가) | — |
| `SEED_ALLOW_REMOTE` | 로컬이 아닌 DB에 Seed를 허용(선택) | — |

- **Docker 내부**에서는 compose가 `DATABASE_URL=postgresql://...@postgres:5432/remove_db`(서비스명)를 주입합니다. **호스트**에서 CLI를 실행할 때는 `127.0.0.1`을 씁니다. 두 값을 같은 `.env`에 섞지 않습니다.
- `prisma.config.ts`는 `apps/backend/.env`를 로드하되, **이미 설정된 환경변수가 우선**합니다(CI·테스트 스크립트가 덮어씀).
- 접속 문자열은 로그·README·Health 응답에 나오지 않습니다(테스트로 검증).
- 운영 DB와 개발 DB 구분: 개발 `remove_db` / 테스트 `remove_test` / shadow `remove_shadow`(로컬). 운영 DB는 STEP 22에서 별도 계정과 Secret으로 구성합니다.

## 4. 로컬 DB 준비 (최초 1회)

계정 `remove_dev`(SUPERUSER·CREATEDB 없음)와 DB 3개를 만듭니다. 기존 DB·계정은 건드리지 않습니다.

```powershell
# psql (관리자 postgres, 비밀번호는 프롬프트로 입력)
& "C:\Program Files\PostgreSQL\18\bin\psql.exe" -h 127.0.0.1 -U postgres -d postgres `
  -v dev_password="<remove_dev 비밀번호>" -f infrastructure/scripts/db/create-local-databases.sql
```

DBeaver를 쓰는 경우 `create-local-databases.dbeaver.sql`의 `__REMOVE_DEV_PASSWORD__`를 바꾸고 **Auto-Commit** 상태에서 스크립트를 실행(Alt+X)합니다. Docker를 쓰는 경우 `yarn infra:up`으로 띄운 `postgres` 컨테이너에 `POSTGRES_USER`/`POSTGRES_DB`가 만들어집니다.

## 5. 일상 명령 (저장소 루트)

| 명령 | 내용 |
|---|---|
| `yarn db:format` / `yarn db:validate` | 스키마 포맷·검증 (DB 불필요) |
| `yarn db:generate` | Prisma Client 생성 (DB 불필요) |
| `yarn db:migrate:create --name <이름>` | 새 마이그레이션 SQL만 생성(적용 안 함) → **SQL 검토** |
| `yarn db:migrate` | 미적용 마이그레이션 적용 + 스키마 변경 시 새 마이그레이션 생성 (`migrate dev`, 대화형) |
| `yarn db:migrate:status` | 적용 상태 확인 |
| `yarn db:drift` | 실제 DB ↔ `schema.prisma` 차이 검사 (차이가 있으면 exit 2) |
| `yarn db:migrate:deploy` | 검토된 마이그레이션만 적용(운영·CI·테스트 DB, 비파괴) |
| `yarn db:seed` | 가상 데모 데이터(멱등) |
| `yarn db:studio` | Prisma Studio — `127.0.0.1:5555`에서만 대기(확인함). **공개 서비스로 노출 금지** |
| `yarn test:database` | DB 통합 테스트(`TEST_DATABASE_URL`) |

### 권장 흐름 (스키마 변경 시)

```powershell
yarn db:format; yarn db:validate
yarn db:migrate:create --name <change_name>   # SQL 생성만
#  → prisma/migrations/<ts>_<name>/migration.sql 검토, 필요하면 CHECK/트리거 SQL 추가
yarn db:migrate                                # 적용
yarn db:generate
yarn db:drift; yarn db:migrate:status
yarn test:database
```

**이미 적용된 마이그레이션 파일은 수정하지 않습니다.** 수정하면 체크섬이 달라져 Prisma가 리셋을 요구합니다(§8 사례).

## 6. 운영 배포 원칙

- 운영에서는 `migrate dev`가 아니라 **`prisma migrate deploy`** 로 검토된 마이그레이션만 적용합니다.
- 백엔드 런타임 이미지는 마이그레이션을 자동으로 실행하지 않습니다. 배포 파이프라인의 별도 단계에서 실행합니다(STEP 22).
- 다음 명령은 **허가 없이 실행하지 않습니다**: `prisma migrate reset`, `prisma db push --force-reset`, `DROP DATABASE`, `DROP SCHEMA`, `docker compose down -v`.
- Prisma 7.9+는 AI 에이전트 환경에서 위 파괴적 명령을 차단합니다. 사용자의 명시적 동의 문구를 `PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION`으로 전달해야만 실행됩니다.

## 7. 개발 · 테스트 환경 구분

| 구분 | DB | 데이터 | 적용 방식 |
|---|---|---|---|
| 개발 | `remove_db` | Seed 데모 데이터 | `migrate dev` |
| shadow | `remove_shadow` | 없음(Prisma가 매번 초기화) | `migrate dev`가 내부적으로 사용 |
| 통합 테스트 | `remove_test` | 테스트마다 생성, 시작 시 TRUNCATE | `migrate deploy`(globalSetup) |
| CI | 서비스 컨테이너 `remove_test` | 작업 종료 시 폐기 | `migrate deploy` → `db:drift` → `test:database` |

테스트 코드는 `TEST_DATABASE_URL`의 DB 이름이 `_test`로 끝나지 않으면 즉시 중단합니다. 개발 DB의 시연 데이터를 지우지 않기 위한 안전장치입니다.

## 8. 트러블슈팅 (STEP 03에서 실제로 겪은 사례)

| 증상 | 원인 | 해결 |
|---|---|---|
| `migrate diff`가 출력 없이 exit 0 | 설정 파일에 datasource가 없으면 스키마 엔진이 인자 오류로 종료되는데, CLI가 이를 오류로 보고하지 않음 | `prisma.config.ts`에 datasource 지정 |
| `IN (...)` 조건 부분 인덱스가 계속 drift로 잡힘 | PostgreSQL은 `status IN ('A','B')`를 `status = ANY (ARRAY['A'::type, 'B'::type])`로 정규화해서 저장하고, Prisma 7.10은 이를 다른 조건으로 판단함 | 스키마의 `raw(...)`를 PostgreSQL이 저장하는 형식으로 작성. `=` 단일 비교는 문제없음. `migrate diff --from-migrations --to-schema`로 "No difference" 확인 |
| `migrate dev`가 "non-interactive" 오류로 멈췄는데, 실제로는 마이그레이션이 이미 적용됨 | migrate dev는 **기존 마이그레이션을 먼저 적용한 다음** 새 변경 감지 단계에서 대화형 입력을 요구하며 중단함 | 비대화형에서는 `migrate:create`로 생성·검토한 뒤 `migrate dev`. 이번에는 데이터 0건임을 확인하고 사용자 동의를 받아 `remove_db`만 리셋 |
| "migration was modified after it was applied" | 적용된 마이그레이션 파일을 수정함 | 적용된 파일은 수정하지 않는다. 데이터가 없는 개발 DB에 한해 동의 후 리셋 |
| 1:1 relation 검증 오류 | 정의 측 필드 조합에 유니크가 필요 | `@@unique([membershipId, organizationId, membershipRole])` 등 추가 |
| FK 이름이 `..._consen_fkey`로 잘림 | PostgreSQL 식별자 최대 63바이트 | 테스트·문서는 실제 이름 기준. 필요하면 `map:`으로 짧은 이름 지정 |
| DBeaver에서 오류 메시지가 깨짐 | 서버 한국어 메시지와 클라이언트 인코딩 차이 | 동작과 무관. 메시지 내용은 psql로 확인 |
| 관리자 비밀번호 분실 | — | `pg_hba.conf`를 백업하고, 로컬 접속만 잠시 `trust`로 바꾼 뒤 `\password`로 재설정하고 원복(STEP 03에서 사용자가 관리자 PowerShell로 수행) |
