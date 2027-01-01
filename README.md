# RE:MOVE (리무브)

> **다시 움직이는 일상, AI로 연결하다.**
> *Move Better, Live Better.*

**AI-Powered Motion Analysis & Rehabilitation Platform**
멀티모달 AI 기반 신체 움직임 분석 및 디지털 재활 통합 관리 플랫폼

---

## 현재 상태

| 항목 | 상태 |
|---|---|
| 진행 단계 | **STEP 20 — AI 평가와 성능 개선** (STEP 01~19: 기획·DB·UI·인증·환자 CRM·비동기 AI 파이프라인·자세·운동·보행 분석·실시간 분석·음성 전사·AI 치료 일지 초안·지식 검색·업무용 Copilot·기록 통계·PDF 리포트) |
| 구현 코드 | 개발 환경 + DB(Prisma 46 모델·마이그레이션 4개·Seed) + 프론트엔드 UI + 실제 인증(STEP 05) + **실제 환자 관리·재활: 환자 CRM·등록 초대·담당 배정, 치료사 평가·목표, 재활 프로그램(상태 전환·버전·낙관적 잠금)·템플릿, 운동 라이브러리(콘텐츠 버전), 날짜 단위 일정, 수동 운동 기록(멱등)·자기보고·피드백, 운동 이행률·대시보드, 동의 관리, AI 연동 계약.** + **STEP 07 비동기 AI 파이프라인: FastAPI 내부 API(내부 서비스 인증·엔진 레지스트리·동시 실행 제한·지표), Transactional Outbox → Redis/BullMQ → 독립 Worker → FastAPI → PostgreSQL, Idempotency·재시도·timeout·취소·fencing·장애 복구, S3 호환 파일 업로드 검증·서버 경유 다운로드, 작업 상태 폴링 화면.** 실행 엔진은 개발용 PIPELINE_CHECK(NumPy 수치 연산)뿐이며 실제 AI 모델 추론·상담 기록은 미구현(시연 데이터) |
| 배포 | 없음 |
| AI 성능 수치 | [정확도](docs/163-step20-accuracy-results.md)와 [속도](docs/164-step20-performance-results.md). 음성 인식과 예제 사진을 빼면 모두 합성 데이터로 쟀다. 실제 환자와 전문가 평가는 없다 |

> 이 README에 기술된 기능은 **설계 목표**이며, 구현 완료된 기능이 아니다. 기능별 진행 상황은 아래 [기능 현황](#기능-현황)과 [개발 로드맵](docs/10-development-roadmap.md)에서 관리한다.

---

## 프로젝트 소개

RE:MOVE는 병원에서 측정한 움직임 데이터, 환자가 집에서 수행한 재활 운동, 치료사의 상담 기록을 하나의 흐름으로 연결하는 **B2B2C 디지털 헬스케어 플랫폼**이다.

AI 풀스택 개발자 포트폴리오로서, 단순 LLM API 연동이 아닌 다음 영역을 **직접 설계·구현·평가**하는 것을 목표로 한다.

- **Computer Vision** — MediaPipe Pose Landmarker 기반 관절 인식, 좌표 정규화, 각도 계산, 노이즈 필터링
- **동작 분석 알고리즘** — FSM + Hysteresis 반복 횟수 계산, DTW 기준 동작 비교
- **모델 학습** — Scikit-learn 기준 모델 대비 PyTorch 1D CNN / LSTM 동작 분류, 피험자 단위 데이터 분리
- **음성 인식** — Whisper 기반 한국어 상담 STT 및 CER 평가
- **LLM + Structured Output** — 원문 근거 기반 SOAP 치료 기록 초안 생성
- **RAG** — 기관 승인 자료 기반 출처 포함 검색, 권한 필터링
- **AI Agent Workflow** — LangGraph 기반 분기·검증·Human-in-the-loop 워크플로우

### 서비스 원칙 (Non-negotiable)

1. **RE:MOVE는 의료 진단·자동 처방 서비스가 아니다.** AI는 측정·기록·검색·분석을 지원하며, 모든 의료적 판단과 치료 계획은 치료사가 결정한다.
2. AI가 생성한 치료 기록은 **치료사 승인 전까지 항상 `DRAFT`** 상태다.
3. 실제 환자 식별정보는 수집하지 않는다. 시연은 **가상 환자 정보와 동의받은 테스트 데이터**로 구성한다.
4. 측정하지 않은 성능 수치, 사용자 수, 의료적 효과를 기재하지 않는다.
5. 의료기기 인증·임상 검증을 받지 않은 연구/포트폴리오 프로젝트다.

---

## 사용자 역할

| 역할 | 설명 | 핵심 기능 |
|---|---|---|
| `PATIENT` | 환자 | 운동 계획 조회, AI 자세 측정, 실시간 운동 분석, 보행 분석, 기록·피드백 확인 |
| `THERAPIST` | 물리치료사·재활 담당자 | 담당 환자 관리, 운동 계획 등록, 상담 STT, AI 치료 기록 검토·승인 |
| `ADMIN` | 의료기관 관리자 | 기관·계정·역할·배정 관리, AI 작업·로그·접근 이력 확인 (**임상 기록 열람 권한 없음**) |

---

## 시스템 아키텍처

```mermaid
flowchart TB
    subgraph Client["Browser (PC / Mobile Web)"]
        FE["Next.js Frontend<br/>MediaPipe Tasks Vision (Web Worker)<br/>Canvas · MediaRecorder"]
    end

    subgraph Public["Public Zone"]
        NGINX["Nginx (HTTPS)"]
        API["NestJS API<br/>Auth · RBAC · Business Logic<br/>Socket.IO · BullMQ Producer/Worker"]
    end

    subgraph Internal["Internal Zone (외부 비노출)"]
        AI["FastAPI AI Server"]
        subgraph Engines["AI Engines"]
            V["Vision"]; M["Motion"]; G["Gait"]; S["Speech"]; L["LLM / RAG / LangGraph"]
        end
    end

    subgraph Data["Data Layer"]
        PG[("PostgreSQL + pgvector")]
        RD[("Redis")]
        OBJ[("S3 호환 저장소<br/>(로컬 RustFS / AWS S3)")]
    end

    FE -->|REST / Socket.IO| NGINX --> API
    API -->|Internal REST + Service Token| AI
    AI --- Engines
    API --> PG
    API --> RD
    API --> OBJ
    AI -->|read-only, presigned| OBJ
```

- 실시간 카메라 프레임은 **브라우저에서 처리**하며 원본 영상을 매 프레임 서버로 보내지 않는다.
- AI 서버는 **NestJS를 통해서만 호출**되는 내부 서비스다.
- 장시간 작업(STT, 보행 영상 분석, 치료 기록 생성, 리포트)은 **BullMQ 비동기 작업**으로 처리한다.

자세한 내용: [docs/03-system-architecture.md](docs/03-system-architecture.md)

---

## 기술 스택

| 영역 | 기술 |
|---|---|
| Frontend | Next.js, React, TypeScript, Tailwind CSS, Zustand, TanStack Query, Recharts, Socket.IO Client, Canvas API, MediaDevices API, MediaRecorder API, MediaPipe Tasks Vision, Web Worker |
| Backend | Node.js, NestJS, TypeScript, Prisma ORM, Passport, JWT, bcrypt, Swagger, Socket.IO, BullMQ, Redis, class-validator |
| AI Server | Python 3.11 (초기 기준), FastAPI, Uvicorn, Pydantic, MediaPipe, OpenCV, NumPy, SciPy, Pandas, Scikit-learn, PyTorch |
| Generative AI | Ollama(Qwen3 4B, 로컬), faster-whisper, LangChain Core, sentence-transformers(E5 임베딩, Cross-Encoder 재정렬), LangGraph |
| Database | PostgreSQL(pgvector, pg_trgm), Redis |
| Storage | S3 호환 Object Storage — 로컬: RustFS (MinIO 커뮤니티 배포 중단으로 대체, docs/12), 클라우드: AWS S3 |
| DevOps | Docker, Docker Compose, GitHub Actions, AWS EC2, Nginx |
| Testing | Vitest (frontend·backend — NestJS 12 ESM 전용으로 Jest 대신), Pytest, Playwright |

> 버전은 STEP 02에서 공식 문서 기준으로 호환성을 확인한 뒤 고정한다. 라이브러리는 해당 기능을 구현하는 단계에서만 도입한다.

---

## 기능 현황

범례: ⬜ 미착수 · 🖥 시연 화면 완료(가상 데이터, 실제 기능 미연결) · 🟨 진행 중 · ✅ 완료(평가 포함)

| 구분 | 기능 | 우선순위 | 상태 |
|---|---|---|---|
| CORE AI 01 | AI 체형 및 자세 분석 | MVP | 🖥 |
| CORE AI 02 | 실시간 AI 재활 운동 분석 | MVP (제한된 동작 유형) | 🟨 (STEP 13, Socket.IO 실시간 잠정 분석·치료사 확인·확정 분석 연결 — 합성 동작·실제 모델 정지 이미지로 검증, 실제 사람 동작 정확도 미검증) |
| CORE AI 03 | 딥러닝 동작 분류 모델 | 2차 | ⬜ |
| CORE AI 04 | AI 보행 분석 | 2차 | 🟨 (STEP 12, 서버 보행 기하·Signal 엔진 — Synthetic·수학 Fixture 검증, 실제 사람 보행 미검증) |
| CORE AI 05 | AI 치료 상담 기록 자동화 (STT + SOAP 초안) | MVP | 🟨 (STEP 14, 상담 녹음·faster-whisper 한국어 전사 초안·치료사 검토·확정 — 생성 음성(TTS)으로 평가, 실제 사람 음성 미검증. STEP 15, 로컬 LLM SOAP 초안·근거 검증·치료사 확정 — 합성 상담으로만 평가, 임상 검증 아님) |
| CORE AI 06 | RAG 기반 재활 지식 검색·답변 | 2차 | 🟨 (STEP 16, 문서 검토·공개, E5 임베딩·pgvector·재정렬, 로컬 LLM 답변·인용 검증 — 개발용 합성 문서로만 평가, 전문가 검증 아님. 치료사 전용) |
| CORE AI 07 | LangGraph AI Workflow | 2차 | 🟨 (STEP 17, Supervisor와 전문 Agent 4개, 권한을 매번 확인하는 읽기 전용 도구 22개, PostgreSQL Checkpoint, 치료사 승인 후 확정 — 합성 기록으로만 평가, 임상 검증 아님. 치료사 전용) |
| SERVICE 00 | 회원 인증·권한 관리 | MVP | ✅ (STEP 05, 실제 DB·API 연동 + 테스트) |
| SERVICE 01 | 환자 관리 | MVP | ✅ (STEP 06, 실제 DB·API·화면 + 통합·E2E 테스트) |
| SERVICE 02 | 재활 계획 관리 | MVP | ✅ (STEP 06, 버전·일정·수동 수행 기록·이행률) |
| SERVICE 03 | 치료사 통합 대시보드 | 2차 (MVP는 기본 목록) | 🟨 (STEP 06 기본 대시보드, STEP 18 기록 통계·기간 비교·타임라인, STEP 19 검토를 거친 PDF 리포트 — 합성 기록으로만 시험) |
| SERVICE 04 | 보고서 및 알림 | 2차 | 🖥 |
| PLATFORM | 비동기 AI 파이프라인(Queue·Worker·Outbox·Object Storage) | MVP 기반 | ✅ (STEP 07, PIPELINE_CHECK로 전 구간 검증) |
| CORE AI | 실시간 자세 추정·관절 좌표 추출(MediaPipe Pose Landmarker) | MVP | ✅ (STEP 08, 브라우저 실제 모델 추론·좌표 기록) |
| CORE AI | 자세 측정(정면·측면 기하 Metric 11종, 강건 통계, 품질, 검토·공개·비교) | MVP | ✅ (STEP 09, 서버 Python 분석 — 진단·점수 없음) |
| CORE AI | 자체 학습 운동 종류 분류(PyTorch LSTM·1D CNN, 데이터셋·Split·학습·평가·레지스트리·서빙·치료사 확인 → STEP 10 연동) | MVP | 🟨 (STEP 11, Synthetic 학습 EXPERIMENTAL 모델 — 실제 사람 데이터 평가 미수행) |
| CORE AI | 관절 각도·운동 동작 분석(팔꿈치·무릎·팔 옆으로 들기: 각도 시계열·평활·각속도·상태 머신 반복 인식·DTW 기준 비교) | MVP | ✅ (STEP 10, 서버 Python 분석 — 점수·처방 없음, 실제 동작 영상 검증은 미수행) |

> 🖥 표시는 STEP 04에서 **화면과 상호작용만** 가상 데이터로 구현했다는 뜻이다. AI 추론·저장·인증은 연결되지 않았다. 화면별 상태: [docs/18](docs/18-ui-screen-specification.md).

---

## 저장소 구조 (계획)

```
remove-platform/            # = 이 저장소 루트
├── apps/
│   ├── frontend/           # Next.js            (STEP 02 생성 예정)
│   ├── backend/            # NestJS             (STEP 02 생성 예정)
│   └── ai-server/          # FastAPI            (STEP 02/07 생성 예정)
│       ├── app/
│       │   ├── api/        # 내부 REST 라우터
│       │   ├── core/       # 설정, 보안, 로깅
│       │   ├── vision/     # 랜드마크 추출, 정규화, 필터
│       │   ├── posture/    # 자세 지표
│       │   ├── motion/     # FSM, 반복 계산, DTW
│       │   ├── gait/       # 보행 분석
│       │   ├── speech/     # Whisper STT
│       │   ├── rag/        # 파싱, 청킹, 임베딩, 검색
│       │   ├── agents/     # LangGraph 워크플로우
│       │   ├── models/     # 학습 모델 로딩/추론
│       │   └── schemas/    # Pydantic 스키마
│       ├── training/       # 모델 학습 스크립트
│       ├── evaluation/     # 성능 평가 스크립트
│       └── tests/
├── packages/
│   └── shared-types/       # Frontend/Backend 공유 TS 타입
├── infrastructure/         # Nginx, Docker, 배포 설정
├── datasets/               # 데이터셋 메타데이터 (원본 데이터는 Git 미포함)
├── docs/                   # 설계 문서 (STEP 01 산출물)
├── .github/workflows/
├── docker-compose.yml
├── .env.example
├── .gitignore
└── README.md
```

STEP 02 기준 실제 구조와 버전은 [docs/12-development-environment.md](docs/12-development-environment.md)에 있다.

---

## 개발 환경 빠른 시작

> 상세: [docs/12-development-environment.md](docs/12-development-environment.md) · 요구 사항: Node.js 24 LTS, Yarn 4(Corepack), Python 3.11, Docker Desktop

| 구성 | 버전 |
|---|---|
| Node.js / Yarn / TypeScript | 24.x / 4.19.0 / 6.0.3 |
| Next.js / React / NestJS | 16.5.3 / 19.3.1 / 12.7.3 |
| Python / FastAPI | 3.11 / 0.168.4 |
| Prisma (CLI·Client·adapter-pg) | 7.10.1 |
| PostgreSQL / pgvector / Redis / Object Storage | 17 / 1.0.0 / 7.4 / RustFS 1.1.0 (S3 호환) |

```powershell
# 1. 의존성·환경변수 (Windows PowerShell)
corepack enable                      # 권한 오류 시: 이후 명령을 corepack yarn ... 으로 실행
yarn install
Copy-Item .env.example .env                                   # 비밀번호 수정
Copy-Item apps\backend\.env.example apps\backend\.env
Copy-Item apps\frontend\.env.example apps\frontend\.env.local

# 2. AI 서버 가상환경 (Python 3.11)
cd apps\ai-server; py -3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt -r requirements-dev.txt; cd ..\..

# 3-a. 핫 리로드 개발: DB·Redis만 Docker, 앱은 호스트 실행
yarn infra:up
yarn dev:all

# 3-b. 전체 Docker 실행
docker compose up -d --build
```

### 데이터베이스 (Prisma 7)

```powershell
# 최초 1회: 로컬 PostgreSQL에 remove_dev 계정과 remove_db·remove_test·remove_shadow 생성
#   psql: infrastructure/scripts/db/create-local-databases.sql (DBeaver: *.dbeaver.sql)
#   apps/backend/.env 의 DATABASE_URL / SHADOW_DATABASE_URL / TEST_DATABASE_URL 설정
yarn db:generate          # Prisma Client 생성 (Git 미포함)
yarn db:migrate:status    # 적용 상태
yarn db:migrate           # 개발 DB에 마이그레이션 적용 (운영: yarn db:migrate:deploy)
yarn db:seed              # 가상 데모 데이터 (멱등, 운영 환경 실행 거부)
yarn db:drift             # 실제 DB ↔ schema.prisma 차이 검사
yarn test:database        # DB 통합 테스트 (remove_test 전용)
yarn db:studio            # Prisma Studio — 127.0.0.1:5555 (로컬 전용)
```

자세한 내용과 주의사항(파괴적 명령 금지, 적용된 마이그레이션 수정 금지)은 [docs/13-prisma-setup.md](docs/13-prisma-setup.md)에 있습니다.

| 확인 | URL |
|---|---|
| 서비스 홈 (시연 모드) | http://localhost:3000 — 체험하기 → 환자/치료사 데모 |
| 개발 상태 화면 | http://localhost:3000/dev/status (STEP 04에서 `/` → `/dev/status`로 이동) |
| Backend Liveness / Readiness / AI 연결 / DB | http://localhost:4000/api/v1/health/live · /health/ready · /health/ai · /health/database |
| Swagger | http://localhost:4000/api/docs |
| FastAPI (호스트 실행 시) | http://127.0.0.1:8000/health/live · /docs |

```powershell
yarn lint:frontend; yarn lint:backend; yarn typecheck
yarn test:shared; yarn test:frontend; yarn test:backend; yarn test:database; yarn test:auth; yarn test:ai
yarn build:frontend; yarn build:backend

# E2E (backend 빌드 + frontend를 NEXT_PUBLIC_API_BASE_URL=http://localhost:4100/api/v1 로 빌드한 뒤, Windows는 설치된 Edge 사용)
# → Playwright가 backend(4100, remove_test)·frontend(3100)를 띄우고 테스트 DB에 Seed한다
$env:PLAYWRIGHT_CHANNEL="msedge"; yarn workspace @remove/frontend test:e2e
```

### 인증 (STEP 05)

```powershell
# 1. apps/backend/.env 에 인증 설정 추가 (.env.example 참고) — 무작위 Secret 생성:
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"   # JWT_ACCESS_SECRET, CSRF_SECRET 각각
#    SEED_DEMO_PASSWORD=<15자 이상 데모 비밀번호>   PUBLIC_SIGNUP_ORGANIZATION_SLUG=demo-personal
# 2. 마이그레이션(비파괴) + 데모 Seed(멱등)
yarn db:migrate:deploy; yarn db:seed
# 3. 실행: backend(4000) + frontend(3000, NEXT_PUBLIC_API_BASE_URL=http://localhost:4000/api/v1)
yarn dev:backend; yarn dev:frontend
# 4. 테스트
yarn test:auth          # 인증·권한 통합 테스트 (실제 PostgreSQL remove_test)
```

- 로그인: http://localhost:3000/login — 데모 계정(가상): `patient01.demo@example.test`(환자) · `therapist.demo@example.test`(치료사) · `admin.demo@example.test`(관리자) · `therapist02.demo@example.test`(기관 A·B 겸직, 기관 전환) — 비밀번호는 `SEED_DEMO_PASSWORD` 값
- Swagger: http://localhost:4000/api/docs (Cookie 인증, 상태 변경 요청은 `X-CSRF-Token` 필요)
- 권한 확인 예: 환자로 로그인 후 `/therapist`·`/admin` 접근 → "접근 권한이 없습니다", 치료사는 담당 환자만(`/therapist/patients` 상단 실제 데이터), 관리자는 `/admin/users`에서 구성원 관리·치료사 초대(개발 환경은 초대 링크 표시)
- 문서: [21 아키텍처](docs/21-authentication-architecture.md) · [22 권한 매트릭스](docs/22-rbac-permission-matrix.md) · [23 세션](docs/23-session-management.md) · [24 API](docs/24-auth-api-specification.md) · [25 테스트 결과](docs/25-auth-security-test.md) · [26 위협 모델](docs/26-auth-threat-model.md)

| 설정 | 개발(로컬) | 운영(production) |
|---|---|---|
| `JWT_ACCESS_SECRET` · `CSRF_SECRET` | 필수(무작위 32자+, 서로 다름) | 필수 — 누락·예시 값이면 **시작 실패** |
| `AUTH_COOKIE_SECURE` | false(HTTP) | true 강제(false면 시작 실패) |
| `RATE_LIMIT_STORE` | memory(단일 인스턴스) | redis 강제 |
| `RATE_LIMIT_FAIL_MODE` | closed | closed 권장(Redis 장애 시 인증 요청 503) |
| `EXPOSE_DEV_INVITATION_TOKEN` | true 가능(이메일 미연동) | 금지(시작 실패) |
| `SWAGGER_ENABLED` | true | 기본 false |
| `TRUST_PROXY` | 0 | 리버스 프록시 홉 수 |
| `NEXT_PUBLIC_DEMO_MODE` | true(데모 체험 가능) | false 권장(실제 인증만) |
| Docker Compose | 루트 `.env`에 `JWT_ACCESS_SECRET`·`CSRF_SECRET` 필요, 요청 제한은 Redis | |

> 인증 구현은 합성 데이터 기반 포트폴리오 프로토타입 수준이며 실제 의료기관 운영 요건이나 의료기기 인증을 충족한다고 주장하지 않는다.

### 환자 관리 · 재활 (STEP 06)

```powershell
yarn db:migrate:deploy; yarn db:seed   # STEP 06 마이그레이션(비파괴) + 합성 운동 라이브러리·프로그램·일정·기록(멱등)
yarn dev:backend; yarn dev:frontend    # frontend: NEXT_PUBLIC_API_BASE_URL=http://localhost:4000/api/v1
yarn test:rehab                        # 환자 관리·재활 통합 테스트(실제 PostgreSQL remove_test, 고정 시각)
yarn workspace @remove/backend test:perf   # 합성 데이터 성능 측정(테스트 DB, 수동)
```

- 치료사 `therapist.demo`: `/therapist` 대시보드 → `/therapist/patients` → 환자 상세(평가·목표·프로그램·수행 기록·AI 분석·피드백·타임라인) → 프로그램 생성(4단계) · `/therapist/exercises` 운동 라이브러리
- 환자 `patient01.demo`: `/patient` 홈 → `/patient/exercises` 오늘의 운동 → 세션 기록 → `/patient/progress` 이행률·피드백·자기보고 · `/patient/rehab-plans`
- 관리자 `admin.demo`: `/admin/patients` 환자 등록(초대)·관리 상태·담당 배정 · `/admin/assignments` 배정 현황 (임상 기록 미노출)
- 운동 이행률은 일정 수행 비율이며 의학적 회복률이 아니다. 모든 운동·수치는 합성 데이터이며 치료 처방이 아니다.
- 문서: [27 아키텍처](docs/27-patient-management-architecture.md) · [28 도메인 모델](docs/28-rehabilitation-domain-model.md) · [29 업무 흐름](docs/29-rehabilitation-workflow.md) · [30 라이브러리·일정](docs/30-exercise-library-and-scheduling.md) · [31 API](docs/31-rehabilitation-api-specification.md) · [32 접근 정책](docs/32-patient-data-access-policy.md) · [33 AI 계약](docs/33-ai-integration-contract.md) · [34 테스트·성능](docs/34-rehabilitation-integration-test.md) · [35 결과](docs/35-step06-development-result.md)

### 비동기 AI 파이프라인 (STEP 07)

```powershell
# 전체 실행(Docker Desktop + WSL2 필요): postgres·redis·object-storage(RustFS)·ai-server·backend·worker·frontend
docker compose up -d --build
# 호스트 직접 실행(Redis·저장소는 compose로): 
docker compose -f docker-compose.yml -f docker-compose.dev-ports.yml up -d postgres redis object-storage ai-server
yarn dev:backend; yarn dev:worker; yarn dev:frontend
yarn workspace @remove/backend test:pipeline-db   # 실제 PostgreSQL: 작업 생성·Outbox·Worker 정합성·DB 제약
yarn workspace @remove/backend test:pipeline      # 실제 Redis·FastAPI·저장소 E2E (PIPELINE_* 환경변수, docs/43)
```

- `ADMIN`·`THERAPIST`: `/admin/ai-jobs`, `/therapist/ai-jobs` — AI 엔진 상태, 파이프라인 점검 작업 요청(합성 좌표 `[1,0],[0,0],[0,1]` → 90°), 상태 폴링(접수→대기→처리 중→완료/재시도/실패/취소), 취소, 결과, 합성 파일 업로드
- `PIPELINE_CHECK`는 개발·테스트 전용(`ENABLE_DEV_PIPELINE_CHECK`, production 비활성)이며 AI 추론·임상 결과가 아니다. 결과는 환자 분석 결과와 분리된 `pipeline_check_results`에 저장된다.
- 문서: [36 아키텍처](docs/36-ai-server-architecture.md) · [37 추론 계약](docs/37-ai-inference-contract.md) · [38 내부 인증](docs/38-internal-service-authentication.md) · [39 백그라운드 작업](docs/39-background-job-architecture.md) · [40 상태 머신](docs/40-analysis-job-state-machine.md) · [41 Object Storage](docs/41-object-storage-architecture.md) · [42 관측성](docs/42-ai-observability.md) · [43 통합 테스트](docs/43-step07-integration-test.md) · [44 결과](docs/44-step07-development-result.md) · [벤치마크](docs/benchmarks/step07-pipeline-benchmark.md)

### 실시간 자세 추정 (STEP 08)

```powershell
yarn setup:pose-models              # MediaPipe 모델(lite·full)·WASM·공식 테스트 자산 — SHA-256 검증 설치(Git 미포함)
yarn workspace @remove/backend test:pose          # 좌표 기록 API 통합 테스트(실제 PostgreSQL)
PLAYWRIGHT_CHANNEL=msedge yarn workspace @remove/frontend test:e2e --project=pose --project=pose-nopose   # 실제 모델 + 가짜 카메라
node apps/frontend/scripts/pose-benchmark.mjs     # 실측 벤치마크(/dev/pose, 개발 서버)
```

- 환자 `/patient/analysis/pose`, 치료사 `/therapist/patients/[id]/analysis/pose`: 동의(A 카메라·B AI 처리·C 좌표 저장, D 원본 영상 저장은 사용 안 함) → 카메라 시작 → 33개 관절 실시간 추론(Web Worker·GPU→CPU) → 좌표 기록(배치·gzip chunk).
- 원본 영상은 서버로 보내지 않는다. 좌표는 기술 데이터이며 진단·운동 정확도 평가가 아니다.
- 문서: [45 아키텍처](docs/45-pose-estimation-architecture.md) · [46 모델 관리](docs/46-mediapipe-model-management.md) · [47 좌표 계약](docs/47-pose-landmark-data-contract.md) · [48 API](docs/48-pose-session-api.md) · [49 동의·개인정보](docs/49-pose-consent-privacy.md) · [50 벤치마크](docs/50-realtime-performance-benchmark.md) · [51 품질 플래그](docs/51-pose-quality-flags.md) · [52 테스트](docs/52-step08-test-report.md) · [53 결과](docs/53-step08-development-result.md)

### 자세 측정 알고리즘 (STEP 09)

```powershell
yarn workspace @remove/backend test:pose                     # 좌표 기록 + 자세 분석 작업·검토·공개·비교(실제 PostgreSQL)
yarn workspace @remove/backend test:pipeline                 # 실제 Redis·FastAPI·RustFS E2E(자세 분석 Scenario 01~06 포함, PIPELINE_* 환경변수)
cd apps/ai-server; python -m pytest tests/unit tests/integration   # 수학 Fixture·실제 MediaPipe 좌표 테스트
python apps/ai-server/scripts/benchmark_posture.py           # 단계별 실측(NumPy 벡터화 vs Python 루프)
```

- 촬영 방향(정면·왼쪽/오른쪽 측면) 선택 → 좌표 기록 → 담당 치료사 `자세 분석 요청` → Worker → FastAPI `PostureAnalysisEngine`(저장된 chunk를 RustFS에서 검증 후 분석) → 결과(대표값=중앙값, IQR·MAD, 품질 사유, 프레임별 그래프, 대표 프레임 근거 시각화) → 치료사 검토·환자 공개 → 이전 결과 비교.
- 영상 투영 기반 기하 측정값이며 질환 진단·정상 판정·점수·처방이 아니다. 측정할 수 없는 항목은 0이 아니라 '측정 불가'.
- 문서: [54 아키텍처](docs/54-posture-analysis-architecture.md) · [55 좌표계](docs/55-posture-coordinate-system.md) · [56 알고리즘](docs/56-posture-metric-algorithms.md) · [57 품질·통계](docs/57-posture-quality-and-robust-statistics.md) · [58 촬영 프로토콜](docs/58-posture-capture-protocol.md) · [59 API](docs/59-posture-analysis-api.md) · [60 검토·비교](docs/60-posture-review-and-comparison.md) · [61 검증](docs/61-posture-algorithm-validation.md) · [62 벤치마크](docs/62-posture-performance-benchmark.md) · [63 결과](docs/63-step09-development-result.md)

### 운동 동작 분석 (STEP 10)

```powershell
yarn workspace @remove/backend test:pose                     # MOTION_ANALYSIS 작업·결과·정의·기준·검토·공개·비교(실제 PostgreSQL)
yarn workspace @remove/backend test:pipeline                 # 실제 Redis·FastAPI·RustFS E2E(운동 분석 05 포함, PIPELINE_* 환경변수)
cd apps/ai-server; python -m pytest tests                    # 각도·시계열·상태 머신·DTW·시나리오·TS/Python parity
python apps/ai-server/scripts/evaluate_smoothing.py          # 평활 방법 MAE/RMSE 비교(고정 seed)
python apps/ai-server/scripts/benchmark_exercise.py          # 100/300/1000/6000프레임·DTW 실측
```

- 환자 `/patient/analysis/exercise`, 치료사 `/therapist/patients/[id]/analysis/exercise`: 운동·측정 쪽·촬영 방향 선택(서버 카탈로그) → 측정 관절 강조·임시 각도 미리보기 → 좌표 기록 → 치료사 `동작 분석 요청` → FastAPI `exercise-motion-analysis` → 그래프 A~F·반복 목록·기준 동작 DTW 비교 → 검토·공개 → 이전 결과 비교.
- 영상 평면 2D 각도(PROJECTED_2D_ANGLE)이며 각도계 측정·정상 판정·점수·처방이 아니다. 반복 인식 기준은 엔지니어링 설정. 운동 수행 기록·재활 계획을 자동으로 바꾸지 않는다.
- 문서: [64 개요](docs/64-exercise-motion-analysis-overview.md) · [65 아키텍처](docs/65-exercise-analysis-architecture.md) · [66 관절 각도](docs/66-joint-angle-algorithm.md) · [67 시계열](docs/67-motion-time-series-processing.md) · [68 상태 머신](docs/68-repetition-state-machine.md) · [69 기준 동작·DTW](docs/69-reference-motion-and-dtw.md) · [70 API](docs/70-exercise-analysis-api.md) · [71 검증](docs/71-exercise-algorithm-evaluation.md) · [72 벤치마크](docs/72-exercise-performance-benchmark.md) · [73 결과](docs/73-step10-development-result.md)

### 운동 종류 분류 모델 (STEP 11)

```bash
cd apps/ai-server
python -m pip install -r requirements.txt -r requirements-dev.txt -r requirements-train.txt     # CPU PyTorch·scikit-learn(학습 전용)
python -m training.exercise_classification.cli dataset:generate-synthetic --version syn-v0.1.0 --seed 20270110 --participants 40 --recordings-per-class 2
python -m training.exercise_classification.cli dataset:split --version syn-v0.1.0 --seed 20270111
python -m training.exercise_classification.cli model:run-experiments --config training/exercise_classification/configs/experiments.yaml
python -m training.exercise_classification.cli model:verify --model-id exercise-classifier-syn-v0.1.0
python -m pytest tests/ml                                                                     # Feature·Split·Leakage·지표·레지스트리·(PyTorch 설치 시) 학습 Smoke·실제 가중치 추론
```

- 서빙: `requirements-ml-inference.txt`(CPU PyTorch) 설치 + `AI_EXERCISE_CLASSIFICATION_MODEL_ID` 지정. 지정하지 않으면 `MODEL_UNAVAILABLE`(랜덤 가중치 대체 없음). 현재 모델은 Synthetic 전용 **EXPERIMENTAL**이라 개발·테스트에서 `AI_EXERCISE_CLASSIFICATION_ALLOW_EXPERIMENTAL=true`일 때만 로드된다.
- 화면: 환자 `/patient/analysis/exercise-recognition`, 치료사 `/therapist/patients/[id]/analysis/exercise-recognition`(분류 요청·확인·STEP 10 연동·검토·공개), 관리자 `/admin/models`(실제 평가 산출물), 개발용 수집 `/admin/developer/dataset-capture`(`NEXT_PUBLIC_ENABLE_DEV_DATASET_CAPTURE=1`).
- 결과(Synthetic Test): Random Forest Macro F1 0.918 > 1D CNN 0.829 > LSTM 0.800 — 실제 사람 운동 분류 성능 아님.
- 문서: [74 개요](docs/74-step11-overview.md) · [75 아키텍처](docs/75-exercise-classification-architecture.md) · [76 데이터셋](docs/76-training-dataset-design.md) · [77 Feature](docs/77-feature-engineering.md) · [78 LSTM·CNN](docs/78-pytorch-lstm-model.md) · [79 학습](docs/79-model-training-pipeline.md) · [80 평가](docs/80-model-evaluation-and-experiments.md) · [81 레지스트리·서빙](docs/81-model-registry-and-serving.md) · [82 API](docs/82-exercise-classification-api.md) · [83 벤치마크](docs/83-model-benchmark.md) · [84 결과](docs/84-step11-development-result.md) · [Model Card](docs/model-cards/exercise-classifier-syn-v0.1.0.md)

### 보행 분석 (STEP 12)

```bash
cd apps/ai-server
python -m pytest tests/unit/test_gait_math_fixtures.py tests/unit/test_gait_signals.py tests/integration/test_gait_engine.py tests/integration/test_gait_api.py
python scripts/gait_evaluate.py --out ../../docs/assets/step12/evaluation      # Synthetic 평가(방법 A~D·필터 비교)
python scripts/gait_benchmark.py --out ../../docs/assets/step12/benchmark-gait.json
python scripts/export_gait_fixtures.py --check                                  # 계약 Fixture·파이프라인 입력 재현성
```

- 화면: 환자 `/patient/gait`, 치료사 `/therapist/gait` → `/therapist/patients/[id]/analysis/gait`. 흐름은 다음과 같다.
  1. 측면·진행 방향·보행 모드를 선택하고 발 추적 상태를 확인한다.
  2. 30 FPS로 좌표를 기록한다(영상 전송 없음).
  3. 치료사가 `보행 분석 요청`을 누르면 FastAPI `gait-analysis`가 분석한다.
  4. 결과: 그래프 8종·이벤트 Timeline·주기·좌우 비교·이전 결과 비교. 검토 후 공개한다.
  - 시연 모드 화면(STEP 04)은 그대로다.
- 엔진: 신체 상대 발 좌표(Zeni 2008 방식을 MediaPipe 골반 중심으로 변형)와 Autocorrelation·FFT 주기 추정으로 IC/FO **Proxy** 이벤트를 찾는다. 발별 상태 머신, Step·Stride·Cadence·Stance/Swing Proxy, 101점 시간 정규화, 좌우 Symmetry Index를 계산한다.
- 측정 범위: 진단·낙상 위험·정상 판정·점수 없음. cm·m/s는 공간 보정이 없어 비활성. 실제 관측 FPS가 12 미만이면 검출하지 않는다.
- Synthetic 평가(40개, 엔진 방식 D): Precision 0.992 · Recall 0.969 · F1 0.980(IC Proxy는 실제 접지보다 중앙 −53 ms). **실제 사람 보행 정확도가 아니다.**
- 문서: [85 개요](docs/85-step12-overview.md) · [86 아키텍처](docs/86-gait-analysis-architecture.md) · [87 촬영 프로토콜](docs/87-gait-capture-protocol.md) · [88 이벤트 검출](docs/88-gait-event-detection-algorithm.md) · [89 Signal 처리](docs/89-gait-signal-processing.md) · [90 주기·좌우 비교](docs/90-gait-cycle-and-symmetry.md) · [91 API](docs/91-gait-analysis-api.md) · [92 평가](docs/92-gait-evaluation.md) · [93 벤치마크](docs/93-gait-benchmark.md) · [94 결과](docs/94-step12-development-result.md)

### 실시간 운동 분석 (STEP 13)

```bash
yarn test:shared                                         # 스트리밍 엔진·이벤트 검증기 단위 테스트
yarn workspace @remove/backend test:live                 # 실제 Socket.IO 통합(로컬: LIVE_STORE=memory, 다중 인스턴스는 REDIS_TEST_URL 있을 때)
yarn workspace @remove/backend test:live-load            # 부하·메모리 측정(자동화 클라이언트) → docs/assets/step13/load
yarn workspace @remove/backend live:replay --synthetic 5 # 스트림 재생 도구
```

- 흐름:
  1. 운동 동작 분석 화면에서 동의 E(실시간 원격 분석)를 하고 "실시간 분석 켜기"를 누른 뒤 기록한다.
  2. 브라우저 MediaPipe 좌표(숫자)가 일회용 Ticket 인증 WebSocket(`/live-analysis`)으로 전송된다.
  3. 서버 TypeScript 엔진이 각도·EMA·각속도·반복 상태 머신·품질·피드백을 실시간 잠정 계산한다.
  4. 담당 치료사는 동의 F가 있을 때만 `/therapist/patients/[id]/live`에서 Metric을 본다(원본 좌표 없음).
  5. 기록이 끝나면 기존 STEP 10 확정 분석으로 연결한다(멱등).
- 보안:
  - Ticket은 30초·1회 사용이고 URL·로그에 남기지 않는다.
  - Origin 허용 목록, WebSocket만 사용, production은 WSS.
  - 권한은 DB 재검증·PatientAccessPolicy·동의로 판단하고 Payload의 role 값은 쓰지 않는다. ADMIN은 임상 접근 불가.
  - 로그아웃·동의 철회·담당 종료 시 즉시 회수한다.
- 분산: Redis 저장소(Lua 원자 연산), Writer Lease·세대 Fencing, `@socket.io/redis-adapter`, Pub/Sub 회수 신호. 프레임은 DB에 저장하지 않는다.
- 범위: 진단·처방·자동 강도 조절·위험 예측·정확도 점수 없음. 응급 감시 기능이 아니며 치료사 연결은 의료 감독이 아니다.
- 로컬 부하 측정(자동화 클라이언트, 동일 프로세스, memory 저장소): 1~100 클라이언트 모두 오류 0, ACK p95 ≤ 7.3 ms. 실제 사용자 수·production 성능이 아니다.
- 문서: [95 개요](docs/95-step13-overview.md) · [96 아키텍처](docs/96-realtime-analysis-architecture.md) · [97 이벤트 계약](docs/97-websocket-event-contract.md) · [98 인증·권한](docs/98-websocket-authentication.md) · [99 스트리밍 엔진](docs/99-streaming-analysis-engine.md) · [100 Redis 분산 세션](docs/100-redis-distributed-session.md) · [101 재연결·Backpressure](docs/101-reconnection-and-backpressure.md) · [102 API·화면·테스트](docs/102-live-analysis-api.md) · [103 성능](docs/103-realtime-performance-benchmark.md) · [104 결과](docs/104-step13-development-result.md)

### 상담 음성 전사 (STEP 14)

```bash
yarn setup:stt-models                                   # whisper-small(공식 HF 고정 Revision·SHA-256 검증, Git 미포함)
pip install -r apps/ai-server/requirements-stt.txt      # faster-whisper·CTranslate2·PyAV(선택 설치 — 없으면 TRANSCRIPTION 엔진만 비활성)
yarn workspace @remove/backend test:consultation        # 상담·녹음·전사 API 통합 테스트
cd apps/ai-server && python scripts/stt_evaluate.py --configs default,novad,prompt   # CER/WER·중요 표현·무음·RTF 평가
```

- 흐름:
  1. 환자가 설정 화면에서 음성 동의 4종(녹음·AI 전사·음성 보관·전사 보관, A–F와 별개)을 한다.
  2. 담당 치료사가 참여자 확인 후 브라우저에서 녹음한다(일시정지·재개, 실제 입력 파형).
  3. 사전 서명 업로드 → 서버 검증(크기·SHA-256·magic bytes, FastAPI에서 PyAV 컨테이너·코덱·영상 스트림 검사).
  4. TRANSCRIPTION 작업(별도 speech Queue) → FastAPI faster-whisper(CPU int8, task=transcribe) → 세그먼트·단어 Timestamp·품질 Flag·중요 표현 표시.
  5. 치료사가 원본 음성을 들으며 수정(Revision, 낙관적 동시성)·화자 지정 후 확정. 확정본만 STEP 15 입력 Contract로 내보낸다.
- 원칙: 우리 서버에서만 추론(외부 STT API 없음), 음성 바이트는 DB에 없음, 로그·Metric에 내용 없음, ADMIN은 재생·열람 불가, Raw 전사 불변(DB 트리거), 미검토 전사는 초안.
- Whisper는 OpenAI의 사전 학습 모델이다(이 프로젝트에서 학습하지 않음, STEP 11 자체 학습 모델과 구분).
- 평가(생성 음성 TTS 1명, test 28문장, CPU int8): whisper-small CER 0.101(용어 Prompt 0.071), base 0.113, tiny 0.193. RTF small 0.62 / base 0.21 / tiny 0.27. **실제 사람·환자 음성 성능이 아니다.**
- 문서: [105 개요](docs/105-step14-overview.md) · [106 아키텍처](docs/106-speech-to-text-architecture.md) · [107 녹음·동의](docs/107-audio-recording-and-consent.md) · [108 모델 Registry](docs/108-whisper-model-registry.md) · [109 전처리·VAD](docs/109-audio-preprocessing-and-vad.md) · [110 전사 워크플로](docs/110-transcription-workflow.md) · [111 API·데이터](docs/111-stt-api-and-data-model.md) · [112 평가](docs/112-stt-evaluation.md) · [113 성능](docs/113-stt-performance-benchmark.md) · [114 결과](docs/114-step14-development-result.md)

### 재활 지식 검색과 근거 기반 답변 (STEP 16)

```bash
apps/ai-server/.venv/Scripts/python.exe -m pip install -r apps/ai-server/requirements-rag.txt   # torch CPU·sentence-transformers·langchain-core
corepack yarn setup:rag-models          # 고정 Revision·SHA-256, 약 980 MB
corepack yarn db:migrate:deploy         # pgvector·pg_trgm, 비파괴
# .env: AI_RAG_ENABLED=true (AI 서버), KNOWLEDGE_ENABLED=true (backend·worker). 답변에는 STEP 15의 Ollama가 필요하다
```

- 흐름: 문서 등록 → 본문 추출·조각 나누기·임베딩(BullMQ) → 사람이 본문 검토 후 공개 → 벡터 + 단어 검색 → RRF → Cross-Encoder 재정렬 → 로컬 LLM 답변 → 문장마다 인용을 원문과 대조 → 통과한 문장만 표시.
- 권한: 기관·공개 상태·철회 조건을 SQL에서 건다. 다른 기관 문서는 검색 후보에 들어오지 않는다. 철회하면 이미 만든 답변의 인용도 열리지 않는다.
- 근거가 부족하면 답하지 않는다. 문서끼리 숫자가 다르면 고르지 않고 둘 다 보여 준다.
- 외부 LLM·임베딩 API를 쓰지 않고, 실행 중 모델 저장소에 접속하지 않는다. 답변을 치료 일지에 넣지 않는다.
- 범위: 치료사 전용. 진단·처방·환자별 운동 추천에는 답하지 않는다. 개발용 합성 문서와 질문으로만 평가했고 재활 전문가의 검증을 받지 않았다.

평가 결과(합성 문서 27개와 질문, 실제 모델·실제 pgvector, 개발 PC CPU):

| 항목 | 결과 |
|---|---|
| 검색 test 54문항 | MRR: 단어 0.871, 벡터 0.960, 벡터+단어 0.938, **재정렬 1.000** |
| 답변 1차 test 64문항 | Fact F1 0.934 → 서버 검증 후 0.843. 검증이 맞는 문장까지 버려 규칙을 고쳤다 |
| 답변 2차 test 28문항(새로 고정) | Fact F1 0.953, 답이 없는 질문 4개에 모두 답하지 않음 |
| 속도 | 검색 p95 0.71초, 답변 22~29초(대부분 LLM 생성) |

문항이 적고 문서와 질문을 같은 과정에서 만들었으므로 실제 자료의 성능으로 볼 수 없다. 방법과 실패 사례는 [135 평가](docs/135-step16-evaluation.md)에 있다.

![조건별 Fact F1](docs/assets/step16/evaluation/10-fact-f1.png)

| 구조 | 인용 원문 확인 |
|---|---|
| ![구조](docs/assets/step16/diagrams/01-architecture.png) | ![인용 원문](docs/assets/step16/screenshots/step16-07-citation.png) |

- 문서: [126 요구사항](docs/126-step16-requirements.md) · [127 구조](docs/127-step16-rag-architecture.md) · [128 문서 처리](docs/128-step16-document-processing.md) · [129 임베딩](docs/129-step16-embedding-model.md) · [130 벡터 DB](docs/130-step16-vector-database.md) · [131 검색](docs/131-step16-hybrid-retrieval.md) · [132 답변 생성](docs/132-step16-grounded-generation.md) · [133 보안](docs/133-step16-security-and-privacy.md) · [134 API](docs/134-step16-api.md) · [135 평가](docs/135-step16-evaluation.md) · [136 성능](docs/136-step16-performance.md) · [137 결과](docs/137-step16-development-result.md)

### 업무용 AI Copilot (STEP 17)

```bash
apps/ai-server/.venv/Scripts/python.exe -m pip install -r apps/ai-server/requirements-agent.txt   # langgraph·PostgreSQL Checkpointer
corepack yarn db:migrate:deploy         # 비파괴
apps/ai-server/.venv/Scripts/python.exe apps/ai-server/scripts/setup_agent_checkpoint.py          # Checkpoint 테이블과 최소 권한 계정
# .env 설정은 docs/151 참고. 상담·치료 일지 정리에는 STEP 15의 Ollama가 필요하다
```

- 흐름: 요청 → 의도 분류(규칙, 애매하면 로컬 LLM) → 계획 검사 → 전문 Agent가 기록 조회(최대 3개 동시) → 근거 합치기 → 문장마다 근거 확인 → 초안 → **치료사 승인** → 확정.
- 권한: AI 서버는 환자 기록 DB에 접속하지 않는다. 조회할 때마다 NestJS가 로그인, 담당 관계, 동의, 계획을 다시 확인한다.
- 숫자: 측정값과 변화량은 서버가 계산하고 문장도 서버가 쓴다. LLM은 상담 전사와 치료 일지 문장을 정리할 때만 쓴다.
- 중단과 복구: 진행 상태를 PostgreSQL에 저장한다. 서버가 죽거나 검토가 오래 걸려도 멈춘 곳에서 이어 간다.
- 하지 않는 것: 진단, 처방, 운동 추천, 기록 수정, 환자에게 공개, 외부 LLM API 호출.

최종 평가(실제 로컬 Qwen3 4B, 합성 요청 21건, 한 번 실행):

| 구조 | 업무 성공률 | 사실 F1 | 한 건 시간(중앙값) |
|---|---:|---:|---:|
| LLM 한 번 호출 | 42.9% | 0.710 | 19.9초 |
| 단일 Agent(Native Tool Calling) | 52.4% | 0.682 | 72.9초 |
| 고정 Workflow(LLM 없음) | **95.2%** | **0.978** | 0.001초 |
| Multi-Agent(채택) | 90.5% | 0.930 | 0.04초(LLM을 쓰면 7.7~37.6초) |

- **고정 Workflow가 한 건 더 맞고 더 빨랐다.** 그래서 할 일이 정해진 요청은 LLM 없이 처리하고, 규칙이 모르는 요청과 상담·일지 문장 정리에만 LLM을 쓴다.
- 규칙이 모르는 요청만 LLM에 물으면 의도 분류 정확도가 92.9%에서 96.4%로 올랐다(56건).
- 시간은 메모리 위에서 Graph만 돌린 값이다. 전체 서버를 거치면 LLM 없는 요청은 1.3~1.7초, 상담 준비는 36.4초 걸린다.
- 규칙과 평가 요청을 같은 도구로 만들어 규칙을 쓰는 구조에 유리하다. 전문가 검증은 받지 않았다.

| 구조 | 실제 LangGraph Graph |
|---|---|
| ![구조](docs/assets/step17/diagrams/01-architecture.png) | ![Graph](docs/assets/step17/diagrams/02-langgraph.png) |

- 문서: [140 요구사항](docs/140-step17-requirements.md) · [141 구조](docs/141-step17-agent-architecture.md) · [142 실행 흐름](docs/142-step17-langgraph-workflow.md) · [143 조회 도구](docs/143-step17-agent-tools.md) · [144 근거 확인](docs/144-step17-evidence-validation.md) · [145 Checkpoint](docs/145-step17-memory-checkpointing.md) · [146 치료사 검토](docs/146-step17-human-in-the-loop.md) · [147 보안](docs/147-step17-security-privacy.md) · [148 API](docs/148-step17-api-contract.md) · [149 평가](docs/149-step17-agent-evaluation.md) · [150 성능](docs/150-step17-performance.md) · [151 결과](docs/151-step17-development-result.md)

### 기록 통계 (STEP 18)

- 치료사, 환자, 관리자 화면이 저장된 확정 기록을 기간별로 집계한다. 화면을 열어도 AI 추론은 실행하지 않는다.
- 촬영 조건이나 알고리즘이 다르면 섞지 않고, 값이 없으면 0이 아니라 빈 곳으로 둔다. 종합 점수나 좋아짐·나빠짐 표시는 없다.
- 결과 10만 건에서 가장 느린 화면의 p95는 109ms다(개발 PC, 한 명). 새 색인이나 캐시 없이 기존 SQL의 병목을 고쳤다.
- 문서: [152 구조](docs/152-step18-analytics-architecture.md) · [153 화면·API](docs/153-step18-dashboards-api.md) · [154 계산](docs/154-step18-statistics.md) · [155 성능](docs/155-step18-performance.md) · [156 결과](docs/156-step18-development-result.md)

![기록 통계](docs/assets/step18/screenshots/step18-03-posture.png)

### PDF 리포트 (STEP 19)

```bash
corepack yarn db:migrate:deploy
corepack yarn dev:all        # 웹, API, AI
corepack yarn dev:worker     # PDF를 만드는 Worker. Edge나 Chrome이 필요하다
```

- 흐름: 확정 기록을 스냅샷으로 고정 → 초안 → **치료사 승인** → Worker가 PDF 생성 → 다시 열어 확인 → 비공개 저장 → 치료사가 공개하면 환자가 받음.
- 승인한 내용은 고칠 수 없다(DB 트리거). 받을 때마다 권한, 동의, 파일 해시를 다시 확인한다.
- PDF 표를 입력값에서 따로 계산한 정답과 대조해 숫자 63/63, 단위 63/63, 건수 30/30이 맞았다(합성 문서 9개).
- 5쪽 문서를 만드는 데 0.5초, 승인부터 완료까지 1.6초 걸린다(개발 PC, 중앙값).
- 진단서나 공식 의무기록이 아니다. 전자서명과 법적 효력이 없다.
- 샘플(가상 기록): [종합](docs/assets/step19/sample-reports/remove-demo-comprehensive-report.pdf) · [자세](docs/assets/step19/sample-reports/remove-demo-posture-report.pdf) · [운동 동작](docs/assets/step19/sample-reports/remove-demo-motion-report.pdf) · [보행](docs/assets/step19/sample-reports/remove-demo-gait-report.pdf) · [상담 기록](docs/assets/step19/sample-reports/remove-demo-consultation-report.pdf)
- 문서: [157 구조](docs/157-step19-report-architecture.md) · [158 PDF](docs/158-step19-pdf-rendering.md) · [159 보안·API](docs/159-step19-security-api.md) · [160 정확성·성능](docs/160-step19-evaluation-benchmark.md) · [161 결과](docs/161-step19-development-result.md)

| 검토 화면 | 완성된 리포트 |
|---|---|
| ![검토](docs/assets/step19/screenshots/step19-03-review-top.png) | ![완성](docs/assets/step19/screenshots/step19-04-ready-top.png) |

### 프론트엔드 (STEP 04)

- 구조·상태 관리·Demo Repository: [docs/17](docs/17-frontend-architecture.md) · 화면 목록·구현 상태: [docs/18](docs/18-ui-screen-specification.md) · 이미지 자산: [docs/19](docs/19-image-assets.md) · 검증 결과·스크린샷: [docs/20](docs/20-frontend-verification.md)
- 환자·치료사·관리자 화면은 **가상 데이터만 쓰는 시연 모드**다. 데모 역할 선택은 인증이 아니며 서버 데이터에 접근하지 않는다. 공개 배포에서 끄려면 `NEXT_PUBLIC_DEMO_MODE=false`.
- 폰트: Pretendard Variable (SIL OFL-1.1) 로컬 번들. 실사 사진은 아직 없으며 선 그림 일러스트로 대체 표시한다.

---

## 설계 문서

| # | 문서 | 내용 |
|---|---|---|
| 01 | [프로젝트 개요](docs/01-project-overview.md) | 서비스 개요, 문제 정의, 목표, 타깃, 차별점, MVP |
| 02 | [기능 요구사항](docs/02-functional-requirements.md) | 역할별 기능, 기능 요구사항, 비기능 요구사항, 인수 조건 |
| 03 | [시스템 아키텍처](docs/03-system-architecture.md) | 컴포넌트 책임, 통신, 배포 구조 |
| 04 | [AI 엔지니어링 계획](docs/04-ai-engineering-plan.md) | AI 파이프라인, 알고리즘, 모델 학습, RAG, LangGraph |
| 05 | [데이터베이스 설계](docs/05-database-design.md) | 엔티티 24종, ERD, 접근 범위, 보관 정책 |
| 06 | [API 명세](docs/06-api-specification.md) | REST, Socket.IO, AI 내부 API |
| 07 | [디자인 시스템](docs/07-design-system.md) | 브랜드, 토큰, 컴포넌트, 역할별 UX, 페이지 구성 |
| 08 | [보안 및 개인정보](docs/08-security-privacy.md) | 인증·인가, 민감정보, 보관·삭제, AI 안전성 |
| 09 | [AI 성능 평가](docs/09-ai-evaluation.md) | 지표, 데이터셋, 실험 설계, 오류 분석 |
| 10 | [개발 로드맵](docs/10-development-roadmap.md) | 22단계 계획, 선행 조건, 완료 기준 |
| 11 | [사용자 플로우](docs/11-user-flow.md) | 환자·치료사·관리자·AI 승인 흐름 |
| 12 | [개발 환경](docs/12-development-environment.md) | 버전, 실행·테스트 방법, 포트, 환경변수, 검증 상태 |
| 13 | [Prisma 설정](docs/13-prisma-setup.md) | Prisma 7 버전·설정, 마이그레이션·Seed, 개발/테스트 DB 구분, 트러블슈팅 |
| 14 | [ERD](docs/14-erd.md) | 전체·도메인별 Mermaid ERD, 관계 검토 |
| 15 | [AI 데이터 계약](docs/15-ai-data-contract.md) | PoseFrame·분석 결과·STT·SOAP 계약, 좌표계·단위·검증 |
| 16 | [데이터 거버넌스](docs/16-data-governance.md) | 기관 격리, 동의, 파일·로그·삭제 정책, 실제 데이터 사용 제한 |
| 17 | [프론트엔드 아키텍처](docs/17-frontend-architecture.md) | 폴더·Route Group, 컴포넌트 계층, 상태 관리, Demo Repository, API 연결 계획 |
| 18 | [UI 화면 명세](docs/18-ui-screen-specification.md) | 전체 페이지·구현 상태, 사용자별 내비게이션, 핵심 AI 화면 데이터 구조 |
| 19 | [이미지 자산](docs/19-image-assets.md) | 사용 자산·라이선스, 필요한 실사 이미지 목록·규격 |
| 20 | [프론트엔드 검증](docs/20-frontend-verification.md) | 테스트·빌드·반응형·대비 검수 결과, 발견·해결한 문제 |
| 21 | [인증 아키텍처](docs/21-authentication-architecture.md) | 구조·시퀀스·세션 ERD·비밀번호·Cookie/CSRF·요청 제한·감사 로그·AI 연동 구조 |
| 22 | [RBAC 권한 매트릭스](docs/22-rbac-permission-matrix.md) | 역할·API·화면 권한, 데모 계정 |
| 23 | [세션 관리](docs/23-session-management.md) | 세션 검증·Refresh Rotation·종료 경로·프론트엔드 처리 |
| 24 | [인증 API 명세](docs/24-auth-api-specification.md) | 엔드포인트·오류 코드·응답 형식 |
| 25 | [인증 보안 테스트](docs/25-auth-security-test.md) | 테스트 케이스와 실제 실행 결과 |
| 26 | [인증 위협 모델](docs/26-auth-threat-model.md) | Broken Access Control·IDOR·CSRF·Replay 등 대응과 남은 위험 |
| 27 | [환자 관리 아키텍처](docs/27-patient-management-architecture.md) | 모듈·계층·관계 ERD·쓰기 흐름·프론트엔드 구조 |
| 28 | [재활 도메인 모델](docs/28-rehabilitation-domain-model.md) | 모델 재사용 결정·ERD·무결성 장치·인덱스·마이그레이션 영향 |
| 29 | [재활 업무 흐름](docs/29-rehabilitation-workflow.md) | 상태 전이·버전·세션·멱등성·낙관적 잠금·트랜잭션 경계 |
| 30 | [운동 라이브러리·일정](docs/30-exercise-library-and-scheduling.md) | 콘텐츠 버전·일정 생성/갱신·시간대·이행률 공식 |
| 31 | [재활 API 명세](docs/31-rehabilitation-api-specification.md) | 엔드포인트·권한·오류 코드 |
| 32 | [환자 데이터 접근 정책](docs/32-patient-data-access-policy.md) | 역할별 범위·ID 변조 방어·동의·감사 로그 |
| 33 | [AI 연동 계약](docs/33-ai-integration-contract.md) | AnalysisContext·결과 계약·검토 상태·STEP 07 요구사항 |
| 34 | [재활 통합 테스트](docs/34-rehabilitation-integration-test.md) | 테스트 구성·실행 결과·성능 측정 |
| 35 | [STEP 06 결과](docs/35-step06-development-result.md) | 구현 범위·실제 발견 문제·제한사항 |
| 06.5 | [통합 점검](docs/step06-5-integration-audit.md) · [기능 매트릭스](docs/step06-5-feature-matrix.md) · [Backlog](docs/development-backlog.md) | STEP 01~06 점검·수정·STEP 07 준비 상태 |
| 36 | [AI Server 아키텍처](docs/36-ai-server-architecture.md) | FastAPI 구조·엔진 인터페이스·레지스트리·책임 분리 |
| 37 | [AI 추론 계약](docs/37-ai-inference-contract.md) | Worker↔FastAPI 요청·응답·오류·capabilities |
| 38 | [내부 서비스 인증](docs/38-internal-service-authentication.md) | Bearer 내부 Token·fail-closed·검증 |
| 39 | [백그라운드 작업 아키텍처](docs/39-background-job-architecture.md) | Outbox·BullMQ·Worker·Idempotency·재시도·취소·복구 |
| 40 | [작업 상태 머신](docs/40-analysis-job-state-machine.md) | 상태·전이·데이터 모델·마이그레이션 |
| 41 | [Object Storage](docs/41-object-storage-architecture.md) | 업로드 검증·접근 제어·정리·S3 전환 |
| 42 | [관측성](docs/42-ai-observability.md) | 구조화 로그·Request ID·Prometheus 지표 |
| 43 | [STEP 07 통합 테스트](docs/43-step07-integration-test.md) | 테스트 구성·실행 결과·장애 시나리오 |
| 44 | [STEP 07 결과](docs/44-step07-development-result.md) | 구현 범위·발견 문제·제한사항·STEP 08 준비 |
| 45~51 | [Pose 아키텍처](docs/45-pose-estimation-architecture.md) · [모델 관리](docs/46-mediapipe-model-management.md) · [좌표 계약](docs/47-pose-landmark-data-contract.md) · [세션 API](docs/48-pose-session-api.md) · [동의·개인정보](docs/49-pose-consent-privacy.md) · [벤치마크](docs/50-realtime-performance-benchmark.md) · [품질 플래그](docs/51-pose-quality-flags.md) | STEP 08 실시간 자세 추정 |
| 52 | [STEP 08 테스트](docs/52-step08-test-report.md) | 단위·통합·실제 모델 E2E·차단 항목 |
| 53 | [STEP 08 결과](docs/53-step08-development-result.md) | 최종 보고(17개 항목) |
| 54~62 | [아키텍처](docs/54-posture-analysis-architecture.md) · [좌표계](docs/55-posture-coordinate-system.md) · [알고리즘](docs/56-posture-metric-algorithms.md) · [품질·통계](docs/57-posture-quality-and-robust-statistics.md) · [촬영 프로토콜](docs/58-posture-capture-protocol.md) · [API](docs/59-posture-analysis-api.md) · [검토·비교](docs/60-posture-review-and-comparison.md) · [검증](docs/61-posture-algorithm-validation.md) · [벤치마크](docs/62-posture-performance-benchmark.md) | STEP 09 자세 측정 |
| 63 | [STEP 09 결과](docs/63-step09-development-result.md) | 최종 보고(20개 항목) |
| 64~72 | [개요](docs/64-exercise-motion-analysis-overview.md) · [아키텍처](docs/65-exercise-analysis-architecture.md) · [관절 각도](docs/66-joint-angle-algorithm.md) · [시계열](docs/67-motion-time-series-processing.md) · [상태 머신](docs/68-repetition-state-machine.md) · [기준 동작·DTW](docs/69-reference-motion-and-dtw.md) · [API](docs/70-exercise-analysis-api.md) · [검증](docs/71-exercise-algorithm-evaluation.md) · [벤치마크](docs/72-exercise-performance-benchmark.md) | STEP 10 운동 동작 분석 |
| 73 | [STEP 10 결과](docs/73-step10-development-result.md) | 최종 보고(28개 항목) |
| 74~83 | [개요](docs/74-step11-overview.md) · [아키텍처](docs/75-exercise-classification-architecture.md) · [데이터셋](docs/76-training-dataset-design.md) · [Feature](docs/77-feature-engineering.md) · [LSTM·CNN](docs/78-pytorch-lstm-model.md) · [학습](docs/79-model-training-pipeline.md) · [평가](docs/80-model-evaluation-and-experiments.md) · [레지스트리·서빙](docs/81-model-registry-and-serving.md) · [API](docs/82-exercise-classification-api.md) · [벤치마크](docs/83-model-benchmark.md) | STEP 11 운동 분류 모델 |
| 84 | [STEP 11 결과](docs/84-step11-development-result.md) · [Model Card](docs/model-cards/exercise-classifier-syn-v0.1.0.md) | 최종 보고(42개 항목) |
| 85~93 | [개요](docs/85-step12-overview.md) · [아키텍처](docs/86-gait-analysis-architecture.md) · [촬영 프로토콜](docs/87-gait-capture-protocol.md) · [이벤트 검출](docs/88-gait-event-detection-algorithm.md) · [Signal 처리](docs/89-gait-signal-processing.md) · [주기·좌우 비교](docs/90-gait-cycle-and-symmetry.md) · [API](docs/91-gait-analysis-api.md) · [평가](docs/92-gait-evaluation.md) · [벤치마크](docs/93-gait-benchmark.md) | STEP 12 보행 분석 |
| 94 | [STEP 12 결과](docs/94-step12-development-result.md) | 최종 보고(39개 항목) |
| 95~103 | [개요](docs/95-step13-overview.md) · [아키텍처](docs/96-realtime-analysis-architecture.md) · [이벤트 계약](docs/97-websocket-event-contract.md) · [인증·권한](docs/98-websocket-authentication.md) · [스트리밍 엔진](docs/99-streaming-analysis-engine.md) · [Redis 분산 세션](docs/100-redis-distributed-session.md) · [재연결·Backpressure](docs/101-reconnection-and-backpressure.md) · [API·화면·테스트](docs/102-live-analysis-api.md) · [성능](docs/103-realtime-performance-benchmark.md) | STEP 13 실시간 운동 분석 |
| 104 | [STEP 13 결과](docs/104-step13-development-result.md) | 최종 보고(45개 항목) |
| 105~113 | [개요](docs/105-step14-overview.md) · [아키텍처](docs/106-speech-to-text-architecture.md) · [녹음·동의](docs/107-audio-recording-and-consent.md) · [모델 Registry](docs/108-whisper-model-registry.md) · [전처리·VAD](docs/109-audio-preprocessing-and-vad.md) · [전사 워크플로](docs/110-transcription-workflow.md) · [API·데이터](docs/111-stt-api-and-data-model.md) · [평가](docs/112-stt-evaluation.md) · [성능](docs/113-stt-performance-benchmark.md) | STEP 14 상담 음성 전사 |
| 114 | [STEP 14 결과](docs/114-step14-development-result.md) | 최종 보고(45개 항목) |
| 115~125 | [개요](docs/115-step15-overview.md) · [아키텍처](docs/116-llm-generation-architecture.md) · [Provider·모델](docs/117-llm-provider-and-model-registry.md) · [Prompt](docs/118-prompt-engineering.md) · [출력·SOAP](docs/119-structured-output-and-soap-schema.md) · [근거 검증](docs/120-evidence-validation.md) · [안전·검토](docs/121-llm-safety-and-human-review.md) · [평가](docs/122-llm-evaluation.md) · [성능](docs/123-llm-performance-benchmark.md) · [결과](docs/124-step15-development-result.md) · [지시·수행 수정](docs/125-instruction-vs-performed-fix.md) | STEP 15 AI 치료 일지 초안 |
| 124 | [STEP 15 결과](docs/124-step15-development-result.md) | 최종 보고(49개 항목) |
| 126~136 | [요구사항](docs/126-step16-requirements.md) · [구조](docs/127-step16-rag-architecture.md) · [평가](docs/135-step16-evaluation.md) · [성능](docs/136-step16-performance.md) | STEP 16 지식 검색과 근거 기반 답변 |
| 137 | [STEP 16 결과](docs/137-step16-development-result.md) | 최종 보고(63개 항목) |
| 138 | [신체 부위 검증 실험](docs/138-step15-body-part-experiment.md) | STEP 15 후속 실험(서비스 코드와 분리) |
| 140~150 | [요구사항](docs/140-step17-requirements.md) · [구조](docs/141-step17-agent-architecture.md) · [실행 흐름](docs/142-step17-langgraph-workflow.md) · [평가](docs/149-step17-agent-evaluation.md) · [성능](docs/150-step17-performance.md) | STEP 17 업무용 AI Copilot |
| 151 | [STEP 17 결과](docs/151-step17-development-result.md) | 최종 보고(62개 항목) |
| 152~156 | [구조](docs/152-step18-analytics-architecture.md) · [계산](docs/154-step18-statistics.md) · [성능](docs/155-step18-performance.md) · [결과](docs/156-step18-development-result.md) | STEP 18 기록 통계 |
| 157~161 | [구조](docs/157-step19-report-architecture.md) · [PDF](docs/158-step19-pdf-rendering.md) · [보안·API](docs/159-step19-security-api.md) · [평가](docs/160-step19-evaluation-benchmark.md) · [결과](docs/161-step19-development-result.md) | STEP 19 PDF 리포트 |
| 162~166 | [평가 도구](docs/162-step20-evaluation-framework.md) · [정확도](docs/163-step20-accuracy-results.md) · [속도와 부하](docs/164-step20-performance-results.md) · [실험 기록·모델 교체·모니터링](docs/165-step20-mlops.md) · [STEP 21 준비](docs/166-step20-step21-security-readiness.md) | STEP 20 AI 평가와 성능 개선 |
| 167 | [STEP 20 결과](docs/167-step20-development-result.md) | 최종 보고(68개 항목) |

---

## 면책

이 프로젝트는 개인 포트폴리오 및 연구 목적이다. 의료기기 인증, 임상 검증, 규제 적합성 평가를 받지 않았으며 실제 진료나 의료기관 운영에 사용할 수 없다. 화면에 표시되는 모든 값은 참고용 측정값이며 진단 결과가 아니다.
