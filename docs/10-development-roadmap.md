# 10. 개발 로드맵

> 각 단계는 이전 단계 결과물을 유지하면서 진행한다. 다음 단계 기능을 미리 구현하지 않는다.
> 상태 범례: ✅ 완료 · 🟨 진행 중 · ⬜ 미착수

---

## 1. 전체 단계와 MVP 관계

| STEP | 이름 | 범위 구분 | 상태 |
|---|---|---|---|
| 01 | 프로젝트 기획 및 요구사항 정의 | 기반 | ✅ (문서) |
| 02 | 개발 환경 및 모노레포 구축 | 기반 | 🟨 구현 완료 · Docker/uvicorn 실행 미검증 (docs/12 §13) |
| 03 | ERD, Prisma 및 API 설계 | 기반 | ✅ (로컬 PostgreSQL 18에서 마이그레이션·Seed·DB 테스트 검증, docs/13) |
| 04 | 프론트엔드 디자인 시스템 및 공통 UI | 기반 | ⬜ |
| 05 | 회원 인증 및 역할별 권한 관리 | **MVP** | ⬜ |
| 06 | 환자 및 재활 계획 관리 | **MVP** | ⬜ |
| 07 | FastAPI AI 서버 구축 | **MVP** | ⬜ |
| 08 | 실시간 Pose Estimation | **MVP** | ⬜ |
| 09 | AI 체형 및 자세 분석 | **MVP** (정면) | ⬜ |
| 10 | 실시간 운동 분석 엔진 | **MVP** (3개 동작) / DTW 고도화 2차 | ⬜ |
| 11 | 딥러닝 동작 분류 모델 학습 | 2차 | ⬜ |
| 12 | AI 보행 분석 | 2차 | ⬜ |
| 13 | Socket.IO 및 운동 세션 관리 | **MVP** | ⬜ |
| 14 | Whisper 음성 인식 | **MVP** | ⬜ |
| 15 | LLM 기반 치료 기록 생성 | **MVP** | ⬜ |
| 16 | RAG 지식 검색 | 2차 | ⬜ |
| 17 | LangGraph AI Workflow | 2차 | ⬜ |
| 18 | 환자 및 치료사 대시보드 | 기본 MVP / 종합 2차 | ⬜ |
| 19 | AI 분석 리포트 및 PDF | 2차 | ⬜ |
| 20 | AI 성능 평가 및 최적화 | 기본 평가 MVP / 최적화 2차 | ⬜ |
| 21 | 보안 및 테스트 | **MVP** (권한 테스트) | ⬜ |
| 22 | AWS 배포 및 포트폴리오 정리 | **MVP** (데모 배포) | ⬜ |

### 1.1 순서와 MVP의 불일치 (결정 필요)

정의된 22단계 순서에서는 2차 기능인 **STEP 11(딥러닝), STEP 12(보행)** 이 MVP 기능인 **STEP 13~15(세션 관리·STT·SOAP)** 보다 앞에 있고, MVP에 포함된 **배포(STEP 22)** 가 맨 마지막에 있다. 이대로 진행하면 "MVP 먼저 완성"이라는 우선순위 원칙과 충돌한다.

**권장안 (A): 단계 번호는 유지하고 실행 순서만 조정**

```mermaid
flowchart LR
    S1["01-04<br/>기반"] --> S5["05-06<br/>인증·계획"] --> S7["07-10<br/>AI 서버·Pose·자세·운동"] --> S13["13<br/>세션"] --> S14["14-15<br/>STT·SOAP"] --> MVPD["MVP 체크포인트<br/>18(기본)·20(기본)·21(권한)·22(데모 배포)"]
    MVPD --> S11["11 딥러닝"] --> S12["12 보행"] --> S16["16-17 RAG·LangGraph"] --> S18["18-19 대시보드·리포트"] --> S20["20 평가·최적화"] --> S21["21 보안·테스트(전체)"] --> S22["22 최종 배포·포트폴리오"]
```

**대안 (B)**: 정의된 순서대로 진행하고, STEP 11·12는 최소 범위(기준 모델 + 1개 딥러닝 모델, 보행 기본 지표)로 제한해 일정 지연을 막는다.

→ **2026-12-28 사용자 결정: 권장안 (A) 채택.** STEP 03 이후 실행 순서는 01~10 → 13 → 14~15 → MVP 체크포인트 → 11 → 12 → 16~22. 이 문서의 단계별 상세는 번호 순으로 기술하되, 선행 조건은 두 안 모두에서 성립하도록 작성했다.

### 1.2 모든 단계 공통 완료 조건 (Definition of Done)

1. 해당 단계 기능의 단위 테스트 작성·통과 (테스트는 STEP 21에 몰아서 작성하지 않는다)
2. CI(lint, typecheck, test) 통과
3. 관련 설계 문서 갱신(변경된 결정은 문서에 반영)
4. README 기능 현황 표 갱신 — **완료된 것만 ✅**
5. 실측이 필요한 단계는 [09-ai-evaluation.md](09-ai-evaluation.md)에 결과 기록
6. 다음 단계 기능 코드 미포함

---

## 2. 단계별 상세

### STEP 01. 프로젝트 기획 및 요구사항 정의 ✅
| 항목 | 내용 |
|---|---|
| 선행 조건 | 없음 |
| 목표 | 서비스·요구사항·아키텍처·AI·DB·API·디자인·보안·평가·로드맵·플로우 문서화 |
| 산출물 | `README.md`, `docs/01~11` |
| 완료 기준 | 문서 11종 + README 작성, 상호 일관성 검토, 미확정 사항 목록화 |

### STEP 02. 개발 환경 및 모노레포 구축
| 항목 | 내용 |
|---|---|
| 선행 조건 | STEP 01, 미확정 사항 중 "모노레포 도구", "Node/Python 버전" 결정 |
| 목표 | 3개 앱 초기화와 로컬 인프라 기동 |
| 작업 | Yarn 4 workspaces 구성 · Next.js/NestJS/FastAPI 최소 초기화(헬스체크 수준) · `packages/shared-types` · `docker-compose.yml`(PostgreSQL, Redis, Qdrant, S3 호환 Object Storage) · `.env.example` · `.gitignore` · ESLint/Prettier, Ruff/mypy · GitHub Actions `ci.yml` · 공식 문서 기준 버전 확인 후 고정(`.nvmrc`, `.python-version`, lockfile) |
| 완료 기준 | `docker compose up` 후 3개 앱 헬스체크 200 · CI 녹색 · 기능 코드 없음 · 설치된 라이브러리 목록과 버전을 문서화 |

### STEP 03. ERD, Prisma 및 API 설계
| 항목 | 내용 |
|---|---|
| 선행 조건 | STEP 02 |
| 목표 | 논리 모델 → Prisma 스키마·마이그레이션, API 계약 확정 |
| 작업 | 24개 엔티티 + 보조 엔티티 Prisma 모델 · enum · 인덱스·CHECK 제약 · 초기 마이그레이션 · 시드(가상 기관 1, 치료사 2, 환자 3, 기본 템플릿 3) · Swagger 골격(DTO 스키마) · shared-types enum 생성 |
| 완료 기준 | 마이그레이션 적용·롤백 확인 · 시드 실행 · Swagger 문서에 MVP 엔드포인트 스키마 노출(구현은 501) · 05/06 문서와 차이 0 또는 문서 갱신 |

### STEP 04. 프론트엔드 디자인 시스템 및 공통 UI ✅

> **2026-12-28 완료.** 디자인 토큰·공통 컴포넌트·홈페이지·로그인/가입·환자/치료사/관리자 레이아웃·AI 분석 화면 6종(자세·운동·보행·상담/일지·지식 검색·리포트)을 가상 데이터 시연 모드로 구현. Storybook 대신 실제 화면 + Vitest/Playwright로 검증(docs/17~20). 대비 4.5:1 계산 검사 통과, 390/768/1024/1440px 자동 점검 문제 0건.

| 항목 | 내용 |
|---|---|
| 선행 조건 | STEP 02 |
| 목표 | 토큰·공통 컴포넌트·레이아웃 |
| 작업 | Tailwind 토큰(07 문서) · Pretendard self-host · Button/Input/Table/Panel/Tabs/Badge/Toast/Dialog/MetricDisplay/AIDraftBlock/Disclaimer · 역할별 레이아웃 셸 · 랜딩 페이지 정적 버전 · 대비 검증 |
| 완료 기준 | 컴포넌트 예시 페이지(또는 Storybook — 도입 여부 STEP 04 결정) · 대비 4.5:1 자동 검사 통과 · 반응형 4개 브레이크포인트 확인 |

### STEP 05. 회원 인증 및 역할별 권한 관리 ✅

> **2026-12-29 완료.** 이메일 가입(환자)·로그인·로그아웃, JWT(HttpOnly Cookie, 15분)·Refresh Token Rotation(재사용 감지), PostgreSQL 서버 세션, RBAC·기관 격리·PatientAccessPolicy, 세션 결합 CSRF, Redis 요청 제한(fail closed), 감사 로그, 치료사 초대, 기관 전환, 프론트엔드 실제 연동. 인증 통합 테스트 94·E2E 16(실제 인증 6) 통과(docs/21~26).

| 항목 | 내용 |
|---|---|
| 선행 조건 | STEP 03, 04 |
| 목표 | 초대 가입, 로그인, 토큰 회전, RBAC + Scope Guard, 감사 로그 기반 |
| 작업 | auth 모듈 · RefreshToken/Invitation · JwtAuthGuard/RolesGuard/ScopeService · AuditInterceptor · Rate limit · Prisma 테넌트 확장 · 로그인/가입 화면 · ADMIN 사용자·배정 관리 API/화면(기본) |
| 완료 기준 | AC-AUTH-01~03 통과 · 권한 매트릭스 E2E 초기 세트(역할 × 인증·사용자 API) 통과 · 토큰 재사용 탐지 테스트 · 로그에 비밀번호·토큰 미기록 확인 |

### STEP 06. 환자 및 재활 계획 관리 ✅

> **2026-12-29 완료.** 환자 CRM(목록·검색·등록 초대·상태·타임라인), 담당 배정·변경·종료, 치료사 평가·목표, 재활 프로그램(상태 정책·버전 스냅샷·낙관적 잠금·템플릿), 운동 라이브러리(콘텐츠 버전), 날짜 단위 일정, 수동 운동 기록(멱등)·자기보고·피드백, 운동 이행률·대시보드, 동의 관리, AI 연동 계약. 통합 69·E2E 22(신규 6) 통과(docs/27~35). 계획 문서의 `/rehab/today`는 `/patients/me/schedules/today`로 구현했다.

| 항목 | 내용 |
|---|---|
| 선행 조건 | STEP 05 |
| 목표 | 환자 등록·조회, 동의 관리, 운동 템플릿, 계획·버전·피드백 |
| 작업 | patients/consents/rehab 모듈 · 계획 버전 이력 · `/rehab/today` · 치료사 환자 목록·상세(계획 탭) · 환자 홈 · 동의 화면 |
| 완료 기준 | AC-PAT-01~02, AC-PLAN-01~02 통과 · 미배정·타 기관 접근 404 E2E · 동의 철회 시 기능 차단 테스트 |

### STEP 07. FastAPI AI 서버 구축 ✅(부분 검증)

> **2026-12-29 구현.** FastAPI 내부 API(내부 서비스 인증·엔진/모델 레지스트리·PIPELINE_CHECK·동시 실행·timeout·지표), Transactional Outbox → BullMQ → 독립 Worker → FastAPI → PostgreSQL, Idempotency·재시도·취소·fencing·복구, S3 호환 파일 업로드 검증, AI 작업 상태 화면. 서비스 JWT 대신 Bearer 내부 Token(docs/38), `GET /ai-jobs/:id`는 `GET /analysis/jobs/:id`로 구현. 실제 Redis·저장소·FastAPI 프로세스 경로는 CI `pipeline-e2e`에서 16/16 통과·전 구간 벤치마크 측정(docs/43, benchmarks). 로컬 Docker 기동·프로세스 강제 종료 실험은 미실행.

| 항목 | 내용 |
|---|---|
| 선행 조건 | STEP 02 (병행 가능: STEP 05~06) |
| 목표 | 내부 AI 서버 골격과 NestJS 연동 |
| 작업 | `app/` 패키지 구조 · 설정·로깅 · 서비스 JWT 검증 · 오류 규약(STEP 02 기반 확장) · `/internal/v1` 라우터 · NestJS AI Client 확장(STEP 02 구현 위에 작업 단위 재시도) · BullMQ 큐/Worker 골격 · AIJob 상태 관리 · `GET /ai-jobs/:id` · OpenAPI → TS 타입 생성 파이프라인 |
| 완료 기준 | NestJS → FastAPI 인증 호출 성공/실패 테스트 · 더미 작업 QUEUED→RUNNING→SUCCEEDED 흐름 테스트 · AI 서버 외부 포트 미노출 확인 |

### STEP 08. 실시간 Pose Estimation
| 항목 | 내용 |
|---|---|
| 선행 조건 | STEP 04, 07 |
| 목표 | 브라우저 MediaPipe 추론과 스켈레톤 렌더링 |
| 작업 | 카메라 권한·장치 선택 · Web Worker + PoseLandmarker(Lite/Full) · 모델 self-host · Canvas 오버레이 · 신뢰도 표시 · FPS/지연 계측 · Python 측 `vision` 랜드마크 추출 모듈(오프라인용) |
| 완료 기준 | 데스크톱·모바일에서 스켈레톤 표시 · FPS·검출 성공률 초기 측정값 기록 · 네트워크에 영상 바이너리 전송 없음 확인 |

### STEP 09. AI 체형 및 자세 분석
| 항목 | 내용 |
|---|---|
| 선행 조건 | STEP 06, 08 |
| 목표 | 정면 자세 측정과 저장·비교 |
| 작업 | 정규화·각도·기울기·필터·신뢰도 필터(TS+Python) · 정지 감지·3초 캡처 · `/assessments` API · `/internal/v1/posture/analyze` · 결과·비교 화면 · `DS-POSE-ANGLE` 소규모 수집·평가 |
| 완료 기준 | AC-POS-01~02 통과 · 알고리즘 단위 테스트(알려진 좌표 → 기대 각도) · 각도 MAE 실측 기록 · 진단 표현 없음 검토 |

### STEP 10. 실시간 운동 분석 엔진
| 항목 | 내용 |
|---|---|
| 선행 조건 | STEP 09 |
| 목표 | 3개 동작 반복 카운트, 세션 저장, 서버 재분석 |
| 작업 | FSM + Hysteresis(TS/Python) · 공통 테스트 벡터 · Sequence Normalization · DTW(Python, 기본 구현) · 템플릿 기준 동작 등록 · 운동 화면 · `/motion/sessions` API · `motion-analysis` 작업 · `DS-REP` 수집·평가 |
| 완료 기준 | AC-MOT-01~03 통과 · 반복 MAE·중복 카운트율 실측 기록 · TS/Python 테스트 벡터 100% 일치 · 실시간 경로 LLM 호출 없음 |

### STEP 11. 딥러닝 동작 분류 모델 학습
| 항목 | 내용 |
|---|---|
| 선행 조건 | STEP 10, 데이터 수집 동의서·공개 데이터 라이선스 확인 |
| 목표 | 데이터셋 구축부터 서비스 연동까지 |
| 작업 | 랜드마크 추출 · 라벨링 · 피험자 단위 분할 · baseline · 1D CNN/LSTM · 결과 비교 · 모델 카드 · `ModelVersion` 등록 · `/internal/v1/motion/classify` · 세션 후 `plannedMotionMatch` · 세션 완료 시 정규화 좌표 업로드 |
| 완료 기준 | 모델 비교 표 실측 기입 · Confusion Matrix · Data Leakage 방지 검증(분할 파일에 피험자 중복 없음 테스트) · 한계 문서화 · 서비스에서 모델 버전 표시 |

### STEP 12. AI 보행 분석
| 항목 | 내용 |
|---|---|
| 선행 조건 | STEP 07, 09 |
| 목표 | 보행 영상 비동기 분석 |
| 작업 | Presigned 업로드 · `gait-analysis` 작업 · Heel Strike 검출 · 시간 지표·좌우 비교 · 원본 즉시 삭제 + Lifecycle · 결과·비교 화면 · `DS-GAIT` 평가 |
| 완료 기준 | AC-GAIT-01 통과 · 걸음 수 오차 실측 기록 · 거리·속도 지표 미표시 확인 |

### STEP 13. Socket.IO 및 운동 세션 관리
| 항목 | 내용 |
|---|---|
| 선행 조건 | STEP 07, 10 |
| 목표 | 실시간 상태·작업 진행·알림 채널 |
| 작업 | Gateway · 핸드셰이크 인증 · 룸 인가 · Redis Adapter · `motion:*`, `job:*`, `notification:new` · 업로드 실패 시 IndexedDB 재시도 · 세션 ABANDONED 처리 배치 |
| 완료 기준 | 타인 세션 룸 참여 거부 테스트 · 작업 상태 2초 이내 전달 측정 · 재연결·토큰 만료 처리 테스트 |

### STEP 14. Whisper 음성 인식
| 항목 | 내용 |
|---|---|
| 선행 조건 | STEP 07, 13 (STEP 06의 동의 관리) |
| 목표 | 상담 녹음 → 비동기 STT → 원문 확인 |
| 작업 | MediaRecorder 녹음·업로드 · `/consultations` API · `speech-transcription` 작업 · faster-whisper 통합 · 용어 프롬프트·후처리 사전 · 원문 편집·화자 지정·확인 · 오디오 삭제 정책 · `DS-STT-KO` 평가 |
| 완료 기준 | 동의 없는 녹음 차단 테스트 · CER·RTF 실측 기록(모델 크기 비교) · 확인 후 오디오 삭제 검증 |

### STEP 15. LLM 기반 치료 기록 생성
| 항목 | 내용 |
|---|---|
| 선행 조건 | STEP 14, LLM 제공자 결정 |
| 목표 | SOAP 초안 생성·검증·승인 |
| 작업 | `LLMGateway` · PII 마스킹 · Structured Output 스키마 · 근거 검증기 · `therapy-note-generation` 작업 · 검토 화면(원문 패널·근거 팝오버·경고) · 승인·정정·공유 · Langfuse 연동 · `DS-SOAP` 평가 |
| 완료 기준 | AC-CONS-01~03 통과 · 승인 없이 APPROVED 불가 테스트 · 근거 없는 정보 발생률(검증 전/후) 실측 기록 · 비용·지연 기록 |

### — MVP 체크포인트 (권장안 A 기준) —
STEP 18(기본 대시보드·검토 대기 목록), STEP 20(MVP 지표 평가), STEP 21(권한 매트릭스 전체), STEP 22(데모 배포)의 **MVP 범위**를 수행하고 [01-project-overview.md §7.3](01-project-overview.md) 성공 기준을 확인한다.

### STEP 16. RAG 지식 검색
| 항목 | 내용 |
|---|---|
| 선행 조건 | STEP 07, 15(LLMGateway) |
| 목표 | 승인 자료 기반 출처 포함 검색 |
| 작업 | 문서 업로드·승인 흐름 · 파싱·청킹·임베딩·Qdrant · 서버 생성 필터 · Reranker · 인용 응답 · NO_ANSWER · 어시스턴트 화면 · `DS-RAG` 평가 |
| 완료 기준 | AC-RAG-01~02 통과 · 권한 위반 검색 0건 · Recall@K·MRR 실측 기록 · 문서 보관 시 벡터 삭제 테스트 |

### STEP 17. LangGraph AI Workflow
| 항목 | 내용 |
|---|---|
| 선행 조건 | STEP 15, 16 |
| 목표 | SOAP·어시스턴트를 LangGraph 워크플로우로 전환, HITL |
| 작업 | `therapy_note_workflow`, `assistant_workflow` · PostgresSaver · interrupt/resume API · Retry·오류 코드 · Langfuse trace · 장애 주입 테스트 · `DS-SAFETY` 평가 |
| 완료 기준 | STEP 15 회귀 테스트 동일 결과 · 체크포인트 재개 테스트 · Workflow 지표 실측 기록 |

### STEP 18. 환자 및 치료사 대시보드
| 항목 | 내용 |
|---|---|
| 선행 조건 | STEP 06, 10, 15 (종합판은 11·12·16 이후) |
| 목표 | 역할별 대시보드 |
| 작업 | `/dashboard/*` API · 치료사: 요약 지표·검토 대기·최근 활동·환자별 비교 그래프·AI 작업 상태 · 환자: 오늘의 운동·주간 진행·피드백 · 관리자: 운영 요약 |
| 완료 기준 | 대시보드 쿼리 범위 테스트 · p95 300ms 이내(시드 데이터 기준) · 그래프 표 대체 보기 |

### STEP 19. AI 분석 리포트 및 PDF
| 항목 | 내용 |
|---|---|
| 선행 조건 | STEP 18, 17 |
| 목표 | 리포트 생성·검토·공유·PDF |
| 작업 | 결정적 데이터 집계 · (선택) LLM 서술 + 수치 일치 검증 · PDF 렌더링(방식 STEP 19 결정: 서버 HTML→PDF 등) · 알림 |
| 완료 기준 | 서술 수치 불일치 시 차단 테스트 · 검토 전 환자 비공개 테스트 · PDF URL 만료 테스트 |

### STEP 20. AI 성능 평가 및 최적화
| 항목 | 내용 |
|---|---|
| 선행 조건 | 평가 대상 기능 구현 완료 |
| 목표 | 전체 재평가, 병목 최적화, 결과 확정 |
| 작업 | 평가 스크립트 일괄 실행 · 오류 분석 · 최적화(모델 크기·양자화·Worker·배치) · 전후 비교 · 09 문서 결과 표 확정 |
| 완료 기준 | 결과 표의 모든 구현 기능 항목에 실측값 · 미달 항목 원인·한계 기재 |

### STEP 21. 보안 및 테스트
| 항목 | 내용 |
|---|---|
| 선행 조건 | 기능 구현 완료(MVP 체크포인트에서는 MVP 범위) |
| 목표 | 보안 검증과 테스트 보강 |
| 작업 | 권한 매트릭스 전체 E2E · Playwright 핵심 시나리오 · ASVS L1 셀프 체크 · 의존성 스캔 · 로그 PII 검사 · 삭제 요청 잔존 검사 · 필드 암호화 결정·적용 |
| 완료 기준 | [08 문서 §10](08-security-privacy.md) 체크리스트 전부 통과 또는 예외 사유 기록 |

### STEP 22. AWS 배포 및 포트폴리오 정리
| 항목 | 내용 |
|---|---|
| 선행 조건 | STEP 21 |
| 목표 | 데모 배포, 포트폴리오 자료 |
| 작업 | EC2 + Docker Compose · Nginx TLS · S3 Lifecycle · 백업 · `deploy.yml` · 데모 계정·시나리오 · README 최종화(실측 결과만 인용) · 아키텍처 다이어그램·시연 영상 · 기술 회고(의사결정·한계) |
| 완료 기준 | 공개 URL에서 데모 시나리오 완주 · AI 서버 외부 미노출 확인(포트 스캔) · README에 미구현 기능을 완료로 표기하지 않음 |

---

## 3. 위험 요소와 대응

| # | 위험 | 영향 | 가능성 | 대응 |
|---|---|---|---|---|
| R1 | 1인 개발 대비 범위 과다 | 일정 지연, 미완성 | 높음 | MVP 체크포인트 우선(권장안 A), 2차 기능은 최소 범위부터 |
| R2 | 학습 데이터 부족 | 분류 모델 성능 낮음·일반화 불가 | 높음 | 동작 3+1 클래스 제한, LOSO CV, 공개 데이터 보강(라이선스 확인), 한계 정직하게 문서화 |
| R3 | 모바일 브라우저 성능·호환성(iOS Safari) | FPS 저하, 기능 불가 | 중간 | Lite 모델·해상도 하향·프레임 스킵, 기기 성능 감지, 미지원 안내 |
| R4 | TS/Python 알고리즘 불일치 | 기록 신뢰도 저하 | 중간 | 공통 테스트 벡터, 서버 재분석 `countDiscrepancy` 모니터링 |
| R5 | CPU 서버에서 Whisper·임베딩 처리 시간 과다 | 데모 지연, 비용 | 중간 | 작은 모델·int8, 오디오 길이 제한, 데모용 짧은 녹음, 필요 시 일시적 GPU 인스턴스 또는 Whisper API(동의 하) |
| R6 | LLM 환각·비용 | 기록 신뢰도, 비용 초과 | 중간 | 근거 검증기, 재시도 상한, Rate limit, 월 예산 알림, 캐싱 |
| R7 | 2D 단안 각도 정확도 한계 | 측정값 오차 | 높음 | 촬영 방향 가이드, 측정 품질 표시, MAE 공개, "추정값" 표기 |
| R8 | 의료 표현 오해(진단처럼 보임) | 신뢰·윤리 문제 | 중간 | 문구 사전·면책·리뷰 체크리스트 |
| R9 | 권한 버그로 데이터 노출 | 치명적 | 낮음~중간 | 다층 인가, 매트릭스 E2E, RAG 권한 위반 테스트 |
| R10 | 라이브러리 버전 호환성(MediaPipe, LangGraph 등 빠른 변화) | 빌드 실패 | 중간 | STEP 02 버전 고정, 단계별 도입, 업그레이드는 별도 작업 |
| R11 | 인프라 비용(EC2 메모리: Qdrant + Whisper + 앱) | 비용·성능 | 중간 | 인스턴스 사양 측정 후 선택, 2차 기능 비활성 플래그, 데모 시간대 운영 |
