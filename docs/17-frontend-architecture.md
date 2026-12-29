# 17. 프론트엔드 아키텍처 (STEP 04)

> 대상: `apps/frontend` (Next.js 16.5 App Router, React 19.3, Tailwind CSS 4.3, TypeScript 6.0)
> 관련 문서: [07 디자인 시스템](07-design-system.md) · [11 사용자 플로우](11-user-flow.md) · [18 화면 명세](18-ui-screen-specification.md) · [19 이미지 자산](19-image-assets.md) · [20 프론트엔드 검증](20-frontend-verification.md)

STEP 04의 모든 환자·치료사·관리자 화면은 **가상 데이터만 사용하는 시연 모드(Demo Mode)** 다. 실제 인증(STEP 05)과 데이터 API(STEP 06~)가 연결되기 전까지 서버의 환자·측정 데이터에 접근하지 않는다.

---

## 1. 폴더 구조

```
apps/frontend/
├── e2e/                      # Playwright E2E (환자·치료사 시나리오, 모바일)
├── playwright.config.ts
├── public/images/            # 실사 이미지 자리(현재 비어 있음, docs/19)
├── tests/                    # Vitest + Testing Library (단위·상호작용)
└── src/
    ├── app/                  # 라우트(얇은 서버 컴포넌트: 데이터 조회 → feature 컴포넌트에 전달)
    │   ├── layout.tsx        # 루트: 폰트, 메타데이터, QueryClientProvider, Toaster, 본문 건너뛰기 링크
    │   ├── fonts.ts          # Pretendard Variable(next/font/local)
    │   ├── globals.css       # 디자인 토큰(@theme), 기본 스타일, 모션 감소
    │   ├── not-found.tsx
    │   ├── dev/status/       # 개발 환경 상태(STEP 02 화면을 / 에서 이동)
    │   ├── (public)/         # 서비스 소개: / about technology solutions contact
    │   ├── (auth)/           # login register (좌우 분할 레이아웃)
    │   ├── (patient)/patient/...
    │   ├── (therapist)/therapist/...
    │   └── (admin)/admin/...
    ├── components/
    │   ├── ui/               # 범용 UI (Button, Input, Dialog, Tabs, Table …)
    │   ├── layout/           # Header, Footer, AppShell, Sidebar, Topbar, MobileNavigation, PageHeader
    │   ├── charts/           # Recharts 래퍼 + ChartFrame(단위·출처·기간·표 보기)
    │   ├── ai/               # AI 분석 화면 전용 (PoseCanvas, TranscriptViewer, TherapyNoteEditor …)
    │   ├── brand/            # Logo, FigureIllustration, ImageSlot
    │   └── providers/        # AppProvider(TanStack Query)
    ├── features/             # 화면 단위 기능 (상태·상호작용을 가진 클라이언트 컴포넌트 대부분이 여기)
    │   ├── home auth patient therapist admin
    │   ├── posture motion gait speech rehabilitation knowledge reports
    │   └── dev-status        # STEP 02 기존 기능(변경 없음)
    ├── hooks/                # use-demo-playback, use-table-state, use-media-query
    ├── lib/                  # api-client(STEP 02), env, cn, pose, image-assets, query-client
    ├── mocks/                # 시연 픽스처(가상 데이터)
    ├── repositories/         # 데이터 접근 인터페이스 + Demo 구현
    ├── stores/               # Zustand (UI·시연 세션·토스트·시연 계획)
    ├── types/domain.ts       # 화면 ViewModel (shared-types 확장)
    └── utils/format.ts       # 날짜·측정값 포맷(Asia/Seoul 고정)
```

요구 구조와의 차이

| 요구 폴더 | 반영 |
|---|---|
| `features/therapy-notes` | 상담 원문과 SOAP 편집이 한 업무 화면이므로 `features/speech/consultation-workspace.tsx`에 통합했다. 일지 목록은 라우트 페이지에서 렌더링한다. |
| `styles/` | 토큰과 전역 스타일은 Tailwind v4 방식대로 `app/globals.css`(`@theme`)에 둔다. 별도 CSS 파일이 필요해지면 추가한다. |

---

## 2. Route Group 구조

| 그룹 | 레이아웃 | 경로 | 특징 |
|---|---|---|---|
| `(public)` | `PublicLayout` (투명→흰색 전환 헤더 + 푸터) | `/`, `/about`, `/technology`, `/solutions`, `/contact` | 의료 AI 기업 홈페이지형 에디토리얼 레이아웃 |
| `(auth)` | 좌우 분할(좌: 브랜드 비주얼, 우: 폼) | `/login`, `/register` | 실제 인증 미연결, 데모 진입은 별도 영역 |
| `(patient)` | `AppShell role=patient` (흰 사이드바, 큰 글씨, 모바일 하단 내비게이션) | `/patient/**` | 최대 폭 1200px |
| `(therapist)` | `AppShell role=therapist` (네이비 사이드바, 상단 환자 검색, 고밀도) | `/therapist/**` | 최대 폭 1600px |
| `(admin)` | `AppShell role=admin` (진한 운영 도구 테마, mono 표기) | `/admin/**` | 임상 내용 미표시 |
| — | 단독 | `/dev/status` | 개발 환경 확인(실제 health API 호출) |

- 동적 경로(`[id]`)는 모두 `generateStaticParams`로 시연 ID를 미리 렌더링한다(Cache Components 규칙: params를 빌드 시점에 확정). 시연 데이터에 없는 ID는 `notFound()` → 404.
- `useSearchParams`(환자 검색 `?q=`, 계획 등록 `?patient=`)를 쓰는 컴포넌트와 렌더링 중 무작위 ID를 만드는 `useFieldArray` 폼은 `<Suspense>` 경계 안에서 렌더링한다.
- 빌드 결과: 51개 page 파일 → 99개 경로 프리렌더(정적 + Partial Prerender).

---

## 3. 컴포넌트 아키텍처

### 3.1 계층

```mermaid
flowchart TB
    R["app/**/page.tsx<br/>(서버 컴포넌트, async)"] -->|repositories.* 조회| REPO["repositories (Demo)"]
    REPO --> M["mocks/* (가상 픽스처)"]
    R -->|props 직렬화| F["features/* <br/>(대부분 'use client')"]
    F --> AI["components/ai"]
    F --> CH["components/charts (lazy)"]
    F --> UI["components/ui"]
    R --> L["components/layout"]
    F --> ST["stores (Zustand)"]
```

- **페이지는 얇게**: 페이지는 저장소에서 데이터를 가져와 feature 컴포넌트에 넘기는 일만 한다. 화면 로직은 `features/*`에, 범용 UI는 `components/*`에 둔다.
- **Client Component 최소화**: 이벤트·브라우저 API·상태가 필요한 컴포넌트에만 `"use client"`를 붙였다. 순수 표시용(`Panel`, `Badge`, `Table`, `Metric`, `PoseCanvas`, `LandmarkOverlay`, `JointMetricTable`, `ReportView`, `PostureResultView`, `ChartFrame` 등)은 서버 컴포넌트로 렌더링된다.
- **아이콘·함수는 직렬화 경계를 넘지 않는다**: 내비게이션 설정(`nav-config.ts`)은 클라이언트 컴포넌트가 직접 import 한다.

### 3.2 주요 컴포넌트 목록

| 영역 | 컴포넌트 |
|---|---|
| ui (32) | Button/ButtonLink, Input, Textarea, Select, Checkbox, Radio/RadioCard, Switch, DatePicker, Dialog, Drawer, Dropdown, Tabs, Table(TableContainer/THead/TBody/TR/TH/TD), Pagination, Badge, Avatar, Tooltip, Toast(Toaster), Alert, Skeleton, Spinner, EmptyState, ErrorState, ProgressBar, Breadcrumb, SearchInput, Field, Panel, Metric, StatusBadge, DemoBadge/DemoNotice/Disclaimer, PendingBadge/IntegrationPending |
| layout | Header, Footer, PublicLayout, PatientLayout, TherapistLayout, AdminLayout(AppShell), Sidebar, MobileNavigation, Topbar, PageHeader, DemoModeBanner, UserMenu |
| charts | LineChart, BarChart, DonutChart, ComparisonChart, TimeSeriesChart, ChartFrame, ChartTooltip, lazy(동적 import) |
| ai | AnalysisStatus, CameraViewport, PoseCanvas, LandmarkOverlay, JointMetricTable, ConfidenceIndicator, MeasurementQuality, MotionCounter, AIProcessingTimeline, AudioRecorderPanel, TranscriptViewer, TherapyNoteEditor, EvidenceChip/CitationCard(EvidenceCitation), ApprovalPanel, ModelVersionInfo |
| brand | Logo, LogoMark, LogoLight, LogoDark, FigureIllustration, ImageSlot |

### 3.3 접근성 구현 방식

| 요구 | 구현 |
|---|---|
| Modal Focus Trap | 네이티브 `<dialog>.showModal()` — 배경 inert·포커스 가두기·Esc 닫기를 브라우저가 보장, 닫으면 이전 포커스로 복귀 |
| 탭·메뉴 키보드 | WAI-ARIA Tabs(←→ Home End, 자동 활성화), Menu Button(↑↓ Home End Esc) |
| 폼 | 모든 입력에 `<label>` 연결, 오류는 `aria-invalid` + `aria-describedby` + `role="alert"` + ⚠ 기호(색만으로 구분하지 않음) |
| 상태 알림 | `AnalysisStatus`·횟수·검색 결과 수·토스트는 `aria-live` |
| 차트 | `ChartFrame`이 제목·단위·출처·기간을 텍스트로 제공하고 "표로 보기"(`<details>` + `<table>`)로 수치 대체 |
| 가로 스크롤 표 | `role="region"` + `aria-label` + `tabIndex=0`(키보드 스크롤 가능) |
| 본문 건너뛰기 | 루트 레이아웃 첫 요소 "본문으로 건너뛰기" |
| 모션 감소 | `prefers-reduced-motion`에서 모든 애니메이션·전환 0.01ms |

---

## 4. 상태 관리 전략

| 종류 | 도구 | 위치 | 비고 |
|---|---|---|---|
| UI 상태 | Zustand | `stores/ui-store.ts` | 모바일 메뉴 열림, 사이드바 접힘 |
| 시연 세션 | Zustand + `sessionStorage` | `stores/demo-session-store.ts` | 선택한 데모 역할. **인증이 아니다** — 서버 권한을 부여하지 않고 화면 표시에만 쓴다 |
| 시연 중 등록한 계획 | Zustand(메모리) | `stores/demo-plan-store.ts` | 새로고침하면 사라짐. 실제 저장은 STEP 06 |
| 토스트 | Zustand | `stores/toast-store.ts` | `toast.success/error/info` |
| 서버 데이터 | TanStack Query | `lib/query-client.ts`, `features/dev-status` | 현재 실제 API는 health 계열뿐(`/dev/status`, `/admin/system`). 데이터 API 연결 시 같은 방식으로 훅을 추가 |
| 폼 | React Hook Form + Zod | `features/auth`, `features/rehabilitation` | 스키마 = 검증 규칙의 단일 기준 |
| 화면 내 상호작용 | React state | 각 workspace | 자세 분석 상태 기계, 운동 세션 재생, 원문 편집 등 |

---

## 5. Demo Repository 구조

```mermaid
flowchart LR
    P["page.tsx"] --> I["repositories/index.ts<br/>export const repositories"]
    I --> T["repositories/types.ts<br/>PatientRepository · AssessmentRepository · MotionRepository · GaitRepository<br/>RehabPlanRepository · ConsultationRepository · ReportRepository<br/>ScheduleRepository · KnowledgeRepository · AdminRepository"]
    I --> D["repositories/demo.ts<br/>demoRepositories (source: 'demo')"]
    D --> M["mocks/*.ts"]
    I -.->|STEP 05~06 이후 추가| A["Api*Repository<br/>(api-client.ts 사용)"]
```

- 모든 메서드는 `Promise`를 반환한다(실제 API와 같은 사용법). 데모 구현은 `structuredClone`으로 복사본을 반환해 화면에서 수정해도 픽스처가 바뀌지 않는다.
- **Api 구현은 아직 만들지 않았다.** 해당 백엔드 API가 없으므로 동작하지 않는 가짜 요청 코드를 두지 않는다.
- 픽스처 규칙: 고정 날짜(시연 기준일 2026-12-28), Seed와 같은 이름 규칙(`가상 환자 NN`, `DEMO-P-NNN`, `데모 치료사 A1`), 결정적 난수(시계열이 빌드마다 같음), 레코드마다 `origin: { synthetic: true, source }`.
- 시연 로그인 사용자: 환자 = 가상 환자 01(DEMO-P-001), 치료사 = 데모 치료사 A1. 환자 화면의 모든 데이터는 가상 환자 01에 연결된다.

---

## 6. 실제 API 연결 계획

| 단계 | 연결 대상 | 프론트엔드 작업 |
|---|---|---|
| STEP 05 | 인증(JWT)·RBAC | 로그인·가입 폼 submit → `/auth/*`, 데모 진입은 개발/시연 배포에서만 노출(`NEXT_PUBLIC_DEMO_MODE`), 레이아웃에 세션 가드 |
| STEP 06 | 환자·배정·재활 계획 CRUD | `ApiPatientRepository`, `ApiRehabPlanRepository` 추가 → `repositories/index.ts` 교체, 계획 폼 저장 연결, TanStack Query 훅·무효화 |
| STEP 08 | 카메라 + MediaPipe Pose | `CameraViewport`에 `getUserMedia`(사용자 버튼 동작 후에만), `PoseCanvas`에 실시간 랜드마크, 자세 측정 저장 |
| STEP 09~11 | 실시간 운동 분석·반복 계산·분류 | `LiveMotionViewModel`에 실제 프레임 입력, `countRepetitions` 엔진 공유, 세션 complete API |
| STEP 12 | 보행 영상 분석 | 업로드(Presigned URL) → `GAIT_ANALYSIS` AIJob 진행 → `GaitWorkspace` 결과 |
| STEP 13 | AI 작업 큐 | `AIJobsTable`·`AIProcessingTimeline`에 실제 상태(폴링/소켓) |
| STEP 14~15 | Whisper STT·SOAP LLM | `AudioRecorderPanel`(MediaRecorder), `TranscriptViewer`·`TherapyNoteEditor` 저장·승인 API |
| STEP 16~17 | 지식 검색(RAG) | `KnowledgeRepository.ask` 교체(응답 타입 `KnowledgeAnswer` 유지) |
| STEP 19 | PDF 리포트 | `ReportView`의 PDF 버튼 활성화 |

---

## 7. 성능

| 항목 | 적용 |
|---|---|
| 차트 지연 로딩 | Recharts는 `components/charts/lazy.tsx`의 `next/dynamic`으로 차트가 있는 화면에서만 별도 청크 로드(로딩 중 같은 크기 Skeleton). 홈페이지의 분석 미리보기 그래프는 Recharts 없이 SVG 경로로 그림 |
| 이미지 | `ImageSlot`은 실사 자산이 등록되면 `next/image`(`fill` + `sizes` + 고정 비율 컨테이너 → CLS 방지)로 렌더링. 현재는 SVG 일러스트 |
| 폰트 | Pretendard 가변 폰트 로컬 번들(외부 네트워크 불필요), `display: swap`, 2MB라 preload 끔 |
| 정적 렌더링 | 시연 데이터 화면도 빌드 시 프리렌더 |
| 카메라·마이크 | 이 단계에서는 어떤 경로에서도 `getUserMedia`/`MediaRecorder`를 호출하지 않음. 연결 시 사용자 버튼 동작 후에만 실행하도록 상태 기계에 `CAMERA_PERMISSION_REQUIRED` 단계를 둠 |
| AI 모델 | 가중치 다운로드 없음(MediaPipe·PyTorch·Whisper 미도입) |

---

## 8. 추가 라이브러리

| 패키지 | 버전 | 용도 / 이유 |
|---|---|---|
| react-hook-form | 7.94.0 | 폼 상태(로그인·가입·재활 계획, `useFieldArray` 순서 변경) |
| zod | 4.6.7 | 입력 검증 스키마 |
| @hookform/resolvers | 7.0.24 | RHF ↔ Zod 연결 |
| recharts | 3.11.3 | 데이터 시각화(요구 기술) |
| react-is | 19.3.1 | Recharts peer dependency(React 19와 같은 버전) |
| lucide-react | 1.94.0 | 아이콘(텍스트 라벨과 함께 사용) |
| pretendard (dev) | 1.3.9 | 한글·라틴 폰트 파일(OFL-1.1). 빌드 시 next/font/local로 번들 |
| @playwright/test (dev) | 1.66.1 | E2E. 로컬은 설치된 Edge 채널 사용 |

UI 라이브러리(Radix, shadcn, MUI 등)는 도입하지 않았다. Dialog·Tabs·Dropdown 등은 네이티브 요소 + ARIA 패턴으로 직접 구현했다. Yarn 격리 정책(7일 미만 패키지 차단)에 맞춰 7일 이상 지난 버전으로 고정했다.

---

## 9. STEP 05 변경: 실제 인증 연동

| 항목 | 변경 |
|---|---|
| API 클라이언트 | `lib/backend-api.ts`의 `api` — credentials:include, CSRF 자동, 401 → Refresh 1회(Single Flight + Web Locks) → 재시도 1회, 복구 불가 401은 세션 만료 처리. `backendApi`(health)는 그대로 |
| 인증 상태 | `stores/auth-store.ts`(Zustand, persist 없음) — 토큰 미저장 |
| 인증 기능 | `features/auth/` — `api/auth.api.ts`(인증·계정·기관·담당 환자 API), `hooks.ts`(로그인·로그아웃·기관 전환·상태 복원·safeNext), `auth-gate.tsx`(인증 확인 중·로그인 필요·권한 없음·세션 만료·서버 오류 화면), `login-form.tsx`·`register-form.tsx`(실제 API), `invite-accept.tsx`(`/invite#token=`) |
| 계정 설정 | `features/account/account-settings.tsx` — 프로필·비밀번호 변경·세션 목록/종료·모든 기기 로그아웃 |
| 셸 모드 | `components/layout/shell-frame.tsx`·`shell-mode.tsx` — **시연 모드**(데모 진입, API 미호출)와 **실제 인증 모드**(AuthGate) 분리. `ModeSwitch`로 화면별 실제/시연 콘텐츠 선택 |
| 실제 데이터 화면 | 계정 설정(환자·치료사·관리자), `/admin` 기관 통계, `/admin/users` 구성원·초대, `/admin/audit-logs`, `/therapist/patients` 상단 담당 환자, `/patient/profile` |
| 시연 유지 화면 | 운동·측정·보행·상담·리포트·지식 검색 등 임상 화면(STEP 06 이후 API 연결) — 실제 로그인 상태에서도 "STEP 06 연결 전 시연 데이터" 배너 표시 |
| Demo Repository | 변경 없음(임상 화면은 계속 `repositories`의 Demo 구현 사용) |

라우팅·보호 흐름은 [21 §12](21-authentication-architecture.md), 세션 처리는 [23 §6](23-session-management.md) 참고.
