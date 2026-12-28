# 20. 프론트엔드 검증 (STEP 04)

> 검증일: 2026-12-28 · 환경: Windows 11, Node 24.20.0, Yarn 4.19.0, Microsoft Edge(Playwright channel `msedge`), 로컬 PostgreSQL 18.6
> 아래 결과는 모두 실제로 실행한 명령의 결과다. 실행하지 못한 항목은 §6에 따로 적었다.

## 1. 정적 검사·빌드

| 검사 | 명령 | 결과 |
|---|---|---|
| TypeScript (전체 워크스페이스) | `corepack yarn typecheck` | ✅ 오류 0 |
| ESLint (frontend, `--max-warnings=0`) | `corepack yarn lint:frontend` | ✅ 오류·경고 0 |
| oxlint (backend) | `corepack yarn lint:backend` | ✅ |
| Next.js Production Build | `corepack yarn build:frontend` | ✅ 51개 page 파일 → 99개 경로 프리렌더(정적 + Partial Prerender) |
| Backend Build | `corepack yarn build:backend` | ✅ |

## 2. 테스트

| 구분 | 결과 | 내용 |
|---|---|---|
| Frontend 단위·상호작용 (Vitest) | ✅ 43 / 43 | 기존 11 + 신규 32: 인증·계획 Zod 스키마, 반복 계산·PAUSED 비저장, 포즈 기하, 지식 검색 분류(BLOCKED/GROUNDED/NO_ANSWER), Demo 데이터 정책(모델 미평가·example.test 이메일·synthetic 표식·복사본 반환·실패 작업 유지), 포맷(측정 불가≠0), Tabs 키보드, Dialog 접근성 이름, 로그인 성공 미주장, 가입 역할 2종, 환자 표 검색·필터·정렬(aria-sort)·페이지네이션 |
| E2E (Playwright, Edge) | ✅ 10 / 10 | 아래 §2.1 |
| Shared types | ✅ 38 / 38 | |
| Backend (Vitest) | ✅ 71 / 71 | |
| DB 통합 테스트 (`remove_test`) | ✅ 48 / 48 | |
| Prisma | ✅ `migrate status`: up to date · `db:drift`: No difference | 마이그레이션 파일 변경 없음 |
| AI Server (pytest) | ✅ 53 passed | ruff check 통과 · 계약 스키마 `--check` 최신 |

### 2.1 E2E 시나리오

| 파일 | 시나리오 |
|---|---|
| `patient-journey.spec.ts` | 홈 → 서비스 체험하기 → 환자 데모 → 나의 재활 운동 → AI 운동 분석(CREATED → IN_PROGRESS → PAUSED(UI) → 재개 → COMPLETED) → 수행 기록(실패 필터) |
| | AI 자세 분석: 카메라 시작 → CAMERA_PERMISSION_REQUIRED → 권한 안내 Dialog → READY → CAPTURING → COMPLETED, 후면 → LOW_CONFIDENCE |
| | AI 정보 검색: 진단 질문 → "답변 제한", 촬영 질문 → "승인 자료 근거" + [시연 자료] 출처 |
| `therapist-journey.spec.ts` | 홈 → 체험하기 → 치료사 데모 → 환자 검색(DEMO-P-001) → 상세 → 자세 측정 탭 → 상담 및 치료 일지 탭 → 상담 기록 → 근거 칩 → 원문 강조 → 승인 Dialog → "치료사 승인 기록" |
| | 재활 계획: 필수값·날짜 오류 → 입력 → 운동 추가 → 순서 변경 → 활성화 → 목록에 반영 |
| | 관리자: AI 작업 FAILED 필터 → 상세 Dialog(오류 코드) |
| `mobile.spec.ts` (390px) | 공개 헤더 메뉴 Drawer(Esc 닫기) · 환자 하단 내비게이션(aria-current) + 더보기 Drawer · 환자 목록 모바일 전환 + 가로 스크롤 없음 · 상담 화면 탭 전환 |

실행: `corepack yarn build:frontend` 후 `PLAYWRIGHT_CHANNEL=msedge corepack yarn workspace @remove/frontend test:e2e` (설정이 `next start --port 3100`을 띄우거나 기존 서버를 재사용).

## 3. 반응형·접근성 검수

### 3.1 자동 점검 (Playwright 스크립트, 실제 브라우저)

53개 경로(404 포함) × 4개 너비(390 · 768 · 1024 · 1440px) = **212회**, 최종 **문제 0건**.

점검 항목: HTTP 상태, 가로 스크롤(`scrollWidth > clientWidth`), 페이지당 `<h1>` 정확히 1개, alt 없는 `<img>`, 이름 없는 `<button>`, 레이블 없는 입력, 콘솔 오류·페이지 오류. 환자 상세 7개 탭은 390·768px에서 탭마다 별도로 가로 스크롤을 확인했다(0건).

### 3.2 색 대비 (WCAG 2.x 상대 휘도 계산)

| 조합 | 대비 | 결과 |
|---|---|---|
| ink #172B42 / surface | 14.38 | ✅ |
| ink-2 #5B6B80 / surface · canvas | 5.44 · 5.11 | ✅ |
| ink-3 #5F6E85 / surface · canvas | 5.18 · 4.87 | ✅ (초안 #64748B는 canvas 4.47 ✗ → 조정) |
| primary #1664E8 / surface, 흰 글자 / primary | 5.22 | ✅ |
| 흰 글자 / navy, navy-300 / navy | 15.66 · 7.08 | ✅ |
| success / success-50, warning / warning-50 | 4.57 · 4.65 | ✅ |
| 배지 위험 텍스트 #B91C1C / danger-50 | 5.66 | ✅ (기존 #DC2626은 4.23 ✗ → 조정) |
| ai #5B4BC4 / ai-50 | 5.69 | ✅ |
| 최종 CTA 보조 문구(흰색) / primary | 5.22 | ✅ (기존 #DBE8FF 4.23 ✗ → 조정) |

차트 팔레트는 dataviz 검증 스크립트로 확인했다: `#1664E8, #C0397E, #8A6D00` — 명도 대역·채도·CVD 인접 ΔE(최소 11.9)·일반 시각 ΔE(22.6)·배경 대비 3:1 모두 통과. 상태색(성공·경고·위험)과 AI 보라는 시리즈 색으로 쓰지 않는다.

### 3.3 시각 검수 (스크린샷 확인)

`docs/assets/step04/`에 우선 검수 12개 화면의 데스크톱(1440×900)·모바일(390×844) 스크린샷 24장을 저장했다.

| # | 화면 | 파일 |
|---|---|---|
| 1 | 서비스 소개 홈 | `01-home-*.png` |
| 2 | 로그인 | `02-login-*.png` |
| 3 | 환자 홈 | `03-patient-home-*.png` |
| 4 | 치료사 대시보드 | `04-therapist-dashboard-*.png` |
| 5 | 환자 상세 관리 | `05-patient-detail-*.png` |
| 6 | AI 자세 분석(측정 완료 상태) | `06-posture-*.png` |
| 7 | AI 운동 분석(진행 중 일시 정지) | `07-motion-*.png` |
| 8 | AI 보행 분석 | `08-gait-*.png` |
| 9 | AI 치료 일지 | `09-therapy-note-*.png` |
| 10 | 재활 계획 등록 | `10-plan-form-*.png` |
| 11 | AI 지식 검색 | `11-knowledge-*.png` |
| 12 | 분석 리포트 | `12-report-*.png` |

확인한 항목: 텍스트 잘림, 요소 겹침, 이미지 비율, 정렬, 차트 가독성(축 단위·기준선·범례), AI 상태 표시, 반응형 전환(사이드바 → 하단 내비게이션/Drawer, 3단 → 탭), 브랜드 일관성.

## 4. 발견한 문제와 해결

| # | 문제 | 원인 | 해결 |
|---|---|---|---|
| 1 | `/therapist/plans/[id]` 프로덕션 빌드 실패 | `useFieldArray`가 렌더링 중 `crypto.randomUUID()` 호출 → Cache Components 프리렌더 규칙 위반 | 폼을 `<Suspense>` 경계 안에서 렌더링 |
| 2 | 기존 DevStatusPanel 테스트 포함 jest-dom 매처 미등록(`Invalid Chai property`) | 부수효과 import `@testing-library/jest-dom/vitest`가 러너의 `expect`에 등록되지 않음(의존성 추가 후 발생) | `tests/setup.ts`에서 `expect.extend(matchers)`로 직접 등록 + 타입 선언 `tests/jest-dom.d.ts` |
| 3 | `/admin/ai-jobs` 390px 가로 스크롤 555px | 표 셀의 `sr-only`(absolute) 텍스트가 스크롤 컨테이너 밖 기준으로 배치 | `[role="region"] { position: relative }` |
| 4 | 자세 측정 결과·환자 상세 자세 탭 390px 가로 스크롤 188px | 그리드 열의 기본 `min-width: auto`가 표 최소 폭만큼 늘어남 | `grid-cols-1` + `min-w-0` |
| 5 | 환자 홈 "최근 수행 기록" 모바일에서 운동명이 한 글자씩 줄바꿈 | flex-wrap 행에서 이름 칸이 최소 폭 없이 축소 | 이름 칸 `min-w-[11rem]` → 좁으면 다음 줄로 |
| 6 | 리포트 비교 막대 축이 150°에서 시작 | 차이를 과장하는 잘린 막대 축 | 0°부터 표시, 세부 차이는 옆 표로 |
| 7 | 색 대비 3건 4.5:1 미만 | §3.2 | 토큰·배지·CTA 색 조정 |
| 8 | 일러스트 인물이 머리만 떠 있고 Hero에서 두 인물이 겹침 | 목 연결선 없음, 배율 과다 | 목 선 추가, 중심 기준 축소(0.9), 인물 간격 조정 |
| 9 | 분석 화면 "DEMO SKELETON" 라벨이 하단 안내 바에 가려짐 | 라벨 위치 | 상단 중앙으로 이동 |
| 10 | 오늘 세션 시각이 시연 현재 시각(09:30) 이후(19:40) | 픽스처 시간 | 08:10으로 수정 |
| 11 | ESLint `set-state-in-effect`, 쉼표 표현식 경고 | 코드 스타일 | 이벤트 핸들러로 이동, 블록 문으로 변경 |

## 5. 기존 기능 회귀 확인

| 항목 | 결과 |
|---|---|
| NestJS Health (실제 실행 `node dist/main.js`) | `/health/live` 200 · `/health/database` 200(schemaVersion `20261228050944_init_remove_schema`) · `/health/ready` 503(postgres up, redis down — Redis 미설치) · `/health/ai` 503(AI 서버 미실행). STEP 03과 동일, 로그에 비밀번호 없음 |
| PostgreSQL 연결·마이그레이션 | 연결 정상, migrate status up to date, drift 없음, 마이그레이션 파일 미변경 |
| 개발 상태 화면 | `/dev/status`로 이동 후 실제 backend 호출 확인(Backend 정상 · PostgreSQL up · Redis/AI down을 그대로 표시) |
| FastAPI | pytest 53 통과. uvicorn 실행은 이 PC의 Windows 스마트 앱 컨트롤(_ctypes 차단)로 불가 — STEP 02~03과 동일, CI(Linux)에서 검증 |
| NestJS → FastAPI 통신 | backend 테스트(스텁 AI 서버) 통과. 실제 프로세스 간 통신은 위 사유로 이 PC에서 미확인 |
| Docker | 이 PC에 Docker 없음 → `docker compose build`는 CI에서 확인 필요. 폰트는 `node_modules/pretendard`에서 번들되며 Dockerfile의 `yarn install --immutable`이 devDependency까지 설치하므로 빌드 경로는 동일 |

## 6. 실행하지 못한 검증 / 아직 구현되지 않은 기능

- 실제 카메라·마이크 입력, MediaPipe·Whisper·LLM·RAG 추론 — 이번 단계 범위 밖(미구현). 분석 화면은 모두 시연 데이터.
- 실제 로그인·회원 등록·JWT, 데이터 저장 — STEP 05~06.
- 스크린 리더(NVDA 등) 실기기 낭독 테스트, axe 같은 전용 접근성 엔진 검사 — 미실행(구조 점검과 대비 계산만 수행).
- Safari·Firefox·실제 모바일 기기 — 미확인(Edge/Chromium 엔진만).
- E2E는 CI에 아직 넣지 않았다(Linux CI에서는 `npx playwright install chromium` 단계 추가 필요).
- 컨테이너 런타임·Redis 성공 경로·uvicorn 로컬 실행 — 이전 단계와 같은 환경 제약.
