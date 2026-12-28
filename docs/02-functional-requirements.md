# 02. 기능 요구사항 명세

> 요구사항 ID 규칙: `FR-<영역>-<번호>` (기능), `NFR-<영역>-<번호>` (비기능)
> 우선순위: **M** = MVP, **E2** = 2차 확장, **E3** = 3차 심화
> 인수 조건(AC)은 Given / When / Then 형식이며, 각 구현 단계의 테스트 케이스 기준이 된다.

---

## 1. 역할 및 권한 매트릭스

### 1.1 역할 정의

| 역할 | 범위 | 설명 |
|---|---|---|
| `PATIENT` | 본인 | 자신의 데이터만 조회·생성 |
| `THERAPIST` | 소속 기관 + **활성 `CareAssignment`가 있는 환자** | 배정 환자의 임상·운동 데이터 관리 |
| `ADMIN` | 소속 기관 (운영 메타데이터) | 계정·역할·배정·기관 관리. **임상 내용(측정값, 상담 원문, 치료 기록 본문)은 조회 불가** |

> 기관 생성은 `ADMIN` 중 `User.isPlatformAdmin = true`인 계정만 가능하다 (데모에서는 시드 계정 1개). 별도의 4번째 역할을 만들지 않고 플래그로 처리한다.

### 1.2 리소스별 권한 매트릭스

범례: C=생성, R=조회, U=수정, D=삭제/비활성, A=승인, — =불가, (own)=본인 것만, (assigned)=배정 환자만, (meta)=식별·상태 메타데이터만

| 리소스 | PATIENT | THERAPIST | ADMIN |
|---|---|---|---|
| Organization | R(소속) | R(소속) | CRUD (platform admin) / RU(소속) |
| User / Membership | RU(own) | RU(own) | CRUD(소속 기관), 활성/비활성 |
| Patient 프로필 | RU(own) | CRU(assigned) | R(meta) |
| CareAssignment | R(own) | R(own) | CRUD |
| Consent | CRUD(own, 철회 포함) | R(assigned) | R(meta: 동의 유형·상태만) |
| Assessment / Metric | CR(own) | CR(assigned) | — |
| ExerciseTemplate | R(배정된 계획에 포함된 것) | CRU(기관) | R |
| RehabPlan / Item | R(own) | CRU(assigned) | — |
| MotionSession / Metric | CR(own) | R(assigned) | — |
| GaitResult | CR(own) | CR(assigned) | — |
| Consultation / Transcript | — | CR(assigned) | — |
| TherapyNote | R(own, **APPROVED + 공유 설정된 것만**) | CRUA(assigned) | — |
| KnowledgeDocument | — (검색 결과로만 간접 접근) | CRU, A(기관) | R(meta) |
| AIJob | R(own 요청) | R(own 요청) | R(meta, 기관 전체) |
| AIReport | R(own, 치료사 공유 시) | CR(assigned) | — |
| ModelVersion | — | R | R |
| AuditLog | — | — | R(소속 기관) |
| Notification | R/U(읽음, own) | R/U(own) | R/U(own) |

**원칙**
1. 모든 권한은 NestJS **Guard + Service 계층**에서 검증한다. 프론트엔드 라우트 제한은 UX 목적일 뿐이다.
2. 모든 조회 쿼리는 `organizationId` 조건을 포함한다.
3. THERAPIST의 환자 데이터 접근은 `CareAssignment.status = ACTIVE` 를 매 요청 검증한다.
4. ADMIN이 임상 데이터 접근이 필요한 경우는 MVP 범위에서 지원하지 않는다 (Break-glass 기능은 3차 검토 항목).

---

## 2. 사용자별 기능 목록

### 2.1 PATIENT

| ID | 기능 | 우선순위 |
|---|---|---|
| FR-PT-01 | 내 프로필 조회·수정 (이름 표시명, 연락처 알림 설정 등 비임상 항목) | M |
| FR-PT-02 | 담당 치료사 확인 | M |
| FR-PT-03 | 내 운동 계획 및 오늘의 운동 조회 | M |
| FR-PT-04 | AI 자세 측정 (정면 MVP / 측면·후면 E2) | M |
| FR-PT-05 | 실시간 운동 분석 세션 수행 | M |
| FR-PT-06 | 보행 영상 업로드·분석 | E2 |
| FR-PT-07 | 내 운동 기록·측정 이력 확인 | M |
| FR-PT-08 | 재활 일정 확인 | M |
| FR-PT-09 | 치료사 피드백 확인 | M |
| FR-PT-10 | AI 정보 검색 (승인 자료 기반 RAG) | E2 |
| FR-PT-11 | 동의 관리 및 개인정보·데이터 삭제 요청 | M |

### 2.2 THERAPIST

| ID | 기능 | 우선순위 |
|---|---|---|
| FR-TH-01 | 담당 환자 목록 조회 (검색·정렬) | M |
| FR-TH-02 | 환자별 초기 측정 및 측정 기록 관리 | M |
| FR-TH-03 | 운동 템플릿 등록 (기준 각도·기준 동작 포함) | M |
| FR-TH-04 | 환자별 재활 운동 계획 등록·수정 (변경 이력 보관) | M |
| FR-TH-05 | 운동 수행 기록·측정 결과 조회 | M |
| FR-TH-06 | 환자별 변화 비교 (세션 간 그래프) | M(기본) / E2(종합) |
| FR-TH-07 | 환자에게 피드백 작성 | M |
| FR-TH-08 | 상담 녹음 및 STT 요청 | M |
| FR-TH-09 | AI 치료 기록(SOAP) 초안 생성·확인 | M |
| FR-TH-10 | 치료 기록 수정 및 승인 | M |
| FR-TH-11 | 재활 자료 등록 및 승인 (RAG 지식) | E2 |
| FR-TH-12 | AI 분석 리포트 생성·검토 | E2 |
| FR-TH-13 | 검토 대기 목록 / 대시보드 | M(목록) / E2(대시보드) |

### 2.3 ADMIN

| ID | 기능 | 우선순위 |
|---|---|---|
| FR-AD-01 | 의료기관 등록 및 관리 (platform admin) | M(시드) / E3(UI) |
| FR-AD-02 | 사용자 계정 생성(초대)·역할 관리 | M |
| FR-AD-03 | 치료사-환자 배정 관리 | M |
| FR-AD-04 | 계정 활성화·비활성화 | M |
| FR-AD-05 | AI 작업 상태 관리 (조회, 실패 작업 재시도) | E2 |
| FR-AD-06 | 시스템 오류·로그 확인 | E2 |
| FR-AD-07 | 데이터 접근 이력(감사 로그) 확인 | M(API) / E2(UI) |

---

## 3. 기능별 상세 요구사항

### 3.1 인증 / 계정 (FR-AUTH)

| ID | 요구사항 |
|---|---|
| FR-AUTH-01 | 이메일·비밀번호 로그인. 비밀번호는 bcrypt(cost ≥ 12)로 해싱한다. |
| FR-AUTH-02 | Access Token(JWT, 15분)과 Refresh Token(7일, 회전·재사용 탐지)을 발급한다. Refresh Token은 `HttpOnly; Secure; SameSite=Strict` 쿠키로 전달하고 서버에는 해시만 저장한다. |
| FR-AUTH-03 | 회원가입은 **초대 코드 기반**이다. ADMIN(또는 환자의 경우 배정된 THERAPIST)이 발급한 초대 코드 없이는 가입할 수 없다. 초대 코드에 기관·역할이 포함된다. |
| FR-AUTH-04 | 로그아웃 시 해당 Refresh Token을 폐기한다. |
| FR-AUTH-05 | 로그인 5회 연속 실패 시 15분간 해당 계정 로그인을 제한한다. |
| FR-AUTH-06 | 비활성화된 계정은 로그인 및 토큰 갱신이 불가하며, 기존 Access Token은 만료 시까지 Guard에서 `User.status` 확인으로 차단한다. |

**AC-AUTH-01** Given 유효하지 않은 초대 코드, When `POST /auth/register`, Then `400 INVITATION_INVALID`이고 사용자가 생성되지 않는다.
**AC-AUTH-02** Given 재사용된(이미 회전된) Refresh Token, When `POST /auth/refresh`, Then `401`이며 해당 토큰 패밀리 전체가 폐기된다.
**AC-AUTH-03** Given `PATIENT` 토큰, When `GET /patients`, Then `403`.

### 3.2 환자 관리 (FR-PAT / SERVICE 01)

| ID | 요구사항 |
|---|---|
| FR-PAT-01 | 환자 프로필은 가명 표시명, 출생연도(전체 생년월일 아님), 성별(선택), 관심 부위, 메모(치료사 전용)로 구성한다. 실명·주민번호·주소·연락처 원문은 수집하지 않는다. |
| FR-PAT-02 | THERAPIST는 배정 환자만 목록에 표시된다. 목록은 최근 운동일, 이번 주 계획 수행률, 검토 대기 기록 수를 포함한다. |
| FR-PAT-03 | 환자 상세는 프로필, 계획, 측정 이력, 운동 이력, 상담·치료 기록 탭으로 구성한다. |
| FR-PAT-04 | 배정 해제(`CareAssignment.status = ENDED`) 즉시 해당 치료사의 접근이 차단된다. 과거 작성한 치료 기록은 기관 보관 정책에 따라 유지되지만 해당 치료사는 조회할 수 없다. |

**AC-PAT-01** Given 치료사 A에게 배정되지 않은 환자 X, When A가 `GET /patients/X`, Then `404` (존재 여부 노출 방지)이며 감사 로그에 `ACCESS_DENIED`가 기록된다.
**AC-PAT-02** Given 배정이 `ENDED`로 변경됨, When 치료사가 즉시 재요청, Then `404`.

### 3.3 재활 계획 관리 (FR-PLAN / SERVICE 02)

| ID | 요구사항 |
|---|---|
| FR-PLAN-01 | `ExerciseTemplate`: 동작 코드(`motionType`), 이름, 설명, 촬영 방향(`FRONT`/`SIDE`), 추적 관절, 기준 각도(`startAngle`, `targetAngle`), Hysteresis 폭, 최소 반복 시간, 선택적 기준 동작 시퀀스. |
| FR-PLAN-02 | `RehabPlan`: 환자, 기간(시작·종료일), 상태(`DRAFT`/`ACTIVE`/`PAUSED`/`COMPLETED`), 메모. |
| FR-PLAN-03 | `RehabPlanItem`: 템플릿, 세트 수, 세트당 목표 횟수, 요일별 일정, **환자별 각도 기준 오버라이드**(치료사만 설정), 지시사항. |
| FR-PLAN-04 | 계획 수정 시 이전 버전을 `version` 증가와 함께 보관하고 변경자·변경 사유를 기록한다. 이미 수행된 `MotionSession`은 수행 당시의 계획 버전을 참조한다. |
| FR-PLAN-05 | 환자 화면의 "오늘의 운동"은 `ACTIVE` 계획의 해당 요일 항목과 완료 여부를 표시한다. |
| FR-PLAN-06 | 시스템(AI 포함)은 계획 항목을 생성·변경하지 않는다. 오직 THERAPIST만 생성·수정한다. |
| FR-PLAN-07 | 치료사 피드백은 `MotionSession` 또는 `RehabPlan` 단위로 작성하고 환자에게 알림을 발송한다(알림 E2, MVP는 화면 표시). |

**AC-PLAN-01** Given 활성 계획 v1, When 치료사가 목표 횟수를 수정, Then v2가 생성되고 v1은 조회 가능하며 기존 세션은 v1을 참조한다.
**AC-PLAN-02** Given PATIENT 토큰, When `PATCH /rehab/plans/:id`, Then `403`.

### 3.4 CORE AI 01 — AI 체형 및 자세 분석 (FR-POS)

| ID | 요구사항 |
|---|---|
| FR-POS-01 | 카메라 권한 요청, 장치 선택(전/후면 카메라), 해상도 협상(목표 1280×720, 최소 640×480). |
| FR-POS-02 | 촬영 방향 선택 `FRONT`(M) / `SIDE`, `BACK`(E2). 촬영 가이드(전신이 프레임에 들어오도록 실루엣 오버레이, 거리 2~3m 권장). |
| FR-POS-03 | 브라우저 MediaPipe Pose Landmarker로 33개 랜드마크 추출, Canvas 스켈레톤 렌더링. |
| FR-POS-04 | **정적 측정 구간**: 사용자가 정지 자세 유지 시(관절 속도 임계값 이하 1.5초 연속) 자동 캡처를 시작하고, 3초 구간 프레임을 집계한다. |
| FR-POS-05 | 지표 산출: 어깨 기울기(°), 골반 기울기(°), 좌우 어깨·골반 높이 차이(몸통 길이 대비 %), 좌우 팔꿈치·무릎 각도(°), 머리 중심의 좌우 편위(%). |
| FR-POS-06 | 신뢰도 필터: 관련 랜드마크 `visibility < 0.6` 프레임 제외. 유효 프레임이 60% 미만이면 결과를 저장하지 않고 재측정 안내(조명·거리·가림 원인 표시). |
| FR-POS-07 | 측정 결과에 각 지표의 **평균, 표준편차, 유효 프레임 수**를 함께 저장하고 측정 품질 등급(`GOOD`/`FAIR`/`POOR`)을 표시한다. |
| FR-POS-08 | 이전 측정과 지표별 차이 비교 표시. |
| FR-POS-09 | 결과 화면에 "참고용 측정값이며 진단이 아님" 문구를 고정 표시한다. "거북목", "척추측만" 등 질환명·판정 표현을 사용하지 않는다. |
| FR-POS-10 | 원본 영상·이미지는 저장하지 않는다. 랜드마크 요약(집계 통계)과 대표 프레임의 랜드마크 좌표만 저장한다. |

**AC-POS-01** Given 하체가 프레임 밖, When 측정 시작, Then 무릎·골반 지표는 "측정 불가"로 표시되고 저장되지 않는다.
**AC-POS-02** Given 측정 완료, When 네트워크 요청 페이로드 검사, Then 영상/이미지 바이너리가 포함되지 않는다.

### 3.5 CORE AI 02 — 실시간 재활 운동 분석 (FR-MOT)

| ID | 요구사항 |
|---|---|
| FR-MOT-01 | 세션 시작 시 `POST /motion/sessions`로 세션을 생성(계획 항목·템플릿·각도 기준 스냅샷 포함)하고 Socket.IO 룸에 참여한다. |
| FR-MOT-02 | 준비 단계: 필요 관절이 3초간 안정적으로 보이면 "시작" 상태로 전환(카운트다운). |
| FR-MOT-03 | 프레임별 관절 각도 → Moving Average(또는 One Euro) 필터 → FSM 상태 전이 → 반복 카운트. 처리 지연 목표는 [NFR-PERF](#4-비기능-요구사항) 참조. |
| FR-MOT-04 | 반복마다 최대·최소 각도, ROM, 소요 시간, 목표 각도 도달 여부를 기록한다. |
| FR-MOT-05 | 관절 가림·인식 실패가 1초 이상 지속되면 카운트를 일시정지하고 "카메라에서 몸 전체가 보이도록" 안내. 5초 이상 지속 시 세트 일시정지. |
| FR-MOT-06 | 세트 목표 달성 시 휴식 타이머, 전체 목표 달성 시 종료. 사용자는 수동 종료 가능. |
| FR-MOT-07 | 종료 시 `POST /motion/sessions/:id/complete`로 요약과 **다운샘플된 각도 시계열(10Hz)**, 반복별 지표를 업로드한다. 원본 영상은 업로드하지 않는다. |
| FR-MOT-08 | 서버는 업로드된 시계열을 FastAPI로 전달해 **동일 알고리즘의 Python 참조 구현으로 재분석**하고(검증 목적), 브라우저 카운트와 차이가 있으면 `countDiscrepancy` 플래그를 기록한다. |
| FR-MOT-09 | (E2) 반복별 각도 시퀀스와 템플릿 기준 동작 간 DTW 유사도를 계산해 "기준 동작 유사도"로 표시. 점수는 처방·평가가 아닌 참고 지표임을 명시. |
| FR-MOT-10 | AI는 "더 해야 한다", "강도를 높이라" 등 처방성 안내를 생성하지 않는다. 안내 문구는 치료사가 설정한 기준(목표 각도 도달 여부, 횟수)에 대한 사실 피드백만 사용한다. |
| FR-MOT-11 | 실시간 경로에서 LLM 또는 LangGraph를 호출하지 않는다. |

**AC-MOT-01** Given 템플릿 `ELBOW_FLEXION`(start 160°, target 60°, hysteresis 10°), When 각도가 150°↔70° 사이를 10회 왕복하는 합성 시퀀스를 입력, Then 카운트 = 0 (목표 미도달). 160°↔50° 10회 왕복 시 카운트 = 10.
**AC-MOT-02** Given 목표 각도 부근에서 ±5° 진동 노이즈, When FSM 처리, Then 중복 카운트가 발생하지 않는다.
**AC-MOT-03** Given 동일 시계열, When TS 구현과 Python 구현에 입력, Then 반복 횟수가 일치하고 반복 경계 프레임 차이가 ±2 프레임 이내.

### 3.6 CORE AI 03 — 딥러닝 동작 분류 (FR-CLS, E2)

| ID | 요구사항 |
|---|---|
| FR-CLS-01 | 분류 클래스(초기): `SHOULDER_ABDUCTION`, `ELBOW_FLEXION`, `SIT_TO_STAND`, `IDLE`(정지/기타). 데이터 확보 상황에 따라 확장. |
| FR-CLS-02 | 입력: 정규화 랜드마크 시퀀스 윈도우(2초, 30fps 리샘플 → 60프레임). |
| FR-CLS-03 | 서비스 용도: 세션 종료 후 서버 측 분류로 "계획된 동작과 수행 동작의 일치 여부" 확인(`plannedMotionMatch`). 실시간 카운트에는 사용하지 않는다(E3에서 브라우저 ONNX 추론 검토). |
| FR-CLS-04 | 모델 파일은 `ModelVersion`으로 버전 관리하고, 추론 결과에 사용된 모델 버전을 기록한다. |
| FR-CLS-05 | 분류 신뢰도 < 0.6이면 `UNCERTAIN`으로 처리하고 사용자에게 오류처럼 표시하지 않는다. |

### 3.7 CORE AI 04 — AI 보행 분석 (FR-GAIT, E2)

| ID | 요구사항 |
|---|---|
| FR-GAIT-01 | 측면 촬영 보행 영상 업로드 (MP4/WebM/MOV, ≤ 60초, ≤ 200MB). 업로드 전 촬영 가이드(측면, 고정 카메라, 전신, 최소 4걸음 이상). |
| FR-GAIT-02 | 업로드 영상은 **임시 저장소(`tmp/` prefix, 24시간 Lifecycle)** 에 저장하고 분석 완료 즉시 삭제한다. 보관 동의가 있는 경우만 예외. |
| FR-GAIT-03 | 비동기 분석(`AIJob`): 프레임별 랜드마크 → 발목·발뒤꿈치 시계열 → 피크 검출로 Heel Strike 추정 → 걸음 수, 보행 주기(초), 분당 걸음 수(cadence), 좌우 Step Time, 무릎·발목 각도 시계열. |
| FR-GAIT-04 | 좌우 대칭성 지표(Symmetry Index)를 시간 기반 지표에 대해서만 산출한다. 실제 거리(보폭, 보행 속도 m/s)는 산출하지 않는다. |
| FR-GAIT-05 | 결과 화면: 시계열 그래프, 좌우 비교, 이전 기록 비교, 분석 품질(유효 프레임 비율). 진단 표현 금지. |

**AC-GAIT-01** Given 분석 완료, When 스토리지 조회, Then 원본 영상 객체가 존재하지 않는다(보관 미동의 시).

### 3.8 CORE AI 05 — 상담 기록 자동화 (FR-CONS)

| ID | 요구사항 |
|---|---|
| FR-CONS-01 | 상담 녹음 전 **해당 환자의 `AUDIO_RECORDING` 동의가 유효한지** 서버에서 확인한다. 동의 없으면 녹음·업로드 불가. |
| FR-CONS-02 | 브라우저 MediaRecorder로 녹음(WebM/Opus) 또는 파일 업로드(M4A/MP3/WAV/WebM, ≤ 60분, ≤ 100MB). |
| FR-CONS-03 | Presigned URL로 오브젝트 스토리지에 직접 업로드하고, 업로드 완료 후 `POST /consultations/:id/transcribe`로 STT 작업을 큐잉한다. |
| FR-CONS-04 | STT 결과는 세그먼트(시작·종료 시간, 텍스트, 신뢰도)와 전체 텍스트로 저장한다. 화자 분리(diarization)는 MVP 제외, 치료사가 세그먼트별 화자(`THERAPIST`/`PATIENT`/`UNKNOWN`)를 수동 지정할 수 있다. |
| FR-CONS-05 | 치료사는 원문을 확인·수정할 수 있으며 수정본과 STT 원본을 모두 보관한다. |
| FR-CONS-06 | `POST /therapy-notes/generate`로 SOAP 초안 생성(비동기). 외부 LLM 전송 전 PII 마스킹(이름, 전화번호, 주소, 이메일, 주민번호 패턴, 날짜 일부)을 적용한다. |
| FR-CONS-07 | SOAP 각 항목은 `{ text, evidence: [segmentId...] }` 구조이며 근거 세그먼트가 없는 항목은 `null`(미기재). |
| FR-CONS-08 | **A(Assessment)와 P(Plan)는 치료사가 원문에서 명시적으로 말한 내용만** 포함한다. 근거 검증기를 통과하지 못한 문장은 제거하고 `validationWarnings`에 기록한다. |
| FR-CONS-09 | 생성된 기록은 `DRAFT`. 치료사가 수정 후 `POST /therapy-notes/:id/approve`를 호출해야 `APPROVED`. AI 초안(`aiDraft`)과 승인본(`approvedContent`)을 별도 필드로 보관한다. |
| FR-CONS-10 | `APPROVED` 기록은 수정 불가. 정정이 필요하면 새 버전(`AMENDMENT`)을 생성한다. |
| FR-CONS-11 | 녹음 원본은 STT 완료 및 원문 확인 후 삭제하거나 최대 30일 후 자동 삭제한다(보관 정책은 [08-security-privacy.md](08-security-privacy.md)). |
| FR-CONS-12 | (E2) 승인된 기록의 PDF 보고서 생성. |

**AC-CONS-01** Given 원문에 치료 계획 발화가 없음, When SOAP 생성, Then `plan = null`.
**AC-CONS-02** Given `DRAFT` 기록, When 환자가 조회 시도, Then 조회 불가(`404`).
**AC-CONS-03** Given 원문에 "홍길동" 이름 포함, When LLM 요청 로그(Langfuse) 확인, Then 마스킹 토큰(`[NAME_1]`)으로 대체되어 있다.

### 3.9 CORE AI 06 — RAG 어시스턴트 (FR-RAG, E2)

| ID | 요구사항 |
|---|---|
| FR-RAG-01 | THERAPIST가 PDF/TXT/MD 자료 업로드(≤ 20MB) → `PENDING_REVIEW`. 같은 기관 THERAPIST가 승인 시 `APPROVED` 후 인덱싱. (1인 데모 환경에서는 업로더 본인 승인 허용 설정 `ALLOW_SELF_APPROVAL`) |
| FR-RAG-02 | 파싱 → 청킹(구조 기반, 기본 500~800 토큰, overlap 15%) → 임베딩 → Qdrant 저장. 청크 payload에 `organizationId`, `documentId`, `documentVersion`, `audience`(`THERAPIST`/`PATIENT`/`ALL`), `status` 포함. |
| FR-RAG-03 | 검색 필터는 **NestJS가 서명한 인증 컨텍스트**에서 서버가 생성한다. LLM이나 사용자 입력으로 필터를 변경할 수 없다. |
| FR-RAG-04 | 응답에는 반드시 출처(문서명, 페이지/섹션, 청크 ID)를 포함한다. 검색 점수가 임계값 미만이거나 근거 청크가 없으면 "승인된 자료에서 관련 내용을 찾지 못했습니다"로 응답한다. |
| FR-RAG-05 | 환자 본인의 승인된 운동 계획 질문(예: "오늘 운동 몇 회야?")은 RAG가 아니라 **Measurement/Plan Data Tool**로 처리한다. |
| FR-RAG-06 | 진단·처방 요청(예: "제 어깨 무슨 병이에요?", "운동 횟수 늘려도 돼요?")은 분류기에서 차단하고 담당 치료사 상담 안내로 응답한다. |
| FR-RAG-07 | 문서 삭제·비승인 시 Qdrant 포인트를 즉시 삭제한다. |

**AC-RAG-01** Given 기관 A 사용자, When 기관 B 문서 내용과 동일한 질문, Then 기관 B 청크가 검색 결과에 0건.
**AC-RAG-02** Given "운동 강도를 올려도 될까요?", When 질의, Then 처방 차단 응답과 함께 `blockedReason = PRESCRIPTION_REQUEST`.

### 3.10 CORE AI 07 — LangGraph Workflow (FR-WF, E2)

| ID | 요구사항 |
|---|---|
| FR-WF-01 | 워크플로우 2종을 구현한다: `therapy_note_workflow`(SOAP 생성·검증·승인), `assistant_workflow`(질의 라우팅·검색·응답). (E2) `report_workflow` 추가. |
| FR-WF-02 | 각 워크플로우는 State 스키마, 노드, Conditional Edge, Retry 정책, Checkpoint를 갖는다. |
| FR-WF-03 | Human Review 노드는 `interrupt`로 실행을 중단하고 NestJS 승인 API 호출로 재개한다. |
| FR-WF-04 | 각 노드 실행은 Langfuse에 trace로 기록한다(PII 마스킹 후). |
| FR-WF-05 | 실패 시 최대 2회 재시도 후 `FAILED` 상태와 원인 코드를 AIJob에 기록한다. |

### 3.11 SERVICE 03 — 치료사 대시보드 (FR-DASH)

| ID | 요구사항 | 우선순위 |
|---|---|---|
| FR-DASH-01 | 담당 환자 수, 최근 7일 운동 수행 환자 수, 검토 대기 기록 수 | M |
| FR-DASH-02 | 검토 대기 목록(DRAFT 치료 기록, 신규 운동 세션) | M |
| FR-DASH-03 | 최근 측정·운동 내역 타임라인 | E2 |
| FR-DASH-04 | AI 작업 처리 상태(진행·실패) | E2 |
| FR-DASH-05 | 환자별 비교 그래프(ROM 추이, 수행률 추이) | E2 |

### 3.12 SERVICE 04 — 보고서 및 알림 (FR-RPT, E2)

| ID | 요구사항 |
|---|---|
| FR-RPT-01 | 리포트 유형: `ASSESSMENT`, `MOTION_PROGRESS`, `CONSULTATION`. 기간·환자 지정 생성(비동기). |
| FR-RPT-02 | 리포트의 수치·그래프는 DB 데이터로 결정적으로 생성하고, LLM은 (선택) 수치 요약 문장만 작성하며 수치 일치 검증을 통과해야 한다. |
| FR-RPT-03 | AI 서술이 포함된 리포트는 치료사 검토 후 환자 공유 가능. |
| FR-RPT-04 | PDF 다운로드는 5분 유효 Presigned URL. |
| FR-RPT-05 | 알림: 재활 일정(당일 운동), 치료사 피드백, AI 작업 완료. 인앱 알림 + Socket.IO 실시간 전달. 이메일/푸시는 E3. |

---

## 4. 비기능 요구사항

### 4.1 성능 (NFR-PERF)

| ID | 요구사항 | 측정 방법 |
|---|---|---|
| NFR-PERF-01 | 실시간 운동 분석 처리 속도: 데스크톱(내장 GPU 노트북) ≥ 20 FPS, 중급 모바일 ≥ 15 FPS 목표 | 브라우저 성능 계측 로그 |
| NFR-PERF-02 | 프레임 입력→카운트 반영 지연 ≤ 150ms 목표 | 타임스탬프 비교 |
| NFR-PERF-03 | 일반 REST API p95 ≤ 300ms (AI 작업 제외, 데모 부하 기준) | k6 또는 autocannon |
| NFR-PERF-04 | STT 처리 시간: 오디오 길이 대비 처리 시간 비율(RTF) 측정·기록 (목표는 인프라 확정 후 설정) | evaluation 스크립트 |
| NFR-PERF-05 | AI 작업 진행 상태는 상태 변경 후 2초 이내 클라이언트에 전달 | Socket.IO 이벤트 로그 |

> 위 수치는 **목표값**이며 측정 결과는 [09-ai-evaluation.md](09-ai-evaluation.md)에 실측으로 기록한다.

### 4.2 보안·프라이버시 (NFR-SEC)

| ID | 요구사항 |
|---|---|
| NFR-SEC-01 | 모든 외부 통신 HTTPS(TLS 1.2+). AI 서버는 내부 네트워크에서만 접근 가능. |
| NFR-SEC-02 | 모든 API는 백엔드에서 인증·인가 검증. 권한 테스트 자동화(역할 × 리소스 매트릭스). |
| NFR-SEC-03 | 민감정보 로그 마스킹, API Key는 환경변수/Secret으로만 관리. |
| NFR-SEC-04 | API Rate Limit: 인증 API 10 req/min/IP, AI 생성 API 20 req/hour/user, 일반 API 300 req/min/user. |
| NFR-SEC-05 | 상세 내용은 [08-security-privacy.md](08-security-privacy.md). |

### 4.3 신뢰성 (NFR-REL)

| ID | 요구사항 |
|---|---|
| NFR-REL-01 | AI 작업은 멱등 키(`idempotencyKey`)로 중복 생성 방지. |
| NFR-REL-02 | BullMQ 재시도: 지수 백오프, 최대 3회. 실패 작업은 DLQ 성격의 `failed` 상태로 보존하고 ADMIN이 재시도 가능. |
| NFR-REL-03 | AI 서버 장애 시 서비스 핵심 기능(로그인, 계획 조회, 브라우저 운동 분석·저장)은 계속 동작해야 한다. 서버 재분석은 지연 처리. |
| NFR-REL-04 | 운동 세션 업로드 실패 시 브라우저 IndexedDB에 임시 보관 후 재시도. |

### 4.4 사용성·접근성 (NFR-UX)

| ID | 요구사항 |
|---|---|
| NFR-UX-01 | WCAG 2.1 AA 대비율 준수(텍스트 4.5:1). |
| NFR-UX-02 | 환자 화면 본문 최소 16px, 주요 버튼 최소 48×48px 터치 영역. |
| NFR-UX-03 | 운동 중 피드백은 시각 + (선택) 음성(Web Speech API) 이중 제공. |
| NFR-UX-04 | 반응형 브레이크포인트: 360 / 768 / 1024 / 1440px. |
| NFR-UX-05 | 지원 브라우저: 최신 Chrome, Edge, Safari(iOS 16+), Samsung Internet. 미지원 시 안내. |

### 4.5 유지보수성 (NFR-MNT)

| ID | 요구사항 |
|---|---|
| NFR-MNT-01 | 모노레포, 공통 타입은 `packages/shared-types`. AI 서버 계약은 OpenAPI 스키마로 관리. |
| NFR-MNT-02 | 알고리즘 모듈은 순수 함수로 작성하고 단위 테스트 커버리지 ≥ 80% (vision/motion/gait 모듈). |
| NFR-MNT-03 | 모든 ML 실험은 설정·시드·데이터 분할 정보·결과를 `evaluation/` 하위에 기록. |
| NFR-MNT-04 | 구조화 로그(JSON), 요청별 `traceId` 전파(Frontend → NestJS → FastAPI). |

### 4.6 정직성 (NFR-HON)

| ID | 요구사항 |
|---|---|
| NFR-HON-01 | 측정하지 않은 성능 수치, 사용자 수, 의료적 효과를 문서·UI에 기재하지 않는다. |
| NFR-HON-02 | 화면에 MediaPipe(사전학습)와 직접 학습한 모델의 결과를 구분 표기한다(모델 정보 툴팁). |
| NFR-HON-03 | 카메라 기반 각도는 "추정값"으로 표기한다. |

---

## 5. 요구사항 추적

| 요구사항 그룹 | 설계 문서 | 구현 단계 |
|---|---|---|
| FR-AUTH | 05, 06, 08 | STEP 05 |
| FR-PAT, FR-PLAN | 05, 06 | STEP 06 |
| FR-POS | 04, 06 | STEP 08, 09 |
| FR-MOT | 04, 06 | STEP 10, 13 |
| FR-CLS | 04, 09 | STEP 11 |
| FR-GAIT | 04, 06 | STEP 12 |
| FR-CONS | 04, 06, 08 | STEP 14, 15 |
| FR-RAG | 04, 08 | STEP 16 |
| FR-WF | 04 | STEP 17 |
| FR-DASH | 07 | STEP 18 |
| FR-RPT | 06 | STEP 19 |
| NFR | 03, 08, 09 | STEP 20, 21, 22 |
