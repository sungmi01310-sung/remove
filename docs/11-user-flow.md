# 11. 사용자 플로우

> 화면 경로는 [07-design-system.md §5](07-design-system.md), API는 [06-api-specification.md](06-api-specification.md)를 따른다.

---

## 1. 온보딩 플로우 (공통)

```mermaid
flowchart TB
    PA["Platform Admin<br/>기관 등록 (시드)"] --> AD["ADMIN<br/>치료사 초대 코드 발급"]
    AD --> TH1["치료사 가입<br/>/register?code="]
    TH1 --> TH2["치료사: 환자 등록<br/>POST /patients → 환자 초대 코드"]
    TH2 --> PT1["환자 가입<br/>초대 코드 입력"]
    PT1 --> PT2["동의 화면<br/>VIDEO_ANALYSIS (필수: 측정 기능)<br/>AUDIO_RECORDING · EXTERNAL_LLM_PROCESSING (선택)"]
    PT2 --> PT3["환자 홈"]
    AD -. 필요 시 .-> AS["배정 추가/변경<br/>CareAssignment"]
```

- 초대 코드 없이 가입할 수 없다.
- 동의는 기능 사용 시점에도 서버에서 재확인하며, 미동의 기능은 진입 시 동의 화면으로 안내한다.

---

## 2. 환자 이용 흐름

### 2.1 전체 여정

```mermaid
journey
    title 환자의 하루 (가정 재활)
    section 확인
      홈에서 오늘의 운동 확인: 4: 환자
      치료사 피드백 읽기: 4: 환자
    section 운동
      카메라 위치 맞추기: 3: 환자
      운동 수행 (횟수 자동 측정): 4: 환자
      세트 사이 휴식: 4: 환자
    section 기록
      결과 요약 확인: 5: 환자
      이번 주 진행 확인: 4: 환자
```

### 2.2 실시간 운동 세션

```mermaid
flowchart TB
    H["홈: 오늘의 운동"] --> S["운동 선택 → 지시사항·촬영 방향 안내"]
    S --> C{"VIDEO_ANALYSIS 동의?"}
    C -->|No| CD["동의 화면"] --> S
    C -->|Yes| CAM{"카메라 권한"}
    CAM -->|거부| CE["권한 설정 방법 안내"]
    CAM -->|허용| CS["POST /motion/sessions<br/>템플릿 스냅샷 수신"]
    CS --> POS["자세 맞추기<br/>가이드 실루엣, 필수 관절 검출 대기"]
    POS -->|3초 안정| CNT["카운트다운 3-2-1"]
    CNT --> RUN["측정 중<br/>스켈레톤·각도·횟수"]
    RUN -->|관절 가림 ≥1s| PA["일시정지 + 원인 안내"]
    PA -->|재검출| RUN
    PA -->|≥5s| SP["세트 일시정지 → 재개/종료 선택"]
    RUN -->|세트 목표 달성| REST["휴식 타이머"]
    REST --> RUN
    RUN -->|전체 목표 달성 or 수동 종료| END["POST /motion/sessions/:id/complete"]
    END -->|업로드 실패| IDB["IndexedDB 보관 → 자동 재시도"]
    END --> SUM["결과 요약<br/>횟수, 반복별 ROM, 목표 도달 횟수"]
    SUM -.->|motion:analyzed| UPD["서버 분석 완료 표시"]
```

### 2.3 자세 측정

```mermaid
flowchart LR
    A["측정 메뉴"] --> B["촬영 방향 선택 (MVP: 정면)"]
    B --> C["기기 수평 확인"]
    C --> D["전신이 보이도록 위치 조정"]
    D --> E["정지 자세 1.5초 → 3초 자동 캡처"]
    E --> F{"품질"}
    F -->|POOR| G["원인 안내 → 재측정"]
    F -->|GOOD/FAIR| H["POST /assessments → analyze"]
    H --> I["결과: 지표·이전 대비 차이·품질·면책 문구"]
```

### 2.4 보행 분석 (E2)

업로드 가이드 확인 → 촬영/파일 선택 → `upload-url` → 업로드 → `POST /gait/analyze`(202) → 진행 상태(`job:progress`) → 결과(시계열·좌우 비교·한계 안내). 원본은 분석 직후 삭제됨을 결과 화면에 표시.

### 2.5 AI 정보 검색 (E2)

질문 입력 → 응답 유형별 표시
- `GROUNDED`: 답변 + 출처 목록
- `DATA`: 내 계획·기록 요약(예: "오늘은 어깨 외전 3세트 × 10회")
- `NO_ANSWER`: "승인된 자료에서 찾지 못했습니다. 담당 치료사에게 문의하세요."
- `BLOCKED`: 진단·처방 요청 → 치료사 상담 안내

### 2.6 개인정보 관리

설정 → 동의 현황(철회 시 영향 안내) → 삭제 요청(30일 유예, 취소 가능, 삭제 범위 안내)

---

## 3. 치료사 이용 흐름

### 3.1 전체 여정

```mermaid
flowchart LR
    D["대시보드<br/>검토 대기·최근 활동"] --> PL["환자 목록"]
    PL --> PD["환자 상세"]
    PD --> M1["초기 측정"]
    PD --> PLAN["재활 계획 등록/수정"]
    PD --> REC["운동 기록·변화 비교"]
    REC --> FB["피드백 작성"]
    PD --> CON["상담 녹음 → STT → SOAP 초안"]
    CON --> RV["검토·수정·승인"]
    D --> RVQ["검토 대기 목록"] --> RV
```

### 3.2 재활 계획 등록

```mermaid
flowchart TB
    A["환자 상세 → 계획 탭"] --> B{"ACTIVE 계획 존재?"}
    B -->|Yes| E["계획 수정 (변경 사유 입력)"] --> V["새 버전 저장, 이전 버전 보관"]
    B -->|No| C["새 계획: 기간·제목"]
    C --> D["항목 추가: 템플릿 선택 → 세트·횟수·요일·(선택) 각도 오버라이드·지시사항"]
    D --> F["저장 (ACTIVE)"]
    F --> N["환자 '오늘의 운동'에 반영"]
    V --> N
```

템플릿에 기준 동작이 필요한 경우: 템플릿 화면에서 치료사가 직접 3~5회 시연 → 반복 자동 분할 → 확인 후 `referenceSequence` 저장(STEP 10).

### 3.3 운동 기록 확인과 피드백

환자 상세 → 운동 기록 탭 → 세션 목록(날짜, 템플릿, 횟수/목표, 평균 ROM, 서버 분석 상태, 불일치 플래그) → 세션 상세(반복별 표, 각도 시계열, 목표선) → 기간 비교 그래프 → 피드백 작성 → 환자 알림.

### 3.4 상담 기록 생성

```mermaid
flowchart TB
    A["환자 상세 → 상담 → 새 상담"] --> B{"환자 AUDIO_RECORDING 동의?"}
    B -->|No| X["녹음 불가 안내 (수동 기록만 가능)"]
    B -->|Yes| C["녹음 (MediaRecorder) 또는 파일 업로드"]
    C --> D["Presigned 업로드 완료"]
    D --> E["STT 요청 → 진행 표시"]
    E --> F["원문 확인: 세그먼트 수정·화자 지정"]
    F --> G["원문 확인 완료 → 오디오 삭제 예약"]
    G --> H{"EXTERNAL_LLM_PROCESSING 동의?"}
    H -->|No| M["수동 SOAP 작성 (DRAFT)"]
    H -->|Yes| I["SOAP 초안 생성 요청"]
    I --> J["DRAFT 검토 화면"]
    M --> J
    J --> K["수정 → 승인 → (선택) 환자 공유"]
```

---

## 4. 관리자 이용 흐름

```mermaid
flowchart TB
    A["관리자 홈<br/>역할별 사용자 수·활성 배정·AI 작업 요약"] --> U["사용자 관리"]
    U --> U1["초대 코드 발급 (치료사/환자)"]
    U --> U2["계정 활성/비활성 (사유 입력)"]
    U --> U3["역할 변경 (확인 대화상자, 감사 로그)"]
    A --> AS["배정 관리<br/>치료사-환자 연결/종료"]
    A --> J["AI 작업 (E2)<br/>상태·오류 코드 조회, 실패 작업 재시도"]
    A --> L["감사 로그<br/>필터: 사용자·환자·행위·기간"]
    A -.->|불가| X["환자 측정값·상담 원문·치료 기록 내용"]
```

- 관리자 화면에는 임상 내용 필드가 존재하지 않는다. AI 작업 화면도 결과 내용 없이 유형·상태·오류 코드만 표시한다.

---

## 5. AI 처리 및 승인 흐름

### 5.1 비동기 AI 작업 생명주기 (공통)

```mermaid
stateDiagram-v2
    [*] --> QUEUED: API 요청 (권한·동의 확인 후)
    QUEUED --> RUNNING: Worker 수신
    RUNNING --> SUCCEEDED: 결과 저장 (트랜잭션)
    RUNNING --> FAILED: 재시도 3회 소진 / 비재시도 오류
    FAILED --> QUEUED: ADMIN 재시도
    QUEUED --> CANCELLED: 동의 철회 · 삭제 요청
    RUNNING --> CANCELLED: 동의 철회 (가능 시)
    SUCCEEDED --> [*]
    CANCELLED --> [*]
```

### 5.2 치료 기록 생성·승인 (End-to-End)

```mermaid
sequenceDiagram
    autonumber
    actor TH as Therapist
    participant FE as Frontend
    participant API as NestJS
    participant Q as BullMQ Worker
    participant AI as FastAPI (SOAP / LangGraph)
    participant LLM as LLM API
    participant DB as PostgreSQL

    TH->>FE: 원문 확인 완료 후 "SOAP 초안 생성"
    FE->>API: POST /therapy-notes/generate
    API->>API: 배정·동의(EXTERNAL_LLM)·원문 확인 여부 검증
    API->>DB: TherapyNote(DRAFT, 빈 내용) + AIJob(QUEUED)
    API-->>FE: 202 {aiJobId, therapyNoteId}
    Q->>AI: /internal/v1/notes/soap (segments, signed ctx)
    AI->>AI: authorization_check → input_validator → pii_masker
    AI->>LLM: Structured Output 요청 (마스킹 텍스트)
    LLM-->>AI: SoapDraft JSON
    AI->>AI: schema 검증 → evidence_validator → unmask
    AI-->>Q: draft + validation_warnings
    Q->>DB: aiDraft 저장 (불변), workingContent = aiDraft, AIJob SUCCEEDED
    Q-->>FE: job:completed (Socket)
    TH->>FE: 초안 검토 (근거 세그먼트 확인, 경고 확인)
    TH->>FE: 수정
    FE->>API: PATCH /therapy-notes/:id (workingContent)
    TH->>FE: 승인
    FE->>API: POST /therapy-notes/:id/approve
    API->>DB: approvedContent 고정, APPROVED, approvedBy/At, AuditLog(APPROVE)
    API-->>FE: 200 APPROVED
    Note over API,AI: (E2) LangGraph human_review interrupt → resume 호출
```

**불변 조건**
1. 승인 API를 거치지 않고 `APPROVED`가 되는 경로가 없다.
2. `aiDraft`는 생성 후 변경되지 않는다(AI 초안과 승인본 비교 가능).
3. `APPROVED` 기록은 수정할 수 없고 정정은 새 `AMENDMENT`로만 한다.
4. 환자는 `APPROVED && sharedWithPatient` 기록만 볼 수 있다.

### 5.3 지식 문서 승인과 검색 반영 (E2)

```mermaid
flowchart LR
    U["치료사 업로드"] --> PII{"PII 스캔"}
    PII -->|탐지| W["경고: 환자 정보 포함 금지 → 수정 요청"]
    PII -->|통과| PR["PENDING_REVIEW"]
    PR --> AP{"기관 치료사 승인"}
    AP -->|반려| RJ["REJECTED"]
    AP -->|승인| IG["knowledge-ingestion job"]
    IG --> IX["Qdrant 인덱싱 → APPROVED (검색 노출)"]
    IX -->|보관| AR["ARCHIVED → 벡터 즉시 삭제"]
```

### 5.4 운동 세션 서버 재분석

```mermaid
flowchart LR
    C["세션 complete (클라이언트 결과)"] --> S["MotionSession COMPLETED<br/>클라이언트 결과 즉시 표시"]
    S --> J["motion-analysis job"]
    J --> P["Python 참조 구현 재분석<br/>(E2: DTW, 분류)"]
    P --> CMP{"클라이언트 카운트와 일치?"}
    CMP -->|Yes| A1["ANALYZED"]
    CMP -->|No| A2["ANALYZED + countDiscrepancy=true<br/>치료사 화면에 두 값 모두 표시"]
```

- 기록의 공식 횟수는 **서버 재분석 값**을 기본으로 표시하되, 불일치 시 두 값을 모두 보여 주고 치료사가 판단한다(자동 보정하지 않음).
