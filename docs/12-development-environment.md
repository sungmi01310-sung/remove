# 12. 개발 환경 가이드 (STEP 02)

> 이 문서는 STEP 02에서 **실제로 구성·검증한** 개발 환경을 기록한다. 검증하지 못한 항목은 §13에 따로 적었다.

---

## 1. 확정 버전

| 항목 | 버전 | 근거 |
|---|---|---|
| Node.js | **24.x LTS** (개발 PC: v24.20.0, `.nvmrc` = `24`) | 2028-04까지 지원(Maintenance LTS). Next.js 16(≥20.9)·NestJS 12(≥20.11) 요구 충족. 설치된 버전을 유지하고 전역 변경하지 않음 |
| 패키지 매니저 | **Yarn 4.19.0** (Corepack, `packageManager` 필드) | TIMEMATE와의 연속성(Yarn). `nodeLinker: node-modules` |
| TypeScript | **6.0.3** | 최신 7.x는 Nest CLI(~6.0)·typescript-eslint(<6.1)·ts-jest(<7) 미지원 → 6.0으로 고정 |
| Python | **3.11** (`.python-version`) | MediaPipe 1.5.0(win_amd64·manylinux wheel), PyTorch 2.16.0(cp311 CPU wheel), ctranslate2(faster-whisper) cp311 wheel 존재를 PyPI에서 확인. Docker: `python:3.11-slim-bookworm` |
| Next.js / React | 16.5.3 / 19.3.1 | App Router, `src/`, Tailwind 4, ESLint 10 |
| NestJS | 12.7.3 (CLI 12.0.15) | ESM 전용 |
| FastAPI / Uvicorn / Pydantic | 0.168.4 / 0.58.0 / 2.14.4 | `requirements.txt` 잠금 |
| PostgreSQL / Redis | `postgres:17-alpine` / `redis:7.4-alpine` | 로컬 개발 PC에는 PostgreSQL **18.6** Windows 서비스가 설치되어 있어 STEP 03부터 이를 개발·테스트 DB로 사용(docs/13 §4) |
| Prisma | **7.10.1** (prisma · @prisma/client · @prisma/adapter-pg) | docs/13 §1 |
| Qdrant | `qdrant/qdrant:v1.21.0` | profile `ai-infra` |
| Object Storage | `rustfs/rustfs:1.1.0` | profile `ai-infra` — §8 참고(MinIO 대체) |

### 1.1 버전 고정 정책

- JS: `yarn.lock` + `package.json`에 정확한 버전. 설치는 `yarn install --immutable`(CI·Docker).
- **공급망 보호**: Yarn 4는 막 배포된 패키지 버전을 격리(quarantine)한다. 이 설정을 끄지 않고, 배포 후 7일이 지나지 않은 버전은 직전 패치로 고정했다(예: `@tanstack/react-query` 5.108.9, `@nestjs/*` 12.7.3).
- Python: `requirements.in`(직접 의존성) → `requirements.txt`(전이 의존성까지 고정, Python 3.11 전 플랫폼). 생성 시 `--exclude-newer`로 7일 이상 지난 버전만 사용.
- AI 라이브러리(MediaPipe, OpenCV, PyTorch, Whisper, LangChain/LangGraph, Qdrant client 등)는 **해당 STEP에서** 추가한다. PyTorch는 CPU/GPU 환경을 확인한 뒤 설치 방식(CPU wheel index 등)을 정한다.

### 1.2 STEP 01 계획 대비 변경 사항

| 항목 | STEP 01 계획 | STEP 02 확정 | 이유 |
|---|---|---|---|
| 워크스페이스 도구 | pnpm (Turborepo 검토) | **Yarn 4 workspaces**, Turborepo 미도입 | 요구사항(Yarn 우선), 3개 패키지 규모 |
| JS 테스트 러너 | Jest | **Vitest** (frontend·backend) | NestJS 12 패키지가 **ESM 전용**이라 Jest(CommonJS)에서 로드되지 않는다. Nest 공식 기본값이 Vitest이며 API가 Jest와 호환(`describe/it/expect`, `vi.fn()`) |
| 백엔드 Lint | ESLint | **oxlint (type-aware)** | Nest 12 기본 구성. 타입 기반 규칙(no-floating-promises 등) 동작 확인 |
| 로컬 Object Storage | MinIO | **RustFS** (S3 호환, 서비스명 `object-storage`) | MinIO 오픈소스 저장소 archived, Docker Hub `minio/minio` 제거(404) 확인 |
| AI 서버 Health 경로 | `/internal/health` | **`/health/live`, `/health/ready`** | STEP 02 요구사항. 향후 AI API는 `/internal/v1/*` |
| 응답 봉투 | `{ data }` | **`{ success, data, requestId }`** | STEP 02 요구사항 (docs/06 §1.2 갱신) |

---

## 2. 프로젝트 구조

```
remove/                          # 저장소 루트 (= remove-platform)
├── apps/
│   ├── frontend/                # Next.js 16 (App Router, src/)
│   │   ├── src/app/             # layout.tsx · page.tsx(개발 상태 화면) · globals.css
│   │   ├── src/components/providers/app-provider.tsx   # TanStack Query Provider
│   │   ├── src/features/dev-status/                    # 상태 패널·훅
│   │   ├── src/lib/             # api-client.ts · query-client.ts · backend-api.ts · env.ts
│   │   ├── src/{hooks,stores,types,utils}/             # (빈 폴더, .gitkeep)
│   │   ├── tests/               # Vitest + Testing Library
│   │   └── Dockerfile · .env.example · vitest.config.mts · next.config.ts
│   ├── backend/                 # NestJS 12 (ESM)
│   │   ├── src/main.ts · setup-app.ts · app.module.ts
│   │   ├── src/config/          # env.validation.ts · app-config.service.ts · app-config.module.ts
│   │   ├── src/common/          # filters · interceptors · decorators · middleware · logging · errors · guards(README)
│   │   ├── src/health/          # health.controller/service · dependency-checks(pg, ioredis)
│   │   ├── src/integrations/ai/ # ai-integration.module/service/types
│   │   ├── prisma/              # (STEP 03)
│   │   ├── test/                # e2e (supertest)
│   │   └── Dockerfile · .env.example · vitest.config*.ts
│   └── ai-server/               # FastAPI (Python 3.11, JS workspace와 분리)
│       ├── app/                 # main.py · core/ · api/v1/health.py · schemas/health.py · (vision… 빈 패키지 폴더)
│       ├── tests/ training/ evaluation/
│       ├── requirements(.in|.txt) · requirements-dev(.in|.txt) · pyproject.toml(도구 설정)
│       └── Dockerfile · .dockerignore · .env.example
├── packages/shared-types/       # 공유 타입·상수 (ESM, tsc 빌드 → dist/)
├── infrastructure/
│   ├── scripts/ai-server.mjs    # 플랫폼별 Python 경로를 처리하는 실행 도우미
│   ├── docker/ · nginx/         # README (STEP 22에서 사용)
├── datasets/                    # README(데이터·모델 파일 정책) · sample/
├── docs/                        # 01~12 설계 문서
├── .github/workflows/ci.yml
├── docker-compose.yml · docker-compose.dev-ports.yml
├── package.json · yarn.lock · .yarnrc.yml · .nvmrc · .python-version
└── .env.example · .gitignore · .gitattributes · .dockerignore · .editorconfig
```

`packages/shared-types`는 Health 응답 타입, API 봉투(`ApiSuccess`/`ApiFailure`), 오류 코드 목록, `REQUEST_ID_HEADER`를 제공하며 frontend·backend가 함께 사용한다. **빌드가 필요**하므로 루트 스크립트(`dev:*`, `build:*`, `test:*`, `typecheck`)가 먼저 `yarn build:shared`를 실행한다.

---

## 3. 서버 역할과 포트

| 서비스 | 역할 (STEP 02) | 컨테이너 포트 | 호스트 바인딩 (기본) |
|---|---|---|---|
| frontend | 개발 환경 상태 화면 | 3000 | `127.0.0.1:3000` |
| backend | REST API, Health, AI 서버 연동 | 4000 | `127.0.0.1:4000` |
| ai-server | Health (모델 없음) | 8000 | 없음 (내부 전용) |
| postgres | 주 DB (테이블 없음, STEP 03) | 5432 | 없음 |
| redis | (향후) 큐·캐시·Rate limit | 6379 | 없음 |
| qdrant *(ai-infra)* | (향후) 벡터 검색 | 6333 | 없음 |
| object-storage *(ai-infra)* | (향후) 파일 저장(S3 API / 콘솔) | 9000 / 9001 | 없음 |

- 내부 서비스 포트가 필요하면 `docker-compose.dev-ports.yml`을 함께 지정한다(모두 `127.0.0.1` 한정).
- **컨테이너 안의 `localhost`는 자기 자신이다.** 컨테이너 간 통신은 서비스명(`http://ai-server:8000`, `postgres:5432`, `redis:6379`)을 쓴다.
- **브라우저는 Docker 서비스명을 호출할 수 없다.** 브라우저용 주소(`NEXT_PUBLIC_API_BASE_URL=http://localhost:4000/api/v1`)와 서버 간 주소를 구분한다. 브라우저는 FastAPI를 직접 호출하지 않는다.

---

## 4. 환경변수

| 파일 | 누가 읽나 | 용도 |
|---|---|---|
| `/.env.example` → `/.env` | docker compose | 컨테이너 실행 시 값(비밀번호 포함). Git 제외 |
| `apps/frontend/.env.example` → `.env.local` | Next.js (호스트 실행) | `NEXT_PUBLIC_*` (브라우저 노출, 비밀 금지, **빌드 시 고정**) |
| `apps/backend/.env.example` → `.env` | NestJS (호스트 실행) | `@nestjs/config` + class-validator 검증 |
| `apps/ai-server/.env.example` → `.env` | FastAPI (호스트 실행) | `pydantic-settings` |

**Backend 필수/선택**

| 구분 | 변수 | 누락 시 |
|---|---|---|
| 필수 | `FRONTEND_URL`(CORS, `*` 금지), `AI_SERVER_URL`, `DATABASE_URL`, `REDIS_URL` | 기동 실패: `필수 환경변수가 설정되지 않았습니다: …` (값은 출력하지 않음) |
| 선택 | `NODE_ENV`, `PORT`(4000), `LOG_LEVEL`(info), `SWAGGER_ENABLED`(production 기본 false), `AI_SERVER_TIMEOUT_MS`(3000), `HEALTH_CHECK_TIMEOUT_MS`(1500), `APP_VERSION` | 기본값 사용 |

**AI 서버**: 현재 필수 값 없음(외부 API Key 없이 실행). `APP_ENV`, `LOG_LEVEL`, `AI_DOCS_ENABLED`, `APP_VERSION`. 형식이 잘못된 값은 기동 시 변수명과 함께 실패한다.

**추후 단계 변수**(`.env.example`에 주석으로만 존재, 코드에서 읽지 않음): `JWT_SECRET`(STEP 05), `QDRANT_URL`(STEP 16), `S3_ENDPOINT`/`S3_ACCESS_KEY`/`S3_SECRET_KEY`(STEP 12), `LLM_PROVIDER`/`LLM_MODEL`/`LLM_API_KEY`(STEP 15, ai-server에만 주입).

---

## 5. 최초 설정

### 5.1 공통 (Windows PowerShell 기준)

```powershell
# 1) Corepack으로 Yarn 4 활성화 (Node 설치 폴더에 쓰기 권한 필요 — 실패 시 관리자 PowerShell에서 1회)
corepack enable
#    전역 활성화를 원하지 않으면 모든 yarn 명령 앞에 corepack을 붙여 실행: corepack yarn install

# 2) JS 의존성 설치 (루트)
yarn install

# 3) 환경변수 파일
Copy-Item .env.example .env                                  # docker compose용 — 비밀번호 수정
Copy-Item apps\backend\.env.example apps\backend\.env        # 호스트 실행용
Copy-Item apps\frontend\.env.example apps\frontend\.env.local
```

### 5.2 Python 가상환경 (AI 서버)

```powershell
# Python 3.11 설치 확인 (py launcher)
py --list            # -V:3.11 이 보여야 한다
cd apps\ai-server
py -3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt -r requirements-dev.txt
cd ..\..
```

- `Activate.ps1` 실행이 정책으로 막히면 활성화 없이 위처럼 `.venv\Scripts\python.exe`를 직접 쓰면 된다(루트 스크립트도 이 방식). 활성화가 필요하면 현재 사용자 범위에서만: `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`.
- macOS/Linux: `python3.11 -m venv .venv && ./.venv/bin/python -m pip install -r requirements.txt -r requirements-dev.txt`
- 다른 인터프리터를 쓰려면 `AI_PYTHON` 환경변수에 경로를 지정한다(`infrastructure/scripts/ai-server.mjs`).

---

## 6. 실행 방법

### 6.1 루트 스크립트

| 스크립트 | 동작 |
|---|---|
| `yarn dev:frontend` | shared-types 빌드 → `next dev --port 3000` |
| `yarn dev:backend` | shared-types 빌드 → `nest start --watch` (port 4000) |
| `yarn dev:ai` | `.venv`의 Python으로 `uvicorn app.main:app --reload --host 127.0.0.1 --port 8000` |
| `yarn dev:all` | 위 3개 동시 실행(concurrently). 하나가 실패해도 나머지는 계속 실행 |
| `yarn build:frontend` / `build:backend` | 프로덕션 빌드 |
| `yarn lint:frontend` / `lint:backend` | ESLint(경고 0 허용) / oxlint type-aware |
| `yarn test:frontend` / `test:backend` / `test:ai` | Vitest / Vitest(unit+e2e) / pytest |
| `yarn typecheck` | 전체 workspace `tsc --noEmit` |
| `yarn infra:up` | postgres·redis 실행 + `127.0.0.1:5432/6379` 바인딩(호스트 실행 backend용) |
| `yarn infra:up:ai` | + qdrant·object-storage (profile `ai-infra`) |
| `yarn infra:down` / `infra:logs` | 중지(볼륨 유지) / 로그 |

### 6.2 권장 개발 흐름 (핫 리로드)

```powershell
yarn infra:up          # DB·Redis만 Docker
yarn dev:all           # frontend·backend·ai-server는 호스트에서 핫 리로드
```

> **핫 리로드는 호스트 실행 방식으로 제공한다.** Docker Compose의 앱 컨테이너는 빌드된 이미지를 실행하며 소스 볼륨 마운트를 하지 않는다(실행 여부를 검증하지 못한 개발용 마운트 설정을 넣지 않음, node_modules 가림 문제 회피).

### 6.3 전체 Docker 실행

```powershell
docker compose up -d --build                              # 기본 5개 서비스
docker compose --profile ai-infra up -d qdrant object-storage   # 선택 AI 인프라
docker compose ps
docker compose logs -f backend
docker compose down                                       # 볼륨 유지 (-v 는 데이터 삭제이므로 주의)
```

- Compose 설정 확인: `docker compose config --quiet` (값을 출력하지 않고 검증만). `docker compose config`(옵션 없음)는 비밀번호를 포함한 전체 설정을 출력하므로 화면 공유·로그에 주의한다.
- FastAPI는 기본적으로 호스트에 노출되지 않는다. 컨테이너 내부 확인: `docker compose exec backend node -e "fetch('http://ai-server:8000/health/live').then(r=>r.text()).then(console.log)"`

---

## 7. Health Check · Swagger

| URL | 기대 응답 |
|---|---|
| http://localhost:3000 | 서비스 소개 홈 (STEP 04). 시연 모드: 체험하기 → 환자/치료사 데모 |
| http://localhost:3000/dev/status | 개발 환경 상태 화면 (Frontend/Backend/AI/Readiness, 마지막 확인 시각, 새로고침) — STEP 04에서 `/` → `/dev/status`로 이동 |
| http://localhost:4000/api/v1/health/live | 200 `{status:"ok", service:"remove-backend", version, timestamp}` |
| http://localhost:4000/api/v1/health/ready | 200 `ready` 또는 503 `not_ready` + `checks[]`(postgres·redis 필수, aiServer 선택) + `notChecked:["qdrant","object-storage"]` |
| http://localhost:4000/api/v1/health/ai | 200 `{status:"connected", aiServerStatus:"ok", version, latencyMs}` / 503 `{status:"unavailable", service}` |
| http://localhost:4000/api/docs | Swagger UI (`SWAGGER_ENABLED`) |
| http://127.0.0.1:8000/health/live · /health/ready · /docs | AI 서버(호스트 실행 시). `/health/ready`는 `modelsInitialized:false`, `phase:"development-bootstrap"` |

- Health 응답은 공통 봉투를 쓰지 않는 **문서화된 예외**다.
- 응답에는 비밀번호·키·접속 문자열·내부 주소·스택을 포함하지 않는다(테스트로 검증).
- 의존성 검사는 실제 연결로 수행한다: PostgreSQL `SELECT 1`(pg), Redis `PING`(ioredis), AI 서버 `/health/live` 응답 형식 검증. 각 검사 타임아웃 1.5초, 재시도 없음.
- 필수 여부: AI 서버 장애 시에도 로그인·계획 조회 등 핵심 기능은 동작해야 하므로(docs/02 NFR-REL-03) AI 서버는 readiness를 실패시키지 않는다.

> `notChecked`의 qdrant·object-storage는 해당 기능 도입 단계(STEP 12·16)에서 실제 연결 검사로 교체한다.

---

## 8. Object Storage: MinIO 대체

- 2026-12 확인 결과: `github.com/minio/minio` **archived**, Docker Hub `minio/minio` 저장소 **404**. 신규 프로젝트에서 공식 MinIO 이미지를 사용할 수 없다.
- 로컬 개발용으로 **RustFS**(Apache-2.0, S3 호환, MinIO와 유사한 포트·운영 방식)를 `object-storage` 서비스로 구성했다. 대안: SeaweedFS(Apache-2.0, 성숙도 높음). 운영 배포는 계획대로 AWS S3.
- 애플리케이션은 `S3_ENDPOINT`/`S3_ACCESS_KEY`/`S3_SECRET_KEY`만 사용하도록 설계하므로 저장소 구현을 교체해도 코드 변경이 없다.
- 관리자 계정(`OBJECT_STORAGE_ROOT_*`)과 앱 키(`S3_*`)는 분리한다. 버킷은 비공개가 기본이며 원본 환자 영상 저장은 기본 비활성(docs/08). 버킷 생성·권한은 STEP 12.
- 향후 버킷: `audio`, `model-artifacts`, `reports`, `consented-test-videos`.

---

## 9. 공통 응답 · 오류 · 로깅

| 항목 | NestJS | FastAPI |
|---|---|---|
| 성공 봉투 | `ResponseEnvelopeInterceptor` (`@RawResponse()` 제외) | (AI API 도입 시 동일 형식) |
| 오류 처리 | `AllExceptionsFilter` — 모든 예외를 `{success:false,error:{code,message,details?},requestId}`로 변환. 500은 일반 메시지, 상세는 로그만 | `register_exception_handlers` — 동일 형식 |
| 입력 검증 | 전역 `ValidationPipe(whitelist, forbidNonWhitelisted, transform)` — 상세에 필드·규칙만 | `RequestValidationError` → 400 `VALIDATION_ERROR`, 입력값 미포함 |
| Request ID | `x-request-id`: 안전한 형식(`[A-Za-z0-9._:-]{8,128}`)이면 유지, 아니면 UUID 생성 → 응답 헤더, AI 서버 호출 헤더로 전달 | 동일 규칙으로 수신·검증, 로그에 포함 |
| 로그 형식 | JSON Lines: `timestamp, service, level, context, message, requestId, method, path, statusCode, durationMs` | JSON Lines: 동일 + 확장 필드 `modelName, modelVersion, inferenceTimeMs, taskId` 허용 |
| 마스킹 | 키 이름 기반 redact(password, token, authorization, cookie, api key, database url …) | 동일 + 허용 목록 외 extra 필드는 기록하지 않음 |
| 기록하지 않는 것 | Request Body, 헤더, 쿼리스트링, 접속 문자열 | 동일, httpx/httpcore INFO 로그(전체 URL) 비활성 |

---

## 10. 테스트 · 빌드 명령

```powershell
yarn test:frontend     # api-client(성공/오류봉투/타임아웃/네트워크/비JSON/설정누락), 상태 패널 렌더링·오류 표시·새로고침
yarn test:backend      # env 검증, AI 연동(정상/연결실패/타임아웃/비정상 응답), 의존성 검사(실제 소켓), 로거, e2e(health·봉투·검증·404·500·Request ID·CORS·로그)
yarn test:ai           # /health/live·ready, Pydantic 스키마, 설정, 404/405/400/500, Request ID, 로그 마스킹
yarn lint:frontend; yarn lint:backend
yarn typecheck
yarn build:frontend; yarn build:backend
```

CI(`.github/workflows/ci.yml`)는 PR과 `main`/`develop` push에서 frontend·backend·ai-server 작업과 **Docker 작업(compose config 검증 + 3개 이미지 빌드)**을 실행한다. 외부 API Key가 필요 없다.

---

## 11. 자주 발생하는 오류

| 증상 | 원인 | 해결 |
|---|---|---|
| `yarn: command not found` | Corepack 미활성 | `corepack enable` 또는 `corepack yarn …` |
| `corepack enable` 권한 오류 | Node가 `Program Files`에 설치됨 | 관리자 PowerShell에서 1회 실행, 또는 `corepack yarn` 사용 |
| `YN0016 … quarantined` | 막 배포된 버전 격리(공급망 보호) | 7일 이상 지난 버전으로 고정 |
| backend 기동 시 `필수 환경변수가 설정되지 않았습니다` | `apps/backend/.env` 없음 | `.env.example` 복사 |
| `/health/ready` 503, postgres `CONNECTION_FAILED` | DB 미실행 또는 포트 미바인딩 | `yarn infra:up` (dev-ports 포함) |
| 브라우저 콘솔 CORS 오류 | `FRONTEND_URL`과 접속 Origin 불일치(`127.0.0.1` vs `localhost`) | 같은 호스트명 사용 또는 쉼표로 둘 다 지정 |
| 상태 화면 "CONFIG_ERROR" | `NEXT_PUBLIC_API_BASE_URL` 미설정(빌드 시 고정) | `.env.local` 설정 후 dev 재시작/재빌드 |
| `Python 가상환경을 찾을 수 없습니다` | `.venv` 없음 | §5.2 |
| `Python was not found; … Microsoft Store` | Store 별칭만 존재, 실제 Python 미설치 | python.org 3.11 설치(아래 §12) |
| `애플리케이션 제어 정책에서 이 파일을 차단했습니다` | Windows Smart App Control/WDAC가 서명되지 않은 실행 파일·DLL 차단 | 서명된 python.org 설치본 사용. 정책을 끄지 말 것 |
| `docker compose` 컨테이너가 서로 연결 안 됨 | 컨테이너 안에서 `localhost` 사용 | 서비스명 사용 |

---

## 12. Windows 주의사항

- **Python**: `python` 명령이 Microsoft Store 별칭으로 연결될 수 있다. python.org의 Windows installer(서명됨)로 3.11을 설치하고 `py --list`로 확인한다(“설정 > 앱 > 고급 앱 설정 > 앱 실행 별칭”에서 Store 별칭을 끌 수 있음). winget 예: `winget install --id Python.Python.3.11 --scope user`.
- **Docker Desktop**: WSL 2 백엔드가 필요하다(`wsl --install`, 관리자·재부팅 필요).
- **줄바꿈**: `.gitattributes`로 LF 고정(.ps1/.bat은 CRLF).
- **경로**: 루트 스크립트는 Node 도우미로 Python 경로 차이(`Scripts\python.exe` vs `bin/python`)를 처리한다.
- **standalone 빌드**: Windows에서 심볼릭 링크 권한이 없으면 Next.js standalone 출력이 junction으로 대체될 수 있다(로컬 실행에는 문제 없음, Docker 빌드는 Linux에서 수행).

---

## 13. STEP 02 검증 상태

| 항목 | 상태 | 비고 |
|---|---|---|
| JS 의존성 설치·lockfile | ✅ 검증 | `yarn install`, Docker 단계(`--immutable`, `workspaces focus --production`) 재현 |
| Frontend lint·typecheck·test·build | ✅ 검증 | 11 tests, standalone 출력 |
| Backend lint·typecheck·test·build·실행 | ✅ 검증 | 30 tests, 실제 기동 후 HTTP 확인 |
| FastAPI 테스트·ruff | ✅ 검증 | 23 tests — scratchpad에 격리한 Python 3.11.18 사용 |
| FastAPI 서버 프로세스(uvicorn) 실행 | ⚠️ 미검증 | 개발 PC의 애플리케이션 제어 정책이 격리 Python의 `_ctypes` DLL을 차단. 정식 Python 3.11 설치 후 확인 필요 |
| NestJS ↔ AI 서버 연결·장애·재연결 | ✅ 검증(대체 서버) | 실제 FastAPI 앱이 생성한 `/health/live` 응답을 반환하는 대체 HTTP 서버로 connected → unavailable → connected, Request ID 전달 확인 |
| Frontend → NestJS | ✅ 검증 | 프로덕션 서버 200, CORS 허용/거부, 상태 패널 동작은 컴포넌트 테스트로 검증. 실제 브라우저 화면 육안 확인은 미수행 |
| Docker Compose | 🟨 부분 검증 | GitHub Actions(run 52232367509)에서 `docker compose config --quiet`와 frontend·backend·ai-server **이미지 빌드 성공**. 컨테이너 실행·헬스체크는 미검증(개발 PC에 Docker 없음) |
| PostgreSQL 실제 연결 성공 | ✅ 검증(STEP 03) | 로컬 PostgreSQL 18.6: `/health/database` 200, readiness postgres up |
| Redis 실제 연결 성공 | ⚠️ 미검증 | Redis 미설치(Docker 없음). 실패 경로만 실제 소켓 테스트로 검증 |
| GitHub Actions | ✅ 통과 | `sungmi01310-sung/remove` main — 5개 job 성공 (run 52232367509) |

### 13.1 STEP 03 추가 검증 (2026-12-28)

| 항목 | 상태 | 비고 |
|---|---|---|
| Prisma validate / format / generate | ✅ | Prisma 7.10.1 |
| 마이그레이션 생성·검토·적용 | ✅ | `20261228050944_init_remove_schema` (32 테이블, CHECK 83, 트리거 5, 부분 UK 8) — 로컬 PostgreSQL 18.6 |
| drift 검사 | ✅ | `yarn db:drift` → No difference |
| Seed 2회 실행 | ✅ | 두 번째 실행 후 건수 동일 |
| DB 통합 테스트 | ✅ | 48 tests (`remove_test`) |
| Backend 단위·e2e / shared-types / frontend / ai-server 테스트 | ✅ | 71 / 38 / 11 / 53 tests |
| CI DB job (postgres 17 서비스 컨테이너) | ✅ | migrate deploy · drift · DB 통합 테스트 · AI 계약 테스트 통과(Linux) |
| Docker 이미지에서 prisma generate 포함 빌드 | ✅ | CI docker job 통과. 첫 실행은 빈 `apps/frontend/public`이 Git에 없어 실패 → `.gitkeep` 추가로 해결 |


---

## 14. STEP 05 추가 환경변수 (backend)

| 변수 | 필수 | 기본값 | 설명 |
|---|---|---|---|
| JWT_ACCESS_SECRET | ✅ | — | HS256 서명 키, 32자 이상 무작위, 예시 값 거부 |
| CSRF_SECRET | ✅ | — | CSRF HMAC 키, 32자 이상, JWT 키와 달라야 함 |
| JWT_ACCESS_TTL | | 15m | 1분~1시간 |
| JWT_ISSUER / JWT_AUDIENCE | | remove-api / remove-web | |
| SESSION_TTL_DAYS | | 7 | 세션 절대 만료(1~30) |
| AUTH_COOKIE_SECURE | | production=true, 그 외 false | production에서 false면 시작 실패 |
| AUTH_COOKIE_SAME_SITE | | lax | none은 Secure 필요 |
| AUTH_COOKIE_DOMAIN | | (host-only) | |
| RATE_LIMIT_STORE | | production=redis, 그 외 memory | production에서 memory면 시작 실패 |
| RATE_LIMIT_FAIL_MODE | | closed | Redis 장애 시 closed=503, open=허용+경고 |
| RATE_LIMIT_TTL / RATE_LIMIT_MAX | | 60 / 20 | 인증 라우트 IP별 |
| LOGIN_MAX_FAILURES / LOGIN_FAILURE_WINDOW | | 5 / 900 | 이메일+IP별 로그인 실패 제한 |
| TRUST_PROXY | | 0 | 신뢰할 프록시 홉 수 |
| PUBLIC_SIGNUP_ORGANIZATION_SLUG | | (비활성) | 공개 환자 가입 기관(Seed: demo-personal) |
| INVITATION_TTL_HOURS | | 72 | 치료사 초대 만료 |
| EXPOSE_DEV_INVITATION_TOKEN | | false | 개발 전용, production 금지 |
| SEED_DEMO_PASSWORD | | (없음 → 데모 계정 로그인 불가) | 15자 이상 |
| REDIS_TEST_URL | | (없음) | Redis 저장소 테스트(CI) |
| APP_FIXED_NOW | | (없음) | STEP 06 테스트·E2E 전용 고정 시각(ISO 8601). production에서 설정 시 시작 실패 |

테스트 명령: `yarn test:auth`(인증·권한 통합), `yarn test:rehab`(STEP 06 환자 관리·재활 통합, 고정 시각), `yarn workspace @remove/backend test:perf`(합성 데이터 성능, 수동) — 모두 `remove_test`. E2E 실제 인증 시나리오는 backend(4100)·frontend(3100)를 Playwright가 띄운다(README 참고).


### STEP 06 E2E 메모

- E2E global-setup은 테스트 DB(`_test`)를 **비운 뒤** 마이그레이션·Seed를 실행하고, 백엔드·Seed에 `APP_FIXED_NOW=2027-01-13T03:00:00.000Z`를 넣어 실행일과 무관하게 같은 "오늘"로 테스트한다(개발 DB는 사용하지 않음).
- E2E용 프론트엔드 빌드는 `NEXT_PUBLIC_API_BASE_URL=http://localhost:4100/api/v1`로 만든다. 이 빌드(`.next`)는 E2E 전용이며, 개발 서버(`yarn dev:frontend`, 4000 연결)와 운영 빌드는 각자 환경변수로 다시 빌드해야 한다.
- 화면 캡처: `PLAYWRIGHT_CHANNEL=msedge npx playwright test --config playwright.screenshots.config.ts` → `docs/assets/step06/`.

## STEP 07 — 비동기 AI 파이프라인 로컬 환경 (Windows)

| 도구 | 확인 명령 | 비고 |
|---|---|---|
| Docker Desktop | `docker version` (Server 버전이 나와야 함) | 엔진은 WSL2 기반. Server 부분이 500 오류면 WSL 미설치 |
| WSL2 | `wsl --status` | 관리자 PowerShell에서 `wsl --install --no-distribution` → 재부팅 → Docker Desktop 실행 |
| Python 3.11 | `python --version` | AI 서버 호스트 직접 실행 시. Windows 애플리케이션 제어(Smart App Control)가 켜져 있으면 uvicorn 의존성(ctypes)이 차단될 수 있다 → Docker로 실행 |

실행 순서:

```powershell
Copy-Item .env.example .env      # replace_* 값을 모두 무작위로 교체(AI_INTERNAL_SERVICE_TOKEN 포함)
# 1) DB만 먼저 띄워 마이그레이션·Seed (이미지는 마이그레이션을 자동 실행하지 않는다)
docker compose -f docker-compose.yml -f docker-compose.dev-ports.yml up -d postgres
#    apps/backend/.env 의 DATABASE_URL을 compose postgres(127.0.0.1:5432, 루트 .env 계정)로 맞춘 뒤
yarn db:migrate:deploy; yarn db:seed
# 2) 전체 실행
docker compose up -d --build     # postgres·redis·object-storage·ai-server·backend·worker·frontend
docker compose ps                # 모두 healthy 확인
```

호스트에서 API·Worker를 띄우는 경우: `docker compose -f docker-compose.yml -f docker-compose.dev-ports.yml up -d postgres redis object-storage ai-server` 후 `yarn dev:backend`, `yarn dev:worker`. Worker와 API의 `AI_INTERNAL_SERVICE_TOKEN`은 ai-server와 같아야 한다.

STEP 07 환경변수: `apps/backend/.env.example`(AI_INTERNAL_SERVICE_TOKEN, AI_* 재시도·동시성, ENABLE_DEV_PIPELINE_CHECK, OBJECT_STORAGE_*, METRICS_*), `apps/ai-server/.env.example`(AI_INTERNAL_SERVICE_TOKEN, AI_MAX_CONCURRENT_EXECUTIONS, AI_INFERENCE_TIMEOUT_SECONDS, AI_DEVICE, METRICS_ENABLED, OBJECT_STORAGE_*).

> 이 PC처럼 Windows 서비스 PostgreSQL이 5432를 이미 쓰고 있으면 compose `postgres`를 띄우지 말고(포트 충돌), 호스트 PostgreSQL + compose `redis object-storage ai-server` + 호스트 `yarn dev:backend`·`yarn dev:worker` 조합을 사용한다.
