# RE:MOVE (리무브)

> **다시 움직이는 일상, AI로 연결하다.**
> *Move Better, Live Better.*

**AI-Powered Motion Analysis & Rehabilitation Platform**
멀티모달 AI 기반 신체 움직임 분석 및 디지털 재활 통합 관리 플랫폼

---

## 현재 상태

| 항목 | 상태 |
|---|---|
| 진행 단계 | **STEP 04 — 프론트엔드 디자인 시스템·홈페이지·사용자별 UI** (STEP 01 기획, STEP 02 개발 환경, STEP 03 DB·데이터 구조 완료) |
| 구현 코드 | 개발 환경 + DB 기반(Health Check, Prisma 32 모델·마이그레이션·Seed, AI 데이터 계약) + **프론트엔드: 디자인 시스템, 서비스 소개 홈페이지, 로그인·가입 UI, 환자·치료사·관리자 화면(51개 페이지)을 가상 데이터 시연 모드로 구현.** **업무 API·인증·실제 AI 추론은 미구현** — 분석 화면은 시연 데이터로만 동작 |
| 배포 | 없음 |
| AI 성능 수치 | **아직 측정하지 않음** — 모든 수치는 실제 실험 후 [docs/09-ai-evaluation.md](docs/09-ai-evaluation.md)에 기록 |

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
        PG[("PostgreSQL")]
        RD[("Redis")]
        QD[("Qdrant")]
        OBJ[("S3 호환 저장소<br/>(로컬 RustFS / AWS S3)")]
    end

    FE -->|REST / Socket.IO| NGINX --> API
    API -->|Internal REST + Service Token| AI
    AI --- Engines
    API --> PG
    API --> RD
    API --> OBJ
    AI --> QD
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
| Generative AI | LLM API, Whisper, LangChain, LangGraph, Hugging Face (Embedding/Reranker), Qdrant, Langfuse |
| Database | PostgreSQL, Redis, Qdrant |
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
| CORE AI 02 | 실시간 AI 재활 운동 분석 | MVP (제한된 동작 유형) | 🖥 |
| CORE AI 03 | 딥러닝 동작 분류 모델 | 2차 | ⬜ |
| CORE AI 04 | AI 보행 분석 | 2차 | 🖥 |
| CORE AI 05 | AI 치료 상담 기록 자동화 (STT + SOAP 초안) | MVP | 🖥 |
| CORE AI 06 | RAG 기반 재활 정보 어시스턴트 | 2차 | 🖥 |
| CORE AI 07 | LangGraph AI Workflow | 2차 | ⬜ |
| SERVICE 01 | 환자 관리 | MVP | 🖥 |
| SERVICE 02 | 재활 계획 관리 | MVP | 🖥 |
| SERVICE 03 | 치료사 통합 대시보드 | 2차 (MVP는 기본 목록) | 🖥 |
| SERVICE 04 | 보고서 및 알림 | 2차 | 🖥 |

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
| PostgreSQL / Redis / Qdrant / Object Storage | 17 / 7.4 / 1.21.0 / RustFS 1.1.0 (S3 호환) |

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
docker compose --profile ai-infra up -d qdrant object-storage   # 선택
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
yarn test:shared; yarn test:frontend; yarn test:backend; yarn test:database; yarn test:ai
yarn build:frontend; yarn build:backend

# E2E (frontend 빌드 후, Windows는 설치된 Edge 사용)
$env:PLAYWRIGHT_CHANNEL="msedge"; yarn workspace @remove/frontend test:e2e
```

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

---

## 면책

이 프로젝트는 개인 포트폴리오 및 연구 목적이다. 의료기기 인증, 임상 검증, 규제 적합성 평가를 받지 않았으며 실제 진료나 의료기관 운영에 사용할 수 없다. 화면에 표시되는 모든 값은 참고용 측정값이며 진단 결과가 아니다.
