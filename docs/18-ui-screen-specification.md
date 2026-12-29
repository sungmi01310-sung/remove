# 18. UI 화면 명세 (STEP 04)

> 구현 상태 기준
> - **DESIGNED** — 설계만 있음 · **DEMO_READY** — 가상 데이터로 화면·상호작용 동작 · **IMPLEMENTED** — 실제 로직 구현(서버 연동 불필요한 기능) · **INTEGRATION_PENDING** — 화면은 있으나 실제 API/모델 연결 대기 · **VERIFIED** — 실제 데이터·서비스로 검증 완료
>
> AI 추론이 연결되지 않은 화면은 VERIFIED로 표시하지 않는다. 현재 VERIFIED는 실제 backend health API를 호출하는 2개 화면뿐이다.

---

## 1. 전체 페이지 목록과 구현 상태

### 1.1 공개·인증

| 경로 | 화면 | 상태 | 비고 |
|---|---|---|---|
| `/` | 서비스 소개 홈 (10개 섹션) | IMPLEMENTED | 정적 콘텐츠. 사진 자리는 일러스트(docs/19) |
| `/about` | 서비스 소개·프로젝트 범위 | IMPLEMENTED | |
| `/technology` | AI 기술 5종 + 기술별 구현 상태·연동 단계 | IMPLEMENTED | 정확도·임상 수치 없음 |
| `/solutions` | 환자·치료사·관리자 솔루션 | IMPLEMENTED | |
| `/contact` | 이용 안내·개인정보 처리 안내 | IMPLEMENTED | 허위 연락처·사업자 정보 없음 |
| `/login` | 로그인 + 데모 체험 진입 | IMPLEMENTED(검증) / INTEGRATION_PENDING(인증) | 형식 검증만, 전송 안 함 → STEP 05 |
| `/register` | 회원가입 (환자/치료사, 초대 코드, 필수 동의) | IMPLEMENTED(검증) / INTEGRATION_PENDING(등록) | ADMIN 선택지 없음 |
| `/dev/status` | 개발 환경 상태 | VERIFIED | STEP 02 화면을 `/`에서 이동. 실제 health API |

### 1.2 환자 (`/patient`)

| 경로 | 화면 | 상태 | 실제 연결 |
|---|---|---|---|
| `/patient` | 홈: 오늘 운동·최근 수행·예정 일정·치료사 피드백·최근 자세 측정·빠른 AI 분석 | DEMO_READY | STEP 06 |
| `/patient/exercises` | 나의 재활 운동(계획) | DEMO_READY | STEP 06 |
| `/patient/exercises/[id]` | 운동 안내(참고 동작·주의 사항) | DEMO_READY | STEP 06 · 유지 운동 측정 STEP 10 |
| `/patient/motion/[id]` | **AI 운동 분석** | DEMO_READY (AI: INTEGRATION_PENDING) | STEP 08~11 |
| `/patient/assessments` | 자세 측정 기록 | DEMO_READY | STEP 08 |
| `/patient/assessments/new` | **AI 자세 분석** | DEMO_READY (AI: INTEGRATION_PENDING) | STEP 08 |
| `/patient/assessments/[id]` | 자세 측정 결과 | DEMO_READY | STEP 08 |
| `/patient/gait` | **AI 보행 분석** | DEMO_READY (AI: INTEGRATION_PENDING) | STEP 12 |
| `/patient/schedule` | 재활 일정 | DEMO_READY | STEP 06 |
| `/patient/history` | 수행 기록(차트·필터) | DEMO_READY | STEP 09 |
| `/patient/reports`, `/[id]` | 분석 리포트 | DEMO_READY | STEP 19(PDF) |
| `/patient/assistant` | **AI 정보 검색** | DEMO_READY (RAG: INTEGRATION_PENDING) | STEP 16~17 |
| `/patient/notifications` | 알림 | DEMO_READY | STEP 06 |
| `/patient/settings` | 화면·알림 설정, 동의 관리, 삭제 요청 안내 | DEMO_READY / INTEGRATION_PENDING(동의 변경) | STEP 05~06 |
| `/patient/profile` | 내 정보 | DEMO_READY | STEP 05 |

### 1.3 치료사 (`/therapist`)

| 경로 | 화면 | 상태 | 실제 연결 |
|---|---|---|---|
| `/therapist` | 대시보드: 업무 지표 띠(시연 수치), 검토 대기, 운동 수행, 측정 기록, 날짜별 일정, AI 작업 상태 | DEMO_READY | STEP 06·13 |
| `/therapist/patients` | 환자 목록(검색·필터·정렬·페이지네이션, 모바일 목록 전환) | DEMO_READY | STEP 06 |
| `/therapist/patients/[id]` | **환자 상세** 7개 탭 | DEMO_READY | STEP 06~ |
| `/therapist/assessments`, `/new`, `/[id]` | 초기 측정 목록·새 측정(자세 분석 작업 공간)·상세 | DEMO_READY | STEP 08 |
| `/therapist/plans` | 재활 계획 목록(시연 중 등록한 계획 포함) | DEMO_READY | STEP 06 |
| `/therapist/plans/new`, `/[id]` | **재활 계획 등록·수정** | DEMO_READY (검증: IMPLEMENTED) | STEP 06 |
| `/therapist/exercise-records` | 운동 수행 현황 | DEMO_READY | STEP 09 |
| `/therapist/gait` | 보행 분석(환자 전환) | DEMO_READY | STEP 12 |
| `/therapist/consultations` | 상담 목록 | DEMO_READY | STEP 14 |
| `/therapist/consultations/[id]` | **AI 상담 기록·치료 일지** | DEMO_READY (STT·LLM: INTEGRATION_PENDING) | STEP 14~15 |
| `/therapist/notes`, `/[id]` | AI 치료 일지 목록·검토 | DEMO_READY | STEP 15 |
| `/therapist/reports`, `/[id]` | 분석 리포트 | DEMO_READY | STEP 19 |
| `/therapist/knowledge` | 지식 검색 + 자료 목록 | DEMO_READY / INTEGRATION_PENDING(업로드·색인) | STEP 16~17 |
| `/therapist/schedule` | 일정 관리 | DEMO_READY / INTEGRATION_PENDING(등록) | STEP 06 |
| `/therapist/settings` | 설정 | DEMO_READY | STEP 05 |

### 1.4 관리자 (`/admin`)

| 경로 | 화면 | 상태 |
|---|---|---|
| `/admin` | 운영 요약 | DEMO_READY |
| `/admin/organizations` | 기관 관리 | DEMO_READY |
| `/admin/users` | 사용자 관리(초대·역할 변경은 STEP 05) | DEMO_READY / INTEGRATION_PENDING |
| `/admin/ai-jobs` | AI 작업 모니터링(필터·상세 Dialog) | DEMO_READY (큐: STEP 13) |
| `/admin/models` | 모델 버전 관리 — 전 모델 "미평가" | DEMO_READY |
| `/admin/system` | 시스템 상태 | VERIFIED (실제 health API) |
| `/admin/audit-logs` | 감사 로그 | DEMO_READY |

---

## 2. 사용자별 내비게이션

| 역할 | 데스크톱 | 모바일(lg 미만) |
|---|---|---|
| 환자 | 흰 사이드바(16px, 48px 행): 홈 · 나의 재활 운동 · AI 자세 분석 · AI 보행 분석 · 재활 일정 · 수행 기록 · 분석 리포트 · AI 정보 검색 / 계정: 알림 · 설정 | 하단 고정 5칸: 홈 · 운동 · 자세 측정 · 기록 · 더보기(전체 메뉴 Drawer). 본문 하단 여백으로 콘텐츠를 가리지 않음 |
| 치료사 | 네이비 사이드바(업무/기록/기타 그룹): 대시보드 · 환자 관리 · 초기 측정 · 재활 계획 · 운동 수행 현황 · 보행 분석 / 상담 관리 · AI 치료 일지 · 분석 리포트 · 지식 자료 / 일정 관리 · 설정. 상단 환자 검색(→ 환자 목록 `?q=`) | 상단 메뉴 버튼 → Drawer |
| 관리자 | 진한 운영 도구 사이드바: 운영 요약 · 기관 관리 · 사용자 관리 / AI 작업 모니터링 · 모델 버전 관리 · 시스템 상태 · 감사 로그 | 상단 메뉴 버튼 → Drawer |
| 공통 | 상단: 시연 모드 배너, 시연 배지, 알림, 사용자 정보, 사용자 메뉴(설정 · 다른 역할 데모로 전환 · 시연 모드 종료) | |

공개 헤더: 서비스 소개 · AI 기술 · 솔루션 · 이용 안내 | 로그인 · 체험하기. 홈 Hero 위에서는 투명, 스크롤(24px+) 또는 하위 페이지에서는 흰 배경. 모바일은 메뉴 버튼 → Drawer.

---

## 3. 핵심 AI 화면 데이터 구조

### 3.1 AI 자세 분석 (`PostureWorkspace`)

- 레이아웃: 좌 65% 영상(`CameraViewport` + `PoseCanvas`) / 우 35% 결과. 1280px 미만은 세로 배치.
- 화면 상태: `IDLE → CAMERA_PERMISSION_REQUIRED → READY → CAPTURING(3초, 90프레임 표시) → PROCESSING → COMPLETED | LOW_CONFIDENCE`, 관절 미검출 시 `ERROR`. 시연 시나리오 선택(정상/낮은 신뢰도/오류)으로 모든 상태를 재현.
- 데이터: `PostureAssessmentDetail` = shared-types `AssessmentView` + `landmarks: Landmark[]`(33점, IMAGE_NORMALIZED) + `validFrameRatio` + `origin`.
- 지표: `SHOULDER_TILT`, `PELVIS_TILT`, `LEFT/RIGHT_ELBOW_ANGLE`, `LEFT/RIGHT_KNEE_ANGLE`, `BODY_CENTER_OFFSET`(docs/15 카탈로그). 측정 실패는 `value=null` → "측정 불가".
- 결과 저장은 토스트로 "저장되지 않음"을 알림(STEP 08).

### 3.2 AI 운동 분석 (`MotionWorkspace`)

- 상단 운동 계획 정보 → 중앙 영상 + 우측 측정값 → 하단 관절 각도 시계열.
- `LiveMotionViewModel`: `status`(MotionSessionStatus | `PAUSED`), `serverStatus`(PAUSED → IN_PROGRESS), `elapsedMs`, `repetitions`, `targetRepetitions`, `currentSet/targetSets`, `currentAngle`, `targetAngle`, `startAngle`, `validFrameRatio`, `connection`.
- `PAUSED`는 화면 상태다. DB Enum(`CREATED/IN_PROGRESS/COMPLETED/FAILED/CANCELLED`)은 변경하지 않았다(테스트로 확인).
- 반복 계산 `countRepetitions`: 치료사 입력 시작·목표 각도 + 히스테리시스 상태 기계. 인식 실패(null) 프레임은 세지 않는다. 시연 시계열은 `syntheticAngleSeries`(결정적 난수).
- 세션 종료 시 유효 프레임 60% 미만이면 `FAILED`(횟수 미확정).

### 3.3 AI 보행 분석 (`GaitWorkspace`)

- `GaitAnalysisDetail` = shared-types `GaitResultView` + `kneeSeries`(좌/우 °, ms) + `stepEvents` + `durationMs/frameRate/validFrameRatio/conditions`.
- 재생 컨트롤(재생·이전/다음 걸음), 프레임 타임라인(걸음 이벤트 눈금), 좌우 무릎 각도 Line, 좌우 주기 Bar, 이전 측정 Comparison(같은 단위 ms만).
- 거리·속도·진단 필드 없음. 결과의 한계(2D 추정 등)를 함께 표시.

### 3.4 AI 상담 기록·치료 일지 (`ConsultationWorkspace`)

- 1280px 이상: 좌(상담 정보·음성) / 중(원문) / 우(SOAP·승인), 미만: 탭.
- `ConsultationRecord.segments: TranscriptSegmentView[]` — 화자 라벨은 확인된 구간에만, `origin`(STT | MANUAL_EDIT | SYNTHETIC).
- `TherapyNoteRecord` = shared-types `TherapyNoteView` + 수정 이력. 모든 SOAP 항목은 `evidenceSegmentIds`를 가진다. 근거 칩 → 원문 강조·위치 이동.
- AI 초안(보라 3px 라인 + "AI 초안 · 치료사 검토 전")과 승인 기록(녹색 라인 + "치료사 승인 기록")을 시각적으로 구분.
- 검토 요청 → 승인(확인 Dialog) / 반려(사유 5자 이상 필수). 시연 상태에서만 변경.
- 녹음 버튼은 상태 전이만 시연(마이크 미사용), 파일 선택은 이름·크기만 표시(전송 안 함), 재생은 오디오 없이 원문 위치 이동.

### 3.5 재활 계획 (`PlanForm`)

- Zod 스키마 `planSchema`: 필수값, 종료일 ≥ 시작일, 세트 1~10, 횟수 1~100, 유지 1~600초, 기준 각도 0~180°, 반복형은 횟수·유지형은 시간 필수, 항목 1~8개.
- `useFieldArray` 추가·삭제·위/아래 이동, 단위 표시(세트·회·초·°), 수행 요일 토글.
- 임시 저장(DRAFT)·활성화(ACTIVE, 확인 Dialog) → 시연 store에 저장 → 계획 목록에 "이번 시연에서 저장" 배지.
- 목표 값은 치료사 입력. AI가 처방 값을 만들지 않는다.

### 3.6 AI 지식 검색 (`KnowledgeAssistant`)

- 좌(대화 기록) / 중(질문·응답) / 우(검색 문서·출처).
- `KnowledgeAnswer.type`: `GROUNDED`(출처 필수) · `DATA`(내 계획 데이터) · `NO_ANSWER`(근거 없음, 추측 안 함) · `BLOCKED`(진단·처방·약물 요청).
- `KnowledgeCitation`: 문서 제목·버전·페이지·발췌·점수(시연 고정값). 문서는 모두 "[시연 자료]".
- 응답 생성 중 상태(900ms), 오류 상태(오류를 정상 응답으로 대체하지 않음).

### 3.7 분석 리포트 (`ReportView`)

- 대상 환자·측정 기간·수집 조건·이전/최근 비교(0°부터 같은 축)·주별 세션·반복 횟수·데이터 품질(기준 60%)·최근 세션 각도 시계열·보행 기록·상담 요약·치료사 피드백·모델/알고리즘 버전(미연결 표시)·검토 상태·PDF(비활성, STEP 19).
- 개선율·치료 성공률 같은 판정 수치를 계산하지 않는다. 차이는 부호 있는 수치로만 표시.

---

## 4. 공통 상태 표현

| 상태 | 표현 |
|---|---|
| Loading | `Skeleton`(같은 크기), `Spinner`, 차트 지연 로딩 Skeleton |
| Empty | `EmptyState`(다음 행동 제시), 차트는 그래프를 그리지 않음 |
| Error | `ErrorState`(오류 코드 표시), STT 실패·AI 작업 실패는 실패 그대로 |
| Success | Toast(4초), 상태 배지 |
| Offline | 운동 화면 "연결: 시연 모드(서버 미연결)" 표시. 실제 재연결·IndexedDB 보관은 STEP 09 |
| Disabled | 비활성 사유를 텍스트로 표시(예: PDF "비활성: PDF 생성 미연동(STEP 19)") |
| Pending Review | `StatusBadge` 검토 대기, 대시보드 검토 대기 목록 |
| Not Implemented | `PendingBadge`/`IntegrationPending` — "STEP NN 연동 예정" |

---

## 5. STEP 05 구현 상태 변경

| 경로 | 이전 | STEP 05 |
|---|---|---|
| `/login` | IMPLEMENTED(검증만) | **VERIFIED** — 실제 로그인, 역할별 이동, 실패·요청 제한·비활성 계정 메시지(E2E) |
| `/register` | IMPLEMENTED(검증만) | **VERIFIED** — 실제 환자 가입(역할 선택 제거, 초대 코드 필드 제거 → 치료사는 `/invite`), 시연용 임시 약관 표시 |
| `/invite` (신규) | — | **VERIFIED** — 치료사 초대 미리보기·수락(E2E) |
| `/patient/**`, `/therapist/**`, `/admin/**` 접근 | 시연 모드만 | **VERIFIED** — AuthGate(로그인 필요·권한 없음·세션 만료·서버 오류), 데모 진입 시 시연 모드 |
| `/patient/settings`, `/therapist/settings`, `/admin/settings`(신규) | DEMO_READY | **VERIFIED**(실제 모드) — 프로필·비밀번호·세션 |
| `/admin/users` | DEMO_READY | **VERIFIED**(실제 모드) — 구성원·소속 활성/비활성·치료사 초대 |
| `/admin/audit-logs`, `/admin` 통계 | DEMO_READY | **IMPLEMENTED**(실제 모드, 자기 기관 데이터) |
| `/therapist/patients` 상단 담당 환자 | — | **VERIFIED**(실제 모드, E2E) — 하단 표는 시연 데이터 |
| `/patient/profile` | DEMO_READY | **VERIFIED**(실제 모드, `GET /patients/me`) |
| 그 밖의 임상 화면 | DEMO_READY | DEMO_READY 유지(INTEGRATION_PENDING: STEP 06~) |

사용자 메뉴(실제 모드): 내 계정 설정 · 다른 기관으로 전환(복수 소속 시) · 로그아웃(서버 확인 후 상태·캐시 정리, 실패 시 재시도 안내).
