# 07. 디자인 시스템 및 UI/UX 가이드

> STEP 01에서 가이드로 작성했고, **STEP 04에서 실제 토큰(Tailwind v4 `@theme`)과 공통 컴포넌트로 구현했다.** 구현 결과와 초안 대비 변경점은 아래 §0에 정리했으며, §1 이후의 원칙은 그대로 유효하다.
> 구현 코드: `apps/frontend/src/app/globals.css`, `src/components/**` · 아키텍처: [17](17-frontend-architecture.md) · 화면 명세: [18](18-ui-screen-specification.md) · 검증: [20](20-frontend-verification.md)

---

## 0. STEP 04 구현 반영

### 0.1 브랜드 컬러 (최종 토큰)

| Tailwind 토큰 | 값 | 용도 | 초안 대비 |
|---|---|---|---|
| `primary` | `#1664E8` | 주요 버튼·링크·선택·차트 1번 시리즈 | 동일 |
| `primary-hover` | `#1255C8` | hover/pressed (흰 글자 대비 6.65) | `#0F4FBF` → STEP 04 지정값 |
| `primary-50` / `primary-100` | `#EAF2FF` / `#D6E5FF` | 정보 배경·선택 행 | Light Blue 지정값 |
| `navy` / `navy-800` / `navy-700` / `navy-300` | `#12243B` / `#1A3150` / `#284565` / `#9FB0C6` | 헤더·사이드바·Hero·다크 패널 / 다크 배경 보조 텍스트 | 단계 추가 |
| `canvas` | `#F6F8FB` | 앱 배경 | 동일 |
| `surface` | `#FFFFFF` | 패널·표·입력 | 동일 |
| `ink` | `#172B42` | 본문 (14.38:1) | 동일 |
| `ink-2` | `#5B6B80` | 보조 텍스트 (흰 배경 5.44, canvas 5.11) | 지정값 `#64748B` 대신 진하게 조정 |
| `ink-3` | `#5F6E85` | 캡션·플레이스홀더 (canvas 4.87) | `#64748B`는 canvas 위 4.47로 미달 → 조정 |
| `line` / `line-strong` / `grid` | `#E2E8F0` / `#CBD5E1` / `#E8EDF3` | 구분선·입력 테두리·차트 격자 | Border 지정값 |
| `success` / `success-50` | `#15803D` / `#ECF7EF` | 저장 완료·유효 (제한적으로만) | STEP 04 지정값 |
| `warning` / `warning-50` | `#B45309` / `#FEF5E7` | 품질 보통·확인 필요 | STEP 04 지정값 |
| `danger` / `danger-50` | `#DC2626` / `#FDECEC` | 오류·실패 (배지 텍스트는 `#B91C1C`, 5.66:1) | STEP 04 지정값 + 배지 대비 보정 |
| `ai` / `ai-50` | `#5B4BC4` / `#F1EFFB` | **AI 초안 표식 전용** | 동일 |
| (시연 표식) | `#FFF7E0` · `#FFFBEB` 배경 / `#5C3B00` · `#7A4A00` 텍스트 | 시연 모드 배너·배지·안내 | 신규 |

- 민트·청록·녹색을 브랜드 색으로 쓰지 않는다. 녹색은 성공 상태에만 쓴다.
- 차트 시리즈: `#1664E8` → `#C0397E` → `#8A6D00` 고정 순서(CVD 검증 통과), 이전 값 같은 맥락 값은 회색 `#9FB0C6`, 기준선은 `#5B6B80` 점선. 좌/우 비교는 색 + 실선/점선을 함께 쓴다.

### 0.2 타이포그래피

- 폰트: **Pretendard Variable**(OFL-1.1, npm `pretendard`)을 `next/font/local`로 로컬 번들. 라틴은 Pretendard 내장(Inter 기반). Fallback: `system-ui, Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR`. 외부 폰트 CDN을 사용하지 않아 오프라인 CI에서도 빌드된다.
- 스케일(모바일은 `clamp()`로 축소):

| 토큰 | 크기 | 사용 |
|---|---|---|
| `text-hero` | 40 → 72px | 홈 Hero |
| `text-page` | 28 → 36px | 페이지 제목 |
| `text-section` | 24 → 32px | 섹션 제목 |
| `text-sub` | 18 → 21px | 부제 |
| 본문 | 15~17px (환자 화면 16~17px) | |
| 캡션 | 12~13px (환자 화면 주요 정보에는 사용하지 않음) | |
| `text-metric-xl` | 56px tabular | 운동 횟수 |

- 숫자는 `tabular` 유틸리티(tabular-nums), 한글 줄바꿈은 `word-break: keep-all`.

### 0.3 간격·모서리·그림자·레이아웃

- 4px 기반 Tailwind 기본 스케일(4·8·12·16·20·24·32·40·48·64·80·96).
- Radius: 배지 4px(`rounded-sm`), 버튼·입력 6px(`rounded-md`), 패널·모달 8px(`rounded-lg`), 이미지 컨테이너 최대 12px. 캡슐형 버튼 없음(원형은 아바타·상태 점·타임라인 점만).
- 그림자: 모달·드롭다운·토스트·떠 있는 HUD에만 사용.
- 최대 폭: 공개 페이지 1280px(`container-page`), 환자 1200px, 치료사 1600px, 관리자 1440px.
- 브레이크포인트 검수: 390 · 768 · 1024 · 1440px(docs/20).

### 0.4 모션

메뉴·헤더 전환, 버튼 hover, Dialog fade, Drawer slide(200ms), 횟수 증가 강조(200ms scale), 진행률 너비 전환만 사용. `prefers-reduced-motion: reduce`에서는 모든 애니메이션·전환을 0.01ms로 줄인다.

### 0.5 로고

- `Logo`(워드마크): "RE" + 위아래로 쌓인 **두 개의 사각 점(콜론)** + "MOVE". 회복(RE)과 움직임(MOVE)을 잇는 연결점을 표현하며, 의료 십자가를 쓰지 않는다. CSS 텍스트로 구현해 작은 크기에서도 선명하다.
- `LogoDark`(흰 배경용, 콜론 Primary) / `LogoLight`(네이비·사진 배경용, 콜론 `#7FB0FF`) / `LogoMark`(정사각 "R" + 콜론, 사이드바·파비콘용 SVG).

### 0.6 컴포넌트 매핑 (§3 가이드 → 구현)

| §3 가이드 | 구현 |
|---|---|
| Button | `Button`, `ButtonLink` (primary/secondary/ghost/danger/inverse × sm/md/lg) |
| Input/Select/Textarea | `Input`(단위 표시), `Select`(네이티브), `Textarea`, `DatePicker`(네이티브 date), `Checkbox`, `Radio`/`RadioCard`, `Switch`, `SearchInput`, `Field`(레이블·도움말·오류 연결) |
| DataTable | `Table` 프리미티브 + `features/therapist/patient-table`(정렬·필터·페이지네이션·모바일 목록) |
| Panel | `Panel` |
| Tabs | `Tabs`(underline/segmented) |
| StatusBadge | `StatusBadge`(계획·일지·AI 작업·세션·측정·리포트·지표·모델·일정 Enum → 기호 + 라벨 + 색) |
| MetricDisplay | `Metric`(변화량은 "+1.2°" 중립 텍스트) |
| TrendChart / ComparisonChart | `LineChart`, `TimeSeriesChart`, `BarChart`, `DonutChart`, `ComparisonChart` + `ChartFrame` |
| CameraStage | `CameraViewport` + `PoseCanvas` + `LandmarkOverlay` |
| AIDraftBlock / EvidencePopover | `TherapyNoteEditor`(보라 3px 라인 + "AI 초안 · 치료사 검토 전"), `EvidenceChip`, `CitationCard` |
| Disclaimer | `Disclaimer`, `DemoNotice`, `DemoBadge` |
| JobProgress | `AIProcessingTimeline`, `ProgressBar`, `AnalysisStatus` |
| EmptyState / Toast | `EmptyState`, `ErrorState`, `Toast`(성공 4초, 오류는 수동 닫기) |
| ConsentDialog | `Dialog` 기반 카메라 사용 안내(자세 분석). 실제 동의 저장은 STEP 05 |

### 0.7 §5 IA 변경

STEP 04 요구 라우팅에 맞춰 경로를 조정했다(예: `/patient/exercise/:planItemId` → `/patient/motion/[id]`, `/patient/assessment` → `/patient/assessments/new`, `/patient/records` → `/patient/history`, `/therapist/review` → 대시보드 "검토 대기" + `/therapist/notes`, `/therapist/templates` → 계획 폼의 운동 선택). 최종 경로 목록은 [18 화면 명세](18-ui-screen-specification.md) §1.

---

## 1. 브랜드 방향

### 1.1 키워드

| 키워드 | 해석 |
|---|---|
| **정확함 (Precise)** | 수치·그래프가 주인공. 장식보다 데이터 가독성 |
| **신뢰 (Trustworthy)** | 절제된 블루, 다크 네이비 타이포, 정돈된 정렬. 과장된 AI 표현 없음 |
| **회복 (Recovery)** | 환자 화면은 따뜻하고 단순하게. 진행 상황을 긍정적이되 사실적으로 |
| **인간 중심 (Human-in-the-loop)** | AI 생성물은 항상 "초안"으로 명확히 구분, 승인 주체를 표시 |

### 1.2 톤 앤 보이스

- 진단·판정 어휘 금지: "비정상", "질환", "교정 필요", "위험" 대신 → "이전 측정보다 1.2° 차이", "목표 각도에 도달했어요"
- 환자: 존댓말, 짧은 문장, 한 화면 한 행동 ("휴대폰을 옆에 세워 주세요")
- 치료사: 간결한 전문 용어, 단위 명시
- AI 표기: "AI 초안", "AI가 정리한 내용 — 치료사 검토 전" (반짝이 아이콘·마법 지팡이 등 금지)

### 1.3 금지·지양 목록

| 금지/지양 | 대안 |
|---|---|
| 민트색 과다 사용 | 블루 단일 포인트 + 상태색은 기능적 용도로만 |
| 모든 콘텐츠를 동일한 카드로 구성 | 섹션 구분은 여백·구분선·타이포 위계로. 카드는 독립 객체(환자 1명, 세션 1개)에만 |
| 과도한 그라데이션 | 단색 면. 그라데이션은 사용하지 않음(차트 영역 채움의 투명도 변화만 예외) |
| 의미 없는 AI 장식(글로우, 파티클, 신경망 일러스트) | 실제 측정 화면·데이터를 비주얼로 사용 |
| 배지·아이콘 남발 | 상태가 의사결정에 영향을 줄 때만 배지. 아이콘은 텍스트 레이블 동반 |
| 과도한 둥근 모서리 | radius 최대 8px (버튼·입력 6px) |
| 대시보드처럼 보이는 서비스 소개 페이지 | 소개(랜딩) 페이지는 에디토리얼 레이아웃: 큰 실사 이미지 + 문제·해결 서술 + 실제 화면 캡처 |

---

## 2. 디자인 토큰

### 2.1 컬러

**브랜드·중립**

| 토큰 | 값 | 용도 |
|---|---|---|
| `color.primary.600` | `#1664E8` | **Primary** — 주요 버튼, 링크, 선택 상태, 차트 기본 시리즈 |
| `color.primary.700` | `#0F4FBF` | hover/pressed |
| `color.primary.50` | `#EAF1FD` | 선택 행 배경, 정보 배너 배경 |
| `color.navy.900` | `#12243B` | **Deep Navy** — 헤더, 사이드바, 랜딩 히어로 텍스트 |
| `color.text.primary` | `#172B42` | **Text** — 본문 |
| `color.text.secondary` | `#4A5D75` | 보조 텍스트 (Surface 대비 ≥ 4.5:1 검증 필요) |
| `color.text.tertiary` | `#6B7C93` | 캡션·플레이스홀더 (대비 검증 후 확정) |
| `color.bg` | `#F6F8FB` | **Background** — 앱 배경 |
| `color.surface` | `#FFFFFF` | **Surface** — 패널, 테이블, 입력 |
| `color.border` | `#DCE3EC` | 구분선, 입력 테두리 |
| `color.border.strong` | `#B8C4D3` | 강조 테두리 |

**상태 (기능적 용도로만)**

| 토큰 | 값(초안) | 용도 |
|---|---|---|
| `color.success` | `#1E7F4F` | 저장 완료, 목표 도달 |
| `color.warning` | `#B35C00` | 측정 품질 FAIR, 확인 필요 |
| `color.danger` | `#C2342B` | 오류, 삭제, 실패 |
| `color.info` | `#1664E8` | Primary와 공유 |
| `color.ai` | `#5B4BC4` | **AI 생성 콘텐츠 표식 전용**(초안 영역 좌측 3px 라인·라벨). 다른 용도 금지 |

> 상태색은 텍스트·아이콘과 함께 사용하며 색만으로 의미를 전달하지 않는다(색각 이상 고려).

**차트 팔레트(초안)**
- 단일 시리즈: Primary `#1664E8`
- 좌/우 비교: 좌 `#1664E8`, 우 `#12243B`(Navy) + 선 스타일(실선/점선) 병행
- 목표·기준선: `#B35C00` 점선
- 다중 시리즈(최대 5): STEP 04에서 대비·색각 시뮬레이션 검증 후 확정
- 배경 그리드: `#E8EDF3`, 축 텍스트 `#4A5D75`

### 2.2 타이포그래피

| 항목 | 값 |
|---|---|
| 한글/라틴 기본 | **Pretendard** (Variable, self-host) |
| 숫자 | Pretendard `font-variant-numeric: tabular-nums` — 측정값·표 정렬 |
| 코드/ID | `JetBrains Mono` 또는 시스템 mono (관리자 로그 화면만) |

| 토큰 | 크기/행간 | 굵기 | 용도 |
|---|---|---|---|
| `display` | 40/48 | 700 | 랜딩 히어로 |
| `h1` | 28/36 | 700 | 페이지 제목 |
| `h2` | 22/30 | 600 | 섹션 제목 |
| `h3` | 18/26 | 600 | 패널 제목 |
| `body-lg` | 18/28 | 400 | **환자 화면 본문** |
| `body` | 16/24 | 400 | 기본 본문 |
| `body-sm` | 14/20 | 400 | 치료사 테이블, 보조 정보 |
| `caption` | 12/16 | 500 | 캡션, 축 레이블 (환자 화면 사용 금지) |
| `metric-xl` | 48/52 | 700 tabular | 실시간 운동 횟수 |
| `metric-lg` | 32/40 | 600 tabular | 주요 측정값 |
| `metric` | 20/28 | 600 tabular | 테이블 내 강조 수치 |

### 2.3 간격·레이아웃

| 토큰 | 값 |
|---|---|
| spacing scale | 4, 8, 12, 16, 20, 24, 32, 40, 48, 64 (px) |
| radius | `sm` 4px (배지·태그), `md` 6px (버튼·입력), `lg` 8px (패널·모달) — 그 이상 금지 |
| shadow | `sm`: `0 1px 2px rgba(18,36,59,.06)`, `md`: `0 4px 12px rgba(18,36,59,.08)` (모달·드롭다운만) |
| grid | 데스크톱 12col / gutter 24, 태블릿 8col / 20, 모바일 4col / 16 |
| breakpoints | `sm` 360, `md` 768, `lg` 1024, `xl` 1440 |
| 최대 콘텐츠 폭 | 앱 1440px, 랜딩 본문 1200px |
| 터치 영역 | 최소 44px (환자 화면 주요 버튼 48px+) |

### 2.4 모션

- 기본 전환 150~200ms ease-out. 화면 전환 애니메이션 최소화.
- 운동 중 피드백(횟수 증가)만 짧은 강조(scale 1.0→1.08→1.0, 200ms).
- `prefers-reduced-motion` 준수.

---

## 3. 공통 컴포넌트 가이드

| 컴포넌트 | 변형 | 규칙 |
|---|---|---|
| Button | primary / secondary(outline) / ghost / danger, size sm·md·lg | 한 영역에 primary 1개. 아이콘 단독 버튼은 `aria-label` 필수 |
| Input / Select / Textarea | default / error / disabled | 레이블 항상 표시(플레이스홀더로 대체 금지), 오류 메시지 하단 |
| DataTable | 정렬, 고정 헤더, 행 선택 | 치료사 환자 목록·세션 목록. 숫자 우측 정렬·tabular |
| Panel | 제목 + 액션 + 본문 | 섹션 컨테이너. 카드 남용 대신 Panel + 구분선 |
| Tabs | underline 스타일 | 환자 상세 |
| StatusBadge | 상태 enum 매핑 | `DRAFT`(AI 색 라인 + "검토 전"), `APPROVED`("승인됨"), `QUEUED/RUNNING/FAILED` |
| MetricDisplay | 값 + 단위 + 변화량 + 신뢰도 | 변화량은 ▲▼ 기호 대신 "+1.2°" 텍스트, 색은 중립(개선/악화 판정 색 사용 금지) |
| TrendChart | Recharts Line/Area | 기준선(목표 각도) 옵션, 툴팁에 측정 일시·품질 |
| ComparisonChart | 좌/우, 이전/현재 | 같은 축 스케일 고정 |
| CameraStage | 비디오 + Canvas 오버레이 + 가이드 실루엣 + 상태 바 | 실시간 화면 핵심 컴포넌트(아래 4.3) |
| AIDraftBlock | AI 생성 콘텐츠 컨테이너 | 좌측 `color.ai` 3px 라인, 상단 "AI 초안 · 치료사 검토 전" 라벨, 근거 보기 토글 |
| EvidencePopover | 근거 세그먼트 표시 | SOAP 문장 클릭 → 원문 세그먼트 하이라이트 |
| Disclaimer | 측정·AI 화면 하단 고정 | "참고용 측정값이며 의학적 진단이 아닙니다." |
| JobProgress | AI 작업 상태 | 단계 텍스트 + 진행률, 실패 시 재시도 안내 |
| EmptyState | 데이터 없음 | 다음 행동 1개 제시 |
| ConsentDialog | 동의 요청 | 목적·보관기간·철회 방법·외부 전송 여부를 명시, 기본 미체크 |
| Toast | success / error | 4초, 오류는 수동 닫기 |

---

## 4. 사용자별 UI/UX 방향

### 4.1 환자 (모바일 우선)

- 하단 탭 4개: **홈(오늘의 운동)** · 기록 · 측정 · 내 정보
- 홈: 오늘 할 운동 목록 → 큰 "시작" 버튼. 진행률은 "3개 중 1개 완료" 텍스트 + 단순 바
- 운동 화면: 가로 모드 권장 안내, 화면 대부분은 카메라, 횟수는 `metric-xl`
- 피드백: 치료사 피드백은 홈 상단에 최근 1건
- 실패 상황 안내는 원인 + 해결 행동: "다리가 화면에서 잘렸어요. 한 걸음 뒤로 가 주세요."
- 글자 크기 확대 설정(본문 18→20px)

### 4.2 치료사 (데스크톱 우선, 정보 밀도 높음)

- 좌측 사이드바: 대시보드 · 환자 · 검토 대기(카운트) · 운동 템플릿 · 지식 자료(E2)
- 환자 상세: 상단 요약 바(가명, 출생연도, 담당 기간, 활성 계획) + 탭(개요 · 계획 · 측정 · 운동 기록 · 상담/기록)
- 검토 대기: 좌 목록 / 우 상세(분할 화면). SOAP 편집기 좌측에 원문 세그먼트 패널
- 비교 그래프: 기간 선택 + 템플릿 선택, 목표 각도 기준선
- 키보드 탐색(테이블 ↑↓, 승인 단축키는 확인 대화상자 동반)

### 4.3 실시간 분석 화면 (CameraStage)

```
┌──────────────────────────────────────────────┬──────────────────┐
│                                              │  세트 2 / 3       │
│          [카메라 영상 + 스켈레톤 오버레이]       │                  │
│                                              │      7 / 10      │ ← metric-xl
│   추적 관절 강조(Primary), 나머지 관절 회색      │                  │
│   현재 각도 라벨이 관절 옆에 표시                │  현재 각도 112°   │
│                                              │  목표 60° 도달 ✓  │
│                                              │  ─────────────   │
│                                              │  [각도 미니 그래프] │
├──────────────────────────────────────────────┴──────────────────┤
│ 상태: 측정 중 · 인식 품질 좋음 · 24 FPS        [일시정지] [종료]   │
└─────────────────────────────────────────────────────────────────┘
```
- 모바일: 상단 영상, 하단 오버레이 패널(횟수·각도)
- 인식 실패 시 영상 위 반투명 안내 레이어(원인·해결)
- 스켈레톤 색: 신뢰도 높음 Primary, 낮음 회색 점선

### 4.4 관리자

- 표 중심. 사용자·배정·감사 로그·AI 작업. 임상 내용 필드는 UI에 존재하지 않음.
- 파괴적 작업(비활성화, 역할 변경)은 사유 입력 + 확인 대화상자.

---

## 5. 페이지 구성 (IA)

```mermaid
flowchart TB
    ROOT["/"] --> LAND["/ (랜딩: 서비스 소개)"]
    ROOT --> LOGIN["/login"]
    ROOT --> REG["/register?code="]

    ROOT --> P["/patient"]
    P --> P1["/patient (홈: 오늘의 운동, 피드백)"]
    P --> P2["/patient/exercise/:planItemId (실시간 운동)"]
    P --> P3["/patient/assessment (자세 측정)"]
    P --> P4["/patient/gait (보행 업로드, E2)"]
    P --> P5["/patient/records (운동·측정 기록)"]
    P --> P6["/patient/assistant (AI 정보 검색, E2)"]
    P --> P7["/patient/settings (프로필, 동의, 삭제 요청)"]

    ROOT --> T["/therapist"]
    T --> T1["/therapist (대시보드)"]
    T --> T2["/therapist/patients"]
    T2 --> T21["/therapist/patients/:id (개요·계획·측정·운동·상담 탭)"]
    T21 --> T22["/therapist/patients/:id/consultations/:cid (원문·SOAP 편집)"]
    T --> T3["/therapist/review (검토 대기)"]
    T --> T4["/therapist/templates"]
    T --> T5["/therapist/knowledge (E2)"]
    T --> T6["/therapist/reports/:id (E2)"]

    ROOT --> A["/admin"]
    A --> A1["/admin (운영 요약)"]
    A --> A2["/admin/users"]
    A --> A3["/admin/assignments"]
    A --> A4["/admin/ai-jobs (E2)"]
    A --> A5["/admin/audit-logs"]
```

### 5.1 랜딩 페이지 구성 (에디토리얼)

1. 히어로: 실사 재활 이미지(라이선스 확보 스톡 또는 직접 촬영) + 슬로건 + "데모 체험" 버튼
2. 문제: 병원 밖 재활의 공백 — 짧은 서술 3개(아이콘 대신 번호·타이포)
3. 작동 방식: 실제 앱 화면 캡처(실시간 분석, 치료사 검토 화면) + 설명
4. AI 기술: 사용 기술과 **직접 구현 범위**를 구분해 서술, 평가 결과 링크(측정 완료 시)
5. 안전 원칙: "진단하지 않습니다 / 치료사가 결정합니다 / 영상은 기기에서 처리됩니다"
6. 면책 문구 + 푸터

> 실사 이미지는 라이선스가 확인된 것만 사용하며, 실제 환자처럼 보이는 AI 생성 이미지는 사용하지 않는다.

---

## 6. 접근성 체크리스트

- [ ] 텍스트 대비 4.5:1, 큰 텍스트 3:1
- [ ] 키보드로 모든 기능 접근, 포커스 링 표시(`2px Primary` outline)
- [ ] 그래프에 표 형식 대체 보기 제공
- [ ] 실시간 횟수 변경은 `aria-live="polite"`
- [ ] 카메라 거부 시 대체 안내(설정 방법)
- [ ] 폼 오류 메시지 `aria-describedby` 연결
