# 03. 시스템 아키텍처

## 1. 아키텍처 원칙

| # | 원칙 | 설명 |
|---|---|---|
| A1 | **단일 진입점** | 클라이언트는 NestJS API만 호출한다. FastAPI AI 서버는 외부에 노출하지 않는다. |
| A2 | **데이터 소유권 분리** | PostgreSQL의 서비스 데이터는 NestJS(Prisma)만 쓰고 읽는다. AI 서버는 PostgreSQL 서비스 스키마에 접근하지 않는다. |
| A3 | **엣지 우선 실시간 처리** | 실시간 포즈 추론과 반복 카운트는 브라우저에서 수행한다. 서버에는 좌표·각도 요약만 전달한다. |
| A4 | **장시간 작업 비동기화** | 수 초 이상 걸리는 작업(STT, 보행 영상 분석, SOAP 생성, 리포트, 문서 인덱싱)은 BullMQ로 처리한다. |
| A5 | **인가는 한 곳에서 결정, 여러 곳에서 재확인** | NestJS가 인가를 결정하고, AI 서버는 서명된 인증 컨텍스트를 검증해 범위를 벗어난 데이터 접근을 차단한다(Defense in depth). |
| A6 | **LLM은 실시간 경로 밖** | 카메라 프레임 단위로 LLM/LangGraph를 호출하지 않는다. |
| A7 | **사람이 최종 결정** | AI 산출물 중 임상 의미가 있는 것은 `DRAFT` → 치료사 승인을 거친다. |

---

## 2. 전체 아키텍처

### 2.1 논리 아키텍처

```mermaid
flowchart TB
    subgraph Browser["Browser — Next.js Frontend"]
        UI["UI (React, Tailwind)<br/>Zustand · TanStack Query"]
        CAM["MediaDevices<br/>Camera / Mic"]
        WK["Web Worker<br/>MediaPipe Tasks Vision<br/>Pose Landmarker"]
        ALG["Motion Engine (TS)<br/>Filter · Angle · FSM"]
        CV["Canvas Overlay"]
        REC["MediaRecorder"]
        IDB[("IndexedDB<br/>오프라인 임시 보관")]
        CAM --> WK --> ALG --> CV
        ALG --> UI
        ALG -. 업로드 실패 시 .-> IDB
        CAM --> REC
    end

    subgraph Edge["Edge"]
        NG["Nginx<br/>TLS · Rate limit · Static"]
    end

    subgraph Nest["NestJS API (apps/backend)"]
        AUTH["Auth Module<br/>Passport JWT"]
        RBAC["Policy Guard<br/>RBAC + Org/Assignment scope"]
        DOM["Domain Modules<br/>patients · rehab · assessments<br/>motion · gait · consultations<br/>therapy-notes · knowledge · reports"]
        WS["Socket.IO Gateway"]
        Q["BullMQ Producers"]
        WKR["BullMQ Workers<br/>(AI job orchestrator)"]
        AUD["Audit Interceptor"]
        AIC["AI Client<br/>(Internal HTTP + Service JWT)"]
    end

    subgraph AIS["FastAPI AI Server (apps/ai-server) — internal only"]
        IAPI["Internal API /internal/v1"]
        VIS["vision · posture"]
        MOT["motion (FSM ref impl, DTW)"]
        GAIT["gait"]
        CLS["models (classifier inference)"]
        SPE["speech (Whisper)"]
        LLM["llm gateway · PII masking"]
        RAG["rag (ingest, retrieve, rerank)"]
        AGT["agents (LangGraph)"]
    end

    subgraph DataLayer["Data"]
        PG[("PostgreSQL<br/>schema: app")]
        PGL[("PostgreSQL<br/>schema: langgraph")]
        RD[("Redis<br/>BullMQ · Socket.IO adapter<br/>Rate limit · cache")]
        QD[("Qdrant")]
        OBJ[("S3 호환 저장소<br/>(로컬 RustFS / AWS S3)")]
    end

    subgraph Ext["External"]
        LLMAPI["LLM API"]
        LF["Langfuse"]
    end

    UI -->|REST /api/v1| NG --> AUTH --> RBAC --> DOM
    UI <-->|Socket.IO /ws| NG <--> WS
    REC -->|Presigned PUT| OBJ
    DOM --> PG
    DOM --> Q --> RD
    RD --> WKR --> AIC --> IAPI
    WKR --> WS
    DOM --> AUD --> PG
    IAPI --> VIS & MOT & GAIT & CLS & SPE & RAG & AGT
    AGT --> LLM & RAG
    LLM --> LLMAPI
    LLM -.trace.-> LF
    RAG --> QD
    AGT --> PGL
    SPE & GAIT -->|Presigned GET| OBJ
```

### 2.2 기본 구성 요약

```
                 Next.js Frontend
                         |
                   NestJS API
                         |
                 FastAPI AI Server
                         |
    ---------------------------------------------
    |          |          |         |           |
  Vision     Motion      Gait     Speech       LLM
  Engine     Engine     Engine     Engine     Engine
    ---------------------------------------------
                         |
       PostgreSQL / Redis / Qdrant / Storage
```

> 이 단순화 다이어그램에서 "FastAPI → PostgreSQL"로 보이는 선은 **LangGraph 체크포인트 전용 스키마(`langgraph`)** 와 Qdrant/Storage 접근만 의미한다. 서비스 데이터(`app` 스키마)는 NestJS만 접근한다.

---

## 3. 컴포넌트 책임

### 3.1 Frontend (Next.js)

| 책임 | 상세 |
|---|---|
| 화면 렌더링 | App Router, 역할별 레이아웃(`/patient`, `/therapist`, `/admin`) |
| 상태 관리 | 서버 상태: TanStack Query / 클라이언트·세션 상태: Zustand(운동 세션 FSM 상태, 카메라 설정) |
| 카메라·마이크 제어 | `getUserMedia`, 장치 선택, 권한 오류 처리 |
| 포즈 추론 | MediaPipe Tasks Vision `PoseLandmarker` (`runningMode: VIDEO`) 를 **Web Worker**에서 실행, `OffscreenCanvas`/`ImageBitmap` 전달 |
| 실시간 알고리즘 | 필터·각도·FSM 반복 카운트(TypeScript 구현, Python 참조 구현과 동일 명세) |
| 시각화 | Canvas 스켈레톤, Recharts 그래프 |
| 서버 통신 | REST(axios/fetch 래퍼), Socket.IO Client, Presigned URL 업로드 |
| 보안 | Access Token은 메모리 보관, Refresh는 HttpOnly 쿠키. localStorage에 토큰 저장 금지 |

**모델 로딩**: `pose_landmarker_lite` 또는 `full` 모델(`.task`)을 정적 자산으로 self-host하여 외부 CDN 의존과 요청 유출을 피한다. Lite/Full 선택은 STEP 08에서 FPS·정확도 측정 후 결정(기기 성능에 따라 동적 선택 가능).

### 3.2 Backend (NestJS)

| 모듈 | 책임 |
|---|---|
| `auth` | 로그인, 초대 기반 가입, 토큰 발급·회전, 로그인 제한 |
| `users`, `organizations`, `memberships` | 계정·기관·소속·역할 |
| `care-assignments` | 치료사-환자 배정 |
| `consents` | 동의 기록·철회, 동의 검증 서비스(다른 모듈에서 호출) |
| `patients` | 환자 프로필 |
| `rehab` | 운동 템플릿, 계획, 계획 항목, 버전 이력, 피드백 |
| `assessments` | 자세 측정 저장·비교 |
| `motion` | 운동 세션 생성·완료, 서버 재분석 요청 |
| `gait` | 보행 영상 업로드 URL 발급, 분석 작업 |
| `consultations` | 상담, 녹음 업로드, STT 작업, 원문 수정 |
| `therapy-notes` | SOAP 생성 요청, 수정, 승인, 정정 |
| `knowledge` | 자료 업로드·승인·인덱싱 요청 |
| `assistant` | AI 어시스턴트 질의 프록시 |
| `reports` | 리포트 생성·PDF |
| `ai-jobs` | AIJob 상태, BullMQ Worker, AI Client |
| `notifications` | 알림 저장·실시간 전달 |
| `audit` | 감사 로그 인터셉터 |
| `realtime` | Socket.IO Gateway, 룸 인가 |
| `storage` | S3 호환 저장소 Presigned URL 발급, 객체 삭제 |

**공통 계층**
- `JwtAuthGuard` → `PolicyGuard`(역할) → Service 내부 `ScopeService.assertCanAccessPatient(user, patientId)` (기관·배정 검증)
- `AuditInterceptor`: 민감 리소스 조회/변경 시 `AuditLog` 기록
- `class-validator` DTO 검증, 전역 `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true })`
- Swagger(`/api/docs`, 운영 환경에서는 비활성 또는 인증 보호)

### 3.3 FastAPI AI Server

| 패키지 | 책임 |
|---|---|
| `app/api` | `/internal/v1/*` 라우터, 서비스 토큰 검증 의존성 |
| `app/core` | 설정(pydantic-settings), 로깅, 인증 컨텍스트 검증, 예외 |
| `app/vision` | 랜드마크 추출(OpenCV 디코딩 + MediaPipe Python), 정규화, 필터 |
| `app/posture` | 자세 지표 계산 |
| `app/motion` | 각도 시계열 처리, FSM 반복 카운트(참조 구현), DTW |
| `app/gait` | 보행 이벤트 검출, 시간 지표 |
| `app/models` | 학습된 분류 모델 로딩·추론(TorchScript/ONNX), 모델 레지스트리 |
| `app/speech` | Whisper STT |
| `app/rag` | 파싱, 청킹, 임베딩, Qdrant upsert/search, rerank |
| `app/agents` | LangGraph 그래프, 노드, 체크포인터 |
| `app/schemas` | Pydantic 요청·응답·LLM Structured Output 스키마 |
| `training/` | 데이터셋 생성, 학습 스크립트(서비스 런타임과 분리) |
| `evaluation/` | 기능별 평가 스크립트·결과 |

AI 서버는 **상태를 최소화**한다. 결과는 응답으로 NestJS에 반환하고, NestJS가 DB에 저장한다. 예외: Qdrant 인덱스, LangGraph 체크포인트.

---

## 4. 시스템 간 통신

### 4.1 통신 방식 정리

| 경로 | 프로토콜 | 용도 | 인증 |
|---|---|---|---|
| Browser → NestJS | REST (HTTPS, JSON) | 서비스 데이터 CRUD, 작업 요청 | Bearer Access Token |
| Browser ↔ NestJS | Socket.IO (WSS) | 운동 세션 상태, AI 작업 진행, 알림 | 핸드셰이크 `auth.token` (Access Token) |
| Browser → Object Storage(S3) | HTTPS PUT | 녹음·보행 영상 업로드 | Presigned URL (5분, 콘텐츠 타입·크기 제한) |
| NestJS → Redis | Redis 프로토콜 | BullMQ, Socket.IO Redis Adapter, Rate limit | 내부 네트워크 + 비밀번호 |
| NestJS Worker → FastAPI | REST (내부 HTTP) | AI 처리 | 서비스 JWT (`aud=ai-server`, 60초) + 인증 컨텍스트 |
| FastAPI → Object Storage(S3) | HTTPS GET | 처리 대상 파일 읽기 | NestJS가 발급한 Presigned GET URL |
| FastAPI → Qdrant | gRPC/HTTP | 벡터 검색·저장 | API Key, 내부 네트워크 |
| FastAPI → LLM API | HTTPS | 생성 | API Key (환경변수) |
| FastAPI → Langfuse | HTTPS | LLM trace | Key (환경변수), 마스킹 후 전송 |

**WebRTC는 사용하지 않는다.** 원격 화상 상담 기능을 개발하기로 결정한 경우(3차 검토)에만 추가한다.

### 4.2 인증 컨텍스트 전파

NestJS는 AI 서버 호출 시 두 가지를 전달한다.

1. `Authorization: Bearer <service-jwt>` — 호출자가 NestJS임을 증명 (HS256 또는 RS256, `iss=remove-api`, `aud=remove-ai`, `exp=60s`)
2. 요청 본문 `authContext` — 서명된 토큰 내부 claim으로 포함:
   ```json
   {
     "userId": "usr_...",
     "role": "THERAPIST",
     "organizationId": "org_...",
     "allowedPatientIds": ["pat_..."],
     "purpose": "THERAPY_NOTE_GENERATION"
   }
   ```

AI 서버의 RAG 검색 필터, 데이터 도구 호출 범위는 이 claim에서만 생성한다.

### 4.3 동기 vs 비동기 기준

| 작업 | 예상 시간 | 처리 | 큐 이름 |
|---|---|---|---|
| 자세 측정 저장 | < 100ms | 동기 REST | — |
| 자세 측정 서버 분석(`/assessments/:id/analyze`) | < 1s | 동기 REST (NestJS → FastAPI) | — |
| 운동 세션 완료 + 재분석 | 1~3s | 완료 저장은 동기, 재분석은 비동기 | `motion-analysis` |
| 보행 영상 분석 | 10s~수 분 | 비동기 | `gait-analysis` |
| STT | 오디오 길이에 비례 | 비동기 | `speech-transcription` |
| SOAP 생성 | 5~30s | 비동기 | `therapy-note-generation` |
| 문서 인덱싱 | 수 초~수 분 | 비동기 | `knowledge-ingestion` |
| AI 어시스턴트 질의 | 2~10s | 동기 REST (타임아웃 30s), E3에서 스트리밍 검토 | — |
| 리포트 PDF | 수 초 | 비동기 | `report-generation` |

### 4.4 비동기 작업 시퀀스 (공통)

```mermaid
sequenceDiagram
    autonumber
    participant FE as Frontend
    participant API as NestJS API
    participant DB as PostgreSQL
    participant Q as Redis (BullMQ)
    participant W as NestJS Worker
    participant AI as FastAPI
    participant WS as Socket.IO

    FE->>API: POST /consultations/:id/transcribe
    API->>API: 인증·인가·동의 확인
    API->>DB: AIJob(status=QUEUED) 생성
    API->>Q: add job {aiJobId}
    API-->>FE: 202 Accepted {aiJobId}
    FE->>WS: subscribe job:{aiJobId}
    Q->>W: job 전달
    W->>DB: AIJob RUNNING
    W->>WS: job:progress (RUNNING)
    W->>AI: POST /internal/v1/speech/transcribe (presigned URL, authContext)
    AI-->>W: 200 {segments, text, model}
    W->>DB: Transcript 저장, AIJob SUCCEEDED (트랜잭션)
    W->>WS: job:completed
    WS-->>FE: job:completed {resultRef}
    FE->>API: GET /consultations/:id
```

- Worker → AI 서버 HTTP 타임아웃은 큐별로 설정(STT: 오디오 길이 × 2 + 60s, 상한 30분).
- AI 서버 응답 실패 시 BullMQ 재시도(지수 백오프, 최대 3회). 4xx(입력 오류)는 재시도하지 않는다.
- 클라이언트가 Socket 연결이 없더라도 `GET /ai-jobs/:id`로 폴링 가능.

### 4.5 실시간 운동 세션 시퀀스

```mermaid
sequenceDiagram
    autonumber
    participant Cam as Camera
    participant Wk as Web Worker (MediaPipe)
    participant Eng as Motion Engine (TS)
    participant UI as UI / Canvas
    participant API as NestJS
    participant WS as Socket.IO
    participant Q as BullMQ
    participant AI as FastAPI

    UI->>API: POST /motion/sessions {planItemId}
    API-->>UI: {sessionId, templateSnapshot}
    UI->>WS: motion:join {sessionId}
    loop 매 프레임
        Cam->>Wk: VideoFrame/ImageBitmap
        Wk-->>Eng: landmarks + visibility + timestamp
        Eng->>Eng: filter → angle → FSM
        Eng-->>UI: skeleton, angle, repCount, state
    end
    Eng->>WS: motion:progress (반복 완료 시마다, 요약만)
    UI->>API: POST /motion/sessions/:id/complete {summary, reps[], series(10Hz)}
    API->>Q: motion-analysis {sessionId}
    API-->>UI: 200 {session}
    Q->>AI: (Worker 경유) /internal/v1/motion/analyze
    AI-->>Q: {reps, metrics, dtw?, classification?}
    Q->>API: MotionMetric 저장, countDiscrepancy 계산
    API->>WS: motion:analyzed
```

---

## 5. 배포 아키텍처

### 5.1 로컬 개발 (Docker Compose)

```mermaid
flowchart LR
    subgraph Host["Developer Machine"]
        FE["frontend :3000<br/>(yarn dev:frontend, 호스트 실행)"]
        BE["backend :4000<br/>(yarn dev:backend, 호스트 실행)"]
        AI["ai-server :8000<br/>(uvicorn --reload)"]
        subgraph DC["docker compose"]
            PG[("postgres :5432")]
            RD[("redis :6379")]
            QD[("qdrant :6333")]
            MI[("object-storage (RustFS) :9000/9001")]
            LF["langfuse (선택, E2)"]
        end
    end
    FE --> BE --> AI
    BE --> PG & RD & MI
    AI --> QD & MI & PG
```

### 5.2 데모 배포 (AWS, MVP)

```mermaid
flowchart TB
    U["User Browser"] -->|HTTPS 443| NG
    subgraph EC2["AWS EC2 (단일 인스턴스, Docker Compose)"]
        NG["Nginx<br/>TLS (Let's Encrypt)"]
        FE["frontend (Next.js standalone)"]
        BE["backend (NestJS)"]
        WKR["backend-worker (NestJS, 동일 이미지)"]
        AI["ai-server (FastAPI) — 외부 포트 미개방"]
        PG[("postgres")]
        RD[("redis")]
        QD[("qdrant")]
    end
    S3[("AWS S3<br/>private bucket + lifecycle")]
    NG --> FE
    NG -->|/api, /ws| BE
    BE --> WKR
    WKR --> AI
    BE --> PG & RD
    AI --> QD
    BE & AI --> S3
```

- 보안 그룹: 443(및 리다이렉트용 80)만 공개, SSH는 운영자 IP 제한.
- AI 서버는 Docker 내부 네트워크에만 존재.
- PostgreSQL은 MVP에서 컨테이너 + EBS 볼륨 + 일 단위 백업. 비용 허용 시 RDS 전환(미확정).
- STT/임베딩은 CPU 추론을 기본 가정. 처리 시간이 과도하면 [10-development-roadmap.md](10-development-roadmap.md) 위험 항목의 대안 적용.

### 5.3 CI/CD (GitHub Actions)

| 워크플로우 | 트리거 | 단계 |
|---|---|---|
| `ci.yml` | PR, main push | lint → typecheck → Vitest(backend/frontend) → ruff·Pytest(ai-server) → build · compose config · image build |
| `e2e.yml` | main push, 수동 | Docker Compose 기동 → Playwright 핵심 시나리오 |
| `deploy.yml` | 태그 `v*` | 이미지 빌드 → 레지스트리 푸시 → EC2 SSH/SSM으로 `docker compose pull && up -d` → 헬스체크 |

---

## 6. 모노레포 구조와 경계

```
remove-platform/
├── apps/
│   ├── frontend/        # Next.js — imports: packages/shared-types
│   ├── backend/         # NestJS  — imports: packages/shared-types, prisma
│   └── ai-server/       # FastAPI — 독립 Python 프로젝트 (pyproject.toml)
├── packages/
│   └── shared-types/    # DTO 인터페이스, enum, Socket 이벤트 타입, 알고리즘 상수
├── infrastructure/
│   ├── nginx/
│   ├── docker/          # Dockerfile들
│   └── scripts/         # 백업, 시드
├── datasets/            # README, 데이터 카드, 분할 목록(.csv) — 원본 영상/오디오는 Git 제외
├── docs/
└── .github/workflows/
```

- JS/TS 워크스페이스 도구: **Yarn 4 workspaces** (STEP 02 확정, nodeLinker: node-modules). Turborepo는 도입하지 않음(3개 패키지 규모에서 불필요, 필요 시 재검토).
- TS ↔ Python 계약: FastAPI가 생성한 OpenAPI 스펙에서 NestJS AI Client 타입을 생성(`openapi-typescript` 등, STEP 07에서 확정).
- 알고리즘 상수(관절 인덱스, 기본 임계값)는 `packages/shared-types/src/motion-constants.ts`와 `apps/ai-server/app/motion/constants.py`에 동일 값을 두고, **공통 테스트 벡터(JSON)** 로 두 구현의 일치를 검증한다.

---

## 7. 관측성 (Observability)

| 대상 | 방법 |
|---|---|
| 애플리케이션 로그 | JSON 구조화 로그(NestJS: pino, FastAPI: structlog 또는 표준 logging JSON). PII 마스킹 필터 |
| 요청 추적 | `X-Request-Id` / `traceId` 를 Nginx → NestJS → FastAPI → Langfuse까지 전파 |
| AI 작업 | `AIJob` 테이블(상태·소요시간·오류코드), BullMQ 대시보드(관리자 전용, E2) |
| LLM | Langfuse: 프롬프트 버전, 토큰 수, 지연, 비용, 평가 점수 |
| 헬스체크 | NestJS `GET /api/v1/health/live`, `/health/ready`, `/health/ai` · FastAPI `GET /health/live`, `/health/ready`(모델 로딩 상태 포함) — STEP 02 구현 |
| 프론트 성능 | 운동 세션별 평균 FPS, 추론 지연을 세션 메타데이터로 저장 |

---

## 8. 기술 선택 근거

| 결정 | 선택 | 대안 | 근거 |
|---|---|---|---|
| 실시간 포즈 추론 위치 | 브라우저 | 서버 스트리밍 | 지연·대역폭·프라이버시(원본 영상 미전송), 서버 GPU 불필요 |
| 포즈 모델 | MediaPipe Pose Landmarker | OpenPose, MoveNet, RTMPose | 브라우저·Python 동일 모델 제공, 33 키포인트, world 좌표 제공 |
| API 서버 | NestJS | Express 단독 | 모듈·DI·Guard 구조로 RBAC 구현 용이, 기존 경험 활용 |
| AI 서버 | FastAPI | Flask, Django | 비동기, Pydantic 스키마, OpenAPI 자동 생성, Python AI 생태계 |
| 큐 | BullMQ (NestJS 측) | Celery (Python 측) | 작업 상태·인가·DB 저장을 NestJS가 소유 → 큐도 NestJS가 소유하는 편이 일관적 |
| 벡터 DB | Qdrant | pgvector, Chroma | Payload 필터 성능·인덱스, 독립 컨테이너 운영 용이. pgvector는 단순화 대안으로 기록 |
| 워크플로우 | LangGraph | 직접 구현 상태머신 | 체크포인트·interrupt(HITL)·조건 분기 기본 제공 |
| LLM 관측 | Langfuse | LangSmith | Self-host 가능 → 데이터 외부 유출 최소화 |

### 8.1 MCP(Model Context Protocol) 검토

| 항목 | 결론 |
|---|---|
| 필요성 | RE:MOVE 내부 AI 워크플로우는 LangGraph의 Tool Calling으로 충분하며, 도구가 모두 내부 서비스다. MCP 서버를 두면 권한 경계가 하나 더 생겨 공격 면이 늘어난다. |
| 결정 | **MVP·2차 범위에서 MCP를 도입하지 않는다.** 기술 스택에도 포함하지 않는다. |
| 향후 검토 | 3차에서 "치료사용 외부 AI 클라이언트(예: 데스크톱 AI 어시스턴트)에서 승인 자료 검색을 읽기 전용으로 사용"하는 시나리오가 필요할 때, `knowledge.search` 단일 도구를 노출하는 MCP 서버를 검토한다. 이 경우에도 NestJS 인증을 거친 사용자 토큰 범위로 제한한다. |
| 개발 도구로서의 MCP | Claude Code 등 개발 도구의 MCP 사용은 개발 환경 문제이며 서비스 아키텍처와 무관하다. |
