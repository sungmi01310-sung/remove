# [보존본] 05. 데이터베이스 설계 — STEP 01 개념·논리 모델 초안

> STEP 03에서 실제 구현으로 대체되었다. 현재 기준 문서: [../05-database-design.md](../05-database-design.md). 이 파일은 설계 변경 이력 확인용으로만 보존한다.

> 이번 단계는 **개념·논리 모델**이다. 실제 Prisma 스키마, 마이그레이션, 인덱스 튜닝은 STEP 03에서 확정한다.
> DBMS: PostgreSQL. ID: `cuid2` 또는 `uuid v7` 문자열(STEP 03 결정, 문서에서는 `id`로 표기). 시간: `timestamptz` (UTC).

---

## 1. 공통 규칙

| 규칙 | 내용 |
|---|---|
| 테넌트 컬럼 | 기관 소속 데이터는 모두 `organizationId`를 가진다(조인으로만 유도 가능한 경우에도 조회 성능·범위 검증을 위해 비정규화). |
| 공통 컬럼 | `id`, `createdAt`, `updatedAt`. 소프트 삭제 대상은 `deletedAt`. |
| 생성자 | 사용자 생성 데이터는 `createdById` (User FK). |
| 상태 | 문자열 enum (Prisma enum). |
| JSON | 측정 원시값·시계열 등 스키마 변동 가능 데이터는 `jsonb`. 조회 조건이 되는 값은 정규 컬럼으로 분리. |
| 민감정보 등급 | **S1** 직접 식별(이메일 등) / **S2** 건강 관련 정보(측정·상담·치료 기록) / **S3** 운영 메타데이터 / **S0** 비민감 |
| 암호화 | S2 중 자유 텍스트(상담 원문, 치료 기록 본문)는 애플리케이션 레벨 필드 암호화 검토(STEP 21, 미확정). 저장소 레벨: 볼륨 암호화(EBS), S3 SSE. |
| 삭제 정책 기호 | **HD** 하드 삭제 / **SD** 소프트 삭제 후 유예기간 경과 시 하드 삭제 / **AN** 익명화 / **RT** 보관 기간 유지 후 삭제 |

---

## 2. 개념적 ERD

### 2.1 도메인 그룹

```mermaid
flowchart LR
    subgraph Identity["Identity & Tenancy"]
        User; Organization; Membership; Therapist; Patient; CareAssignment; Consent
    end
    subgraph Measure["Measurement"]
        Assessment; AssessmentMetric; MotionSession; MotionMetric; GaitResult
    end
    subgraph Rehab["Rehabilitation"]
        ExerciseTemplate; RehabPlan; RehabPlanItem
    end
    subgraph Clinical["Consultation & Notes"]
        Consultation; Transcript; TherapyNote
    end
    subgraph AI["AI Ops"]
        KnowledgeDocument; AIJob; AIReport; ModelVersion
    end
    subgraph Ops["Operations"]
        AuditLog; Notification
    end
    Identity --> Measure
    Identity --> Rehab
    Rehab --> Measure
    Identity --> Clinical
    Clinical --> AI
    Measure --> AI
```

### 2.2 ERD

```mermaid
erDiagram
    Organization ||--o{ Membership : has
    User ||--o{ Membership : "belongs via"
    User ||--o| Therapist : "is (profile)"
    User ||--o| Patient : "is (profile)"
    Organization ||--o{ Therapist : employs
    Organization ||--o{ Patient : registers
    Therapist ||--o{ CareAssignment : assigned
    Patient ||--o{ CareAssignment : "cared by"
    Patient ||--o{ Consent : grants

    Patient ||--o{ Assessment : measured
    Assessment ||--o{ AssessmentMetric : contains

    Organization ||--o{ ExerciseTemplate : owns
    Patient ||--o{ RehabPlan : follows
    Therapist ||--o{ RehabPlan : authors
    RehabPlan ||--o{ RehabPlanItem : includes
    ExerciseTemplate ||--o{ RehabPlanItem : "used in"

    Patient ||--o{ MotionSession : performs
    RehabPlanItem ||--o{ MotionSession : "executed as"
    MotionSession ||--o{ MotionMetric : contains
    Patient ||--o{ GaitResult : has

    Patient ||--o{ Consultation : attends
    Therapist ||--o{ Consultation : conducts
    Consultation ||--o| Transcript : produces
    Consultation ||--o{ TherapyNote : documents
    Transcript ||--o{ TherapyNote : "source of"

    Organization ||--o{ KnowledgeDocument : curates
    User ||--o{ AIJob : requests
    AIJob ||--o| AIReport : "may produce"
    Patient ||--o{ AIReport : about
    ModelVersion ||--o{ AIJob : "used by"
    ModelVersion ||--o{ MotionSession : "classified by"

    User ||--o{ AuditLog : acts
    User ||--o{ Notification : receives
```

### 2.3 핵심 속성 ERD (논리 모델)

```mermaid
erDiagram
    User {
        string id PK
        string email UK "S1"
        string passwordHash
        string displayName
        enum status "ACTIVE|INACTIVE|PENDING_DELETION"
        boolean isPlatformAdmin
        int failedLoginCount
        datetime lockedUntil
        datetime lastLoginAt
    }
    Organization {
        string id PK
        string name
        string code UK
        enum status "ACTIVE|SUSPENDED"
    }
    Membership {
        string id PK
        string userId FK
        string organizationId FK
        enum role "PATIENT|THERAPIST|ADMIN"
        enum status "ACTIVE|INACTIVE"
    }
    Therapist {
        string id PK
        string userId FK "UK"
        string organizationId FK
        string specialty
        string licenseType "자격 유형만(번호 미저장)"
    }
    Patient {
        string id PK
        string userId FK "nullable, UK"
        string organizationId FK
        string pseudonym "가명 표시명"
        int birthYear
        enum sex "nullable"
        string focusAreas "array"
        string therapistMemo "S2, THERAPIST only"
    }
    CareAssignment {
        string id PK
        string organizationId FK
        string therapistId FK
        string patientId FK
        enum status "ACTIVE|ENDED"
        boolean isPrimary
        datetime startedAt
        datetime endedAt
    }
    Consent {
        string id PK
        string patientId FK
        enum type "VIDEO_ANALYSIS|AUDIO_RECORDING|EXTERNAL_LLM_PROCESSING|DATA_RETENTION_RAW|RESEARCH_USE"
        enum status "GRANTED|WITHDRAWN"
        string policyVersion
        datetime grantedAt
        datetime withdrawnAt
    }
    Assessment {
        string id PK
        string organizationId FK
        string patientId FK
        string performedById FK
        enum view "FRONT|SIDE|BACK"
        enum quality "GOOD|FAIR|POOR"
        float validFrameRatio
        string algorithmVersion
        json representativeLandmarks
    }
    AssessmentMetric {
        string id PK
        string assessmentId FK
        string metricKey "e.g. SHOULDER_TILT_DEG"
        float mean
        float std
        int validFrames
        string unit
    }
    ExerciseTemplate {
        string id PK
        string organizationId FK
        enum motionType
        enum view "FRONT|SIDE"
        enum direction "INCREASING|DECREASING"
        float startAngle
        float targetAngle
        float hysteresis
        int minRepMs
        json referenceSequence "nullable"
        int version
    }
    RehabPlan {
        string id PK
        string organizationId FK
        string patientId FK
        string therapistId FK
        enum status "DRAFT|ACTIVE|PAUSED|COMPLETED"
        date startDate
        date endDate
        int version
    }
    RehabPlanItem {
        string id PK
        string rehabPlanId FK
        string exerciseTemplateId FK
        int sets
        int repsPerSet
        int daysOfWeek "array"
        json angleOverride "nullable"
        string instruction
    }
    MotionSession {
        string id PK
        string organizationId FK
        string patientId FK
        string rehabPlanItemId FK "nullable"
        int planVersion
        json templateSnapshot
        enum status "IN_PROGRESS|COMPLETED|ABANDONED|ANALYZED"
        int clientRepCount
        int serverRepCount
        boolean countDiscrepancy
        float avgFps
        string classifierModelVersionId FK "nullable"
        enum plannedMotionMatch "MATCH|MISMATCH|UNCERTAIN|NULL"
        string seriesStorageKey "nullable"
    }
    MotionMetric {
        string id PK
        string motionSessionId FK
        int repIndex
        float minAngle
        float maxAngle
        float rom
        int durationMs
        boolean reachedTarget
        float dtwSimilarity "nullable"
    }
    GaitResult {
        string id PK
        string organizationId FK
        string patientId FK
        string aiJobId FK
        int stepCount
        float cadence
        float strideTimeMean
        float stepTimeLeft
        float stepTimeRight
        float symmetryIndex
        json series
        enum quality
        string algorithmVersion
    }
    Consultation {
        string id PK
        string organizationId FK
        string patientId FK
        string therapistId FK
        datetime occurredAt
        string audioStorageKey "nullable, temp"
        enum audioStatus "NONE|UPLOADED|DELETED"
        string consentId FK
    }
    Transcript {
        string id PK
        string consultationId FK "UK"
        json segmentsOriginal "S2"
        json segmentsEdited "S2"
        string sttModel
        float durationSec
        boolean confirmedByTherapist
    }
    TherapyNote {
        string id PK
        string organizationId FK
        string patientId FK
        string consultationId FK "nullable"
        string transcriptId FK "nullable"
        enum status "DRAFT|APPROVED"
        enum kind "ORIGINAL|AMENDMENT"
        string amendsNoteId FK "nullable"
        json aiDraft "S2"
        json approvedContent "S2"
        json validationWarnings
        string approvedById FK
        datetime approvedAt
        boolean sharedWithPatient
        string aiJobId FK
    }
    KnowledgeDocument {
        string id PK
        string organizationId FK
        string title
        enum audience "THERAPIST|PATIENT|ALL"
        enum status "PENDING_REVIEW|APPROVED|REJECTED|ARCHIVED"
        string storageKey
        int version
        int chunkCount
        string uploadedById FK
        string approvedById FK
    }
    AIJob {
        string id PK
        string organizationId FK
        string requestedById FK
        enum type "MOTION_ANALYSIS|GAIT_ANALYSIS|TRANSCRIPTION|THERAPY_NOTE|KNOWLEDGE_INGESTION|REPORT"
        enum status "QUEUED|RUNNING|SUCCEEDED|FAILED|CANCELLED"
        string targetType
        string targetId
        string idempotencyKey UK
        int attempts
        string errorCode
        int progress
        string modelVersionId FK "nullable"
        int durationMs
    }
    AIReport {
        string id PK
        string organizationId FK
        string patientId FK
        string aiJobId FK
        enum type "ASSESSMENT|MOTION_PROGRESS|CONSULTATION"
        enum status "DRAFT|REVIEWED"
        json content
        string pdfStorageKey
        boolean sharedWithPatient
    }
    ModelVersion {
        string id PK
        string name "e.g. motion-classifier"
        string version "semver"
        enum framework "SKLEARN|TORCHSCRIPT|ONNX|EXTERNAL"
        enum status "STAGING|ACTIVE|RETIRED"
        string artifactUri
        json metrics
        string datasetVersion
        string trainingCommit
    }
    AuditLog {
        string id PK
        string organizationId FK "nullable"
        string actorUserId FK "nullable"
        enum action
        string resourceType
        string resourceId
        enum outcome "ALLOWED|DENIED"
        string ipHash
        string requestId
        json meta
    }
    Notification {
        string id PK
        string userId FK
        enum type "PLAN_REMINDER|THERAPIST_FEEDBACK|AI_JOB_DONE|NOTE_REVIEW_NEEDED"
        string title
        string body "민감정보 미포함"
        string linkPath
        datetime readAt
    }
```

> ERD는 핵심 필드만 표시한다. 상세 필드는 아래 엔티티 명세를 따른다.

---

## 3. 엔티티 명세

각 엔티티: 목적 / 주요 필드 / PK·FK / 관계 / 생성 주체 / 접근 권한 / 삭제·보관 / 민감도

### 3.1 Identity & Tenancy

#### User
| 항목 | 내용 |
|---|---|
| 목적 | 로그인 주체(모든 역할 공통 계정) |
| 주요 필드 | `email`(UK), `passwordHash`, `displayName`, `status`, `isPlatformAdmin`, `failedLoginCount`, `lockedUntil`, `lastLoginAt`, `deletedAt` |
| PK / FK | `id` / — |
| 관계 | 1:N Membership, 1:0..1 Therapist, 1:0..1 Patient, 1:N AuditLog(actor), 1:N Notification |
| 생성 주체 | 초대 코드로 본인 가입, 시드 |
| 접근 | 본인 R/U(제한 필드), ADMIN: 소속 기관 사용자 R(메타)/상태 변경 |
| 삭제·보관 | 삭제 요청 → `PENDING_DELETION`(30일 유예) → 이메일·이름 **AN**(익명화), 감사 로그 무결성 위해 레코드 유지 |
| 민감도 | S1 (email, displayName) |

#### Organization
| 항목 | 내용 |
|---|---|
| 목적 | 의료기관(테넌트) |
| 주요 필드 | `name`, `code`(UK, 초대·식별용), `status`, `settings`(json: `allowSelfApproval`, 보관기간 오버라이드) |
| PK / FK | `id` / — |
| 관계 | 1:N Membership, Therapist, Patient, ExerciseTemplate, KnowledgeDocument, … |
| 생성 주체 | Platform Admin |
| 접근 | 소속 사용자 R(이름), ADMIN RU, Platform Admin CRUD |
| 삭제·보관 | SD(`SUSPENDED`) — 하위 데이터 보관 정책 종료 후 HD |
| 민감도 | S0 |

#### Membership
| 항목 | 내용 |
|---|---|
| 목적 | 사용자-기관-역할 연결. RBAC의 근거 |
| 주요 필드 | `userId`, `organizationId`, `role`, `status`, `invitedById` |
| PK / FK | `id` / `userId`→User, `organizationId`→Organization, UK(`userId`,`organizationId`) |
| 관계 | N:1 User, N:1 Organization |
| 생성 주체 | 초대 수락 시 시스템, ADMIN |
| 접근 | 본인 R, ADMIN CRUD(소속) |
| 삭제·보관 | 비활성(`INACTIVE`)로 처리, 이력 보존 |
| 민감도 | S3 |

> MVP 정책: 한 사용자는 하나의 기관·하나의 역할만 갖는다(UK로 강제 + 애플리케이션 검증). 다기관 소속은 E3.

#### Therapist
| 항목 | 내용 |
|---|---|
| 목적 | 치료사 프로필 |
| 주요 필드 | `userId`(UK), `organizationId`, `specialty`, `licenseType`(자격 종류만, 면허번호 미저장) |
| PK / FK | `id` / `userId`→User, `organizationId`→Organization |
| 관계 | 1:N CareAssignment, RehabPlan, Consultation |
| 생성 주체 | 치료사 초대 수락 시 시스템 |
| 접근 | 본인 RU, 담당 환자 R(이름·전문분야), ADMIN R |
| 삭제·보관 | 퇴사 시 Membership 비활성. 작성 기록의 작성자 참조 유지를 위해 레코드 보존 |
| 민감도 | S3 |

#### Patient
| 항목 | 내용 |
|---|---|
| 목적 | 환자 프로필(임상 데이터의 루트) |
| 주요 필드 | `userId`(nullable, UK — 초대 수락 전 null), `organizationId`, `pseudonym`, `birthYear`, `sex`, `focusAreas`, `therapistMemo`, `deletedAt` |
| PK / FK | `id` / `userId`→User, `organizationId`→Organization |
| 관계 | 1:N CareAssignment, Consent, Assessment, RehabPlan, MotionSession, GaitResult, Consultation, TherapyNote, AIReport |
| 생성 주체 | THERAPIST(`POST /patients`, 동시에 환자 초대 코드 발급) 또는 ADMIN |
| 접근 | 본인 R(`therapistMemo` 제외)/U(제한), 배정 THERAPIST CRU, ADMIN R(메타: pseudonym, 상태, 배정 여부) |
| 삭제·보관 | 삭제 요청 → 30일 유예 → 하위 임상 데이터 HD, Patient 레코드 AN. 법적 보관 요건이 있는 실서비스와 달리 **데모 정책**임을 명시 |
| 민감도 | S2 |

#### CareAssignment
| 항목 | 내용 |
|---|---|
| 목적 | 치료사-환자 담당 관계. **치료사 데이터 접근 범위의 근거** |
| 주요 필드 | `organizationId`, `therapistId`, `patientId`, `status`, `isPrimary`, `startedAt`, `endedAt`, `assignedById` |
| PK / FK | `id` / `therapistId`→Therapist, `patientId`→Patient, `organizationId`→Organization. Partial UK(`therapistId`,`patientId`) WHERE status=ACTIVE |
| 관계 | N:1 Therapist, N:1 Patient |
| 생성 주체 | ADMIN (THERAPIST가 환자 생성 시 본인 자동 배정) |
| 접근 | ADMIN CRUD, THERAPIST/PATIENT R(본인 관련) |
| 삭제·보관 | 삭제하지 않고 `ENDED` 처리(접근 이력 근거) |
| 민감도 | S3 |

#### Consent
| 항목 | 내용 |
|---|---|
| 목적 | 영상 분석·녹음·외부 LLM 처리 등 처리 목적별 동의 기록 |
| 주요 필드 | `patientId`, `type`, `status`, `policyVersion`, `grantedAt`, `withdrawnAt`, `grantedByUserId`(본인), `evidence`(동의 화면 버전·UA 해시) |
| PK / FK | `id` / `patientId`→Patient |
| 관계 | N:1 Patient, 1:N Consultation(녹음 시 참조) |
| 생성 주체 | PATIENT 본인 |
| 접근 | 본인 CRU(철회), 배정 THERAPIST R, ADMIN R(유형·상태) |
| 삭제·보관 | 이력은 append-only(철회도 새 상태 기록). 환자 삭제 시 AN 후 보관 기간(1년, 데모 정책) 후 HD |
| 민감도 | S3 |

동의 유형:
| type | 필요한 기능 |
|---|---|
| `VIDEO_ANALYSIS` | 자세 측정, 운동 분석, 보행 분석 |
| `AUDIO_RECORDING` | 상담 녹음·STT |
| `EXTERNAL_LLM_PROCESSING` | SOAP 생성, AI 어시스턴트(외부 LLM 사용 시) |
| `DATA_RETENTION_RAW` | 보행 영상/녹음 원본 보관(기본 미보관) |
| `RESEARCH_USE` | 모델 학습 데이터 활용(서비스 데이터는 기본 미사용) |

### 3.2 Measurement

#### Assessment
| 항목 | 내용 |
|---|---|
| 목적 | 자세 측정 1회 |
| 주요 필드 | `organizationId`, `patientId`, `performedById`(본인 또는 치료사), `view`, `status`(`CREATED`/`ANALYZED`/`FAILED`), `quality`, `validFrameRatio`, `algorithmVersion`, `representativeLandmarks`(json), `deviceInfo`(json: 해상도, 모델 종류), `cameraLevelConfirmed` |
| PK / FK | `id` / `patientId`, `performedById`→User, `organizationId` |
| 관계 | 1:N AssessmentMetric |
| 생성 주체 | PATIENT 또는 배정 THERAPIST |
| 접근 | 본인 CR, 배정 THERAPIST CR |
| 삭제·보관 | 환자 삭제 시 HD. 개별 삭제는 THERAPIST만(오측정 정리) SD |
| 민감도 | S2 |

#### AssessmentMetric
| 항목 | 내용 |
|---|---|
| 목적 | 측정 지표 값(정규화 행 구조 → 지표별 추이 조회 용이) |
| 주요 필드 | `assessmentId`, `metricKey`, `side`(`LEFT`/`RIGHT`/`NONE`), `mean`, `std`, `min`, `max`, `validFrames`, `unit` |
| PK / FK | `id` / `assessmentId`→Assessment. 인덱스(`assessmentId`,`metricKey`) |
| 생성 주체 | 시스템(서버 분석 결과) |
| 접근·삭제·민감도 | 상위 Assessment를 따름 / S2 |

`metricKey` 초기 목록: `SHOULDER_TILT_DEG`, `PELVIC_TILT_DEG`, `SHOULDER_HEIGHT_DIFF_PCT`, `PELVIC_HEIGHT_DIFF_PCT`, `HEAD_LATERAL_OFFSET_PCT`, `ELBOW_ANGLE_DEG`, `KNEE_ANGLE_DEG`

#### MotionSession
| 항목 | 내용 |
|---|---|
| 목적 | 운동 수행 1회 기록 |
| 주요 필드 | `organizationId`, `patientId`, `rehabPlanItemId`, `planVersion`, `templateSnapshot`(json: 각도 기준·방향 등 수행 시점 값), `status`, `startedAt`, `endedAt`, `targetReps`, `clientRepCount`, `serverRepCount`, `partialReps`, `countDiscrepancy`, `avgFps`, `seriesStorageKey` 또는 `series`(jsonb, 소용량), `classifierModelVersionId`, `plannedMotionMatch`, `algorithmVersion` |
| PK / FK | `id` / `patientId`, `rehabPlanItemId`, `classifierModelVersionId`→ModelVersion |
| 관계 | 1:N MotionMetric, 0..1 AIJob(analysis), 피드백(보조 엔티티) |
| 생성 주체 | PATIENT (세션 시작), 시스템(분석 결과 갱신) |
| 접근 | 본인 CR, 배정 THERAPIST R |
| 삭제·보관 | 환자 삭제 시 HD. `IN_PROGRESS` 24시간 초과 → `ABANDONED` |
| 민감도 | S2 |

#### MotionMetric
| 항목 | 내용 |
|---|---|
| 목적 | 반복(rep) 단위 지표 |
| 주요 필드 | `motionSessionId`, `repIndex`, `setIndex`, `startMs`, `endMs`, `minAngle`, `maxAngle`, `rom`, `durationMs`, `reachedTarget`, `dtwSimilarity`, `source`(`CLIENT`/`SERVER`) |
| PK / FK | `id` / `motionSessionId`. UK(`motionSessionId`,`source`,`setIndex`,`repIndex`) |
| 생성 주체 | 시스템 |
| 접근·삭제·민감도 | 상위 MotionSession / S2 |

#### GaitResult
| 항목 | 내용 |
|---|---|
| 목적 | 보행 영상 분석 결과 |
| 주요 필드 | `organizationId`, `patientId`, `aiJobId`, `requestedById`, `stepCount`, `cadence`, `strideTimeMean`, `strideTimeStd`, `stepTimeLeft`, `stepTimeRight`, `symmetryIndex`, `kneeRomLeft/Right`, `ankleRomLeft/Right`, `series`(json, 다운샘플), `quality`, `validFrameRatio`, `algorithmVersion`, `videoDeletedAt` |
| PK / FK | `id` / `patientId`, `aiJobId`→AIJob |
| 생성 주체 | 시스템(분석 완료 시) |
| 접근 | 본인 R, 배정 THERAPIST R |
| 삭제·보관 | 환자 삭제 시 HD. 원본 영상은 이 테이블에 저장하지 않음 |
| 민감도 | S2 |

### 3.3 Rehabilitation

#### ExerciseTemplate
| 항목 | 내용 |
|---|---|
| 목적 | 기관 공용 운동 정의 및 분석 파라미터 |
| 주요 필드 | `organizationId`(null = 시스템 기본 템플릿), `motionType`, `name`, `description`, `view`, `side`, `trackedJoints`(json), `direction`, `startAngle`, `targetAngle`, `hysteresis`, `minRepMs`, `referenceSequence`(json, nullable), `version`, `isActive`, `createdById` |
| PK / FK | `id` / `organizationId`, `createdById` |
| 관계 | 1:N RehabPlanItem |
| 생성 주체 | THERAPIST, 시드(기본 3종) |
| 접근 | THERAPIST CRU(기관), PATIENT R(자신 계획에 포함된 것), ADMIN R |
| 삭제·보관 | 사용 중이면 비활성(`isActive=false`)만 허용. 수정 시 버전 증가 |
| 민감도 | S0 |

#### RehabPlan
| 항목 | 내용 |
|---|---|
| 목적 | 환자별 재활 계획 |
| 주요 필드 | `organizationId`, `patientId`, `therapistId`, `title`, `status`, `startDate`, `endDate`, `note`, `version` |
| PK / FK | `id` / `patientId`, `therapistId` |
| 관계 | 1:N RehabPlanItem, 1:N RehabPlanRevision(보조) |
| 생성 주체 | THERAPIST |
| 접근 | 배정 THERAPIST CRU, 본인 PATIENT R |
| 삭제·보관 | 삭제 불가, `COMPLETED`/보관. 환자 삭제 시 HD |
| 민감도 | S2 |

#### RehabPlanItem
| 항목 | 내용 |
|---|---|
| 목적 | 계획 내 개별 운동 처방 내용(치료사 입력) |
| 주요 필드 | `rehabPlanId`, `exerciseTemplateId`, `sets`, `repsPerSet`, `restSec`, `daysOfWeek`, `angleOverride`(json), `instruction`, `order` |
| PK / FK | `id` / `rehabPlanId`, `exerciseTemplateId` |
| 생성 주체 | THERAPIST |
| 접근·삭제·민감도 | 상위 RehabPlan / S2 |

### 3.4 Consultation & Notes

#### Consultation
| 항목 | 내용 |
|---|---|
| 목적 | 상담 1건 |
| 주요 필드 | `organizationId`, `patientId`, `therapistId`, `occurredAt`, `title`, `consentId`, `audioStorageKey`, `audioStatus`, `audioDurationSec`, `audioDeleteAfter` |
| PK / FK | `id` / `patientId`, `therapistId`, `consentId`→Consent |
| 관계 | 1:0..1 Transcript, 1:N TherapyNote |
| 생성 주체 | THERAPIST |
| 접근 | 배정 THERAPIST CR. PATIENT 직접 조회 불가(승인·공유된 TherapyNote로만) |
| 삭제·보관 | 오디오: 원문 확인 후 삭제 또는 30일 후 자동 삭제. 레코드는 환자 데이터 정책 |
| 민감도 | S2 |

#### Transcript
| 항목 | 내용 |
|---|---|
| 목적 | STT 결과 및 치료사 수정본 |
| 주요 필드 | `consultationId`(UK), `segmentsOriginal`(json: id, start, end, text, confidence), `segmentsEdited`(json: + speaker), `fullText`(검색 미사용), `sttModel`, `sttModelVersion`, `durationSec`, `processingMs`, `confirmedByTherapist`, `confirmedAt` |
| PK / FK | `id` / `consultationId` |
| 생성 주체 | 시스템(STT), THERAPIST(수정·확인) |
| 접근 | 배정 THERAPIST RU |
| 삭제·보관 | 환자 삭제 시 HD |
| 민감도 | S2 (최고 민감 자유 텍스트) |

#### TherapyNote
| 항목 | 내용 |
|---|---|
| 목적 | SOAP 치료 기록 (AI 초안 / 승인본 분리) |
| 주요 필드 | `organizationId`, `patientId`, `consultationId`, `transcriptId`, `status`(`DRAFT`/`APPROVED`), `kind`(`ORIGINAL`/`AMENDMENT`), `amendsNoteId`, `aiDraft`(json, 생성 직후 불변), `workingContent`(json, 치료사 편집 중), `approvedContent`(json, 승인 시 고정), `validationWarnings`, `llmModel`, `promptVersion`, `aiJobId`, `createdById`, `approvedById`, `approvedAt`, `sharedWithPatient` |
| PK / FK | `id` / `patientId`, `consultationId`, `transcriptId`, `amendsNoteId`→TherapyNote, `approvedById`→User |
| 관계 | N:1 Consultation, self(정정) |
| 생성 주체 | 시스템(AI 초안, `DRAFT`) 또는 THERAPIST(수동 작성) |
| 접근 | 배정 THERAPIST CRU(DRAFT만 수정), A. PATIENT: `APPROVED && sharedWithPatient`인 것만 R |
| 삭제·보관 | `APPROVED`는 수정·삭제 불가(정정은 AMENDMENT). `DRAFT`는 작성자 삭제 가능(HD). 환자 삭제 시 HD |
| 민감도 | S2 |

> 데이터 무결성: `status=APPROVED`이면 `approvedContent`, `approvedById`, `approvedAt`가 NOT NULL (DB CHECK 제약).

### 3.5 AI Ops

#### KnowledgeDocument
| 항목 | 내용 |
|---|---|
| 목적 | RAG 지식 원천 문서(기관 승인 자료) |
| 주요 필드 | `organizationId`, `title`, `description`, `audience`, `status`, `mimeType`, `storageKey`, `version`, `checksum`, `chunkCount`, `indexedAt`, `embeddingModel`, `uploadedById`, `approvedById`, `approvedAt` |
| PK / FK | `id` / `organizationId`, `uploadedById`, `approvedById` |
| 관계 | Qdrant 포인트(외부, `documentId` payload), AIJob(ingestion) |
| 생성 주체 | THERAPIST |
| 접근 | THERAPIST CRU·A(기관), ADMIN R(메타), PATIENT 직접 접근 불가(검색 응답 인용으로만) |
| 삭제·보관 | 보관(`ARCHIVED`) 시 Qdrant 포인트 즉시 삭제, 파일 SD |
| 민감도 | S0 (환자 정보 포함 금지 — 업로드 시 경고 및 PII 스캔) |

#### AIJob
| 항목 | 내용 |
|---|---|
| 목적 | 모든 비동기 AI 작업의 상태·감사 |
| 주요 필드 | `organizationId`, `requestedById`, `type`, `status`, `targetType`, `targetId`, `patientId`(nullable, 범위 검증용), `idempotencyKey`(UK), `bullJobId`, `attempts`, `progress`(0~100), `errorCode`, `errorMessage`(마스킹), `modelVersionId`, `startedAt`, `finishedAt`, `durationMs`, `costEstimate`(LLM) |
| PK / FK | `id` / `requestedById`, `modelVersionId` |
| 관계 | 0..1 AIReport, GaitResult, TherapyNote 등에서 참조 |
| 생성 주체 | 시스템(API 요청 시) |
| 접근 | 요청자 R, 배정 THERAPIST R(환자 관련), ADMIN R(메타: 유형·상태·오류코드, 결과 내용 제외)·재시도 |
| 삭제·보관 | RT 90일 후 HD(결과 엔티티는 별도 정책) |
| 민감도 | S3 |

#### AIReport
| 항목 | 내용 |
|---|---|
| 목적 | 측정·운동·상담 리포트(그래프 데이터 + 선택적 AI 서술) |
| 주요 필드 | `organizationId`, `patientId`, `aiJobId`, `type`, `periodStart`, `periodEnd`, `status`(`DRAFT`/`REVIEWED`), `content`(json: 결정적 수치 + `aiNarrative`), `pdfStorageKey`, `reviewedById`, `sharedWithPatient` |
| PK / FK | `id` / `patientId`, `aiJobId`, `reviewedById` |
| 생성 주체 | 시스템(THERAPIST 요청) |
| 접근 | 배정 THERAPIST CR·검토, PATIENT R(`REVIEWED && shared`) |
| 삭제·보관 | 환자 삭제 시 HD. PDF는 생성 후 90일 후 삭제(재생성 가능) |
| 민감도 | S2 |

#### ModelVersion
| 항목 | 내용 |
|---|---|
| 목적 | 직접 학습 모델 및 외부 모델 사용 버전 추적 |
| 주요 필드 | `name`, `version`, `kind`(`CLASSIFIER`/`STT`/`EMBEDDING`/`LLM`/`POSE`), `framework`, `status`, `artifactUri`, `metrics`(json), `datasetVersion`, `splitHash`, `trainingCommit`, `isSelfTrained`, `modelCardUri` |
| PK / FK | `id` / — . UK(`name`,`version`) |
| 관계 | 1:N AIJob, MotionSession |
| 생성 주체 | 개발자(배포 스크립트·시드) |
| 접근 | THERAPIST·ADMIN R |
| 삭제·보관 | 삭제하지 않음(`RETIRED`) — 과거 결과 재현성 |
| 민감도 | S0 |

### 3.6 Operations

#### AuditLog
| 항목 | 내용 |
|---|---|
| 목적 | 민감 데이터 접근·변경 및 관리 행위 이력 |
| 주요 필드 | `organizationId`, `actorUserId`, `actorRole`, `action`(`READ`/`CREATE`/`UPDATE`/`DELETE`/`APPROVE`/`LOGIN`/`LOGIN_FAILED`/`ACCESS_DENIED`/`EXPORT`/`CONSENT_CHANGE`/`ROLE_CHANGE`), `resourceType`, `resourceId`, `patientId`(nullable), `outcome`, `requestId`, `ipHash`, `userAgentHash`, `meta`(json, 민감 값 미포함), `createdAt` |
| PK / FK | `id` / `actorUserId`, `organizationId` |
| 생성 주체 | 시스템(인터셉터) |
| 접근 | ADMIN R(소속 기관). 수정·삭제 API 없음(append-only, DB 권한으로 UPDATE/DELETE 차단) |
| 삭제·보관 | RT 1년(데모 정책) 후 HD. 사용자 익명화 시에도 `actorUserId` 유지(User 레코드가 익명화됨) |
| 민감도 | S3 |

#### Notification
| 항목 | 내용 |
|---|---|
| 목적 | 인앱 알림 |
| 주요 필드 | `userId`, `organizationId`, `type`, `title`, `body`, `linkPath`, `readAt`, `createdAt` |
| PK / FK | `id` / `userId` |
| 생성 주체 | 시스템 |
| 접근 | 수신자 R·U(읽음) |
| 삭제·보관 | RT 90일 후 HD |
| 민감도 | S3 — 본문에 측정값·진단성 내용 포함 금지("새 피드백이 있습니다" 수준) |

### 3.7 보조 엔티티 (STEP 03에서 함께 설계)

| 엔티티 | 목적 |
|---|---|
| `RefreshToken` | 토큰 해시, `familyId`, `expiresAt`, `revokedAt`, `replacedById` (회전·재사용 탐지) |
| `Invitation` | 초대 코드 해시, 기관, 역할, 대상 `patientId`(환자 초대), 만료, 사용 여부 |
| `RehabPlanRevision` | 계획 버전 스냅샷(json), 변경자, 변경 사유 |
| `Feedback` | 치료사 피드백(`motionSessionId` 또는 `rehabPlanId`, 본문) |
| `DataDeletionRequest` | 삭제 요청 상태(`REQUESTED`/`SCHEDULED`/`COMPLETED`), 예정일 |

---

## 4. 데이터 접근 범위

### 4.1 범위 결정 규칙 (Service 계층 공통)

```mermaid
flowchart TB
    R["요청 (user, resource → patientId)"] --> O{"resource.organizationId == user.organizationId?"}
    O -->|No| D404["404 + AuditLog DENIED"]
    O -->|Yes| ROLE{"user.role"}
    ROLE -->|PATIENT| P{"patient.userId == user.id?"}
    P -->|No| D404
    P -->|Yes| PF{"리소스별 추가 조건<br/>(예: TherapyNote APPROVED && shared)"}
    ROLE -->|THERAPIST| T{"ACTIVE CareAssignment(therapist, patient)?"}
    T -->|No| D404
    T -->|Yes| OK["허용 + AuditLog(S2 리소스)"]
    ROLE -->|ADMIN| A{"리소스가 운영 메타데이터?"}
    A -->|No (S2 내용)| D403["403"]
    A -->|Yes| OK
    PF -->|Yes| OK
    PF -->|No| D404
```

- 존재 여부 노출 방지를 위해 범위 밖 리소스는 `404`, 역할상 원천 불가한 엔드포인트는 `403`.
- 목록 조회는 WHERE 절에 범위 조건을 포함한다(조회 후 필터링 금지).
- Prisma 미들웨어/확장으로 `organizationId` 누락 쿼리를 개발 모드에서 경고(STEP 05).
- (E3) PostgreSQL Row Level Security를 2차 방어선으로 검토.

### 4.2 ADMIN의 임상 데이터 비접근 보장

| 수단 | 내용 |
|---|---|
| API | ADMIN 전용 엔드포인트는 메타데이터 DTO만 반환(`PatientAdminView`: id, pseudonym, status, assignedTherapistCount) |
| Service | 임상 리소스 서비스는 ADMIN 역할에 대해 `403` |
| 테스트 | 역할 × 엔드포인트 권한 매트릭스 E2E 테스트에 ADMIN → 임상 API 403 케이스 포함 |

---

## 5. 주요 인덱스 (초안)

| 테이블 | 인덱스 |
|---|---|
| CareAssignment | (`therapistId`, `status`), (`patientId`, `status`) |
| MotionSession | (`patientId`, `startedAt` DESC), (`organizationId`, `status`) |
| Assessment | (`patientId`, `createdAt` DESC) |
| AssessmentMetric | (`assessmentId`, `metricKey`) |
| TherapyNote | (`patientId`, `status`), (`organizationId`, `status`, `createdAt`) — 검토 대기 목록 |
| AIJob | (`status`, `type`), (`targetType`, `targetId`), UK(`idempotencyKey`) |
| AuditLog | (`organizationId`, `createdAt` DESC), (`patientId`, `createdAt` DESC) |
| Notification | (`userId`, `readAt`, `createdAt` DESC) |

---

## 6. 외부 저장소 데이터

| 저장소 | 키 구조 | 내용 | 수명 |
|---|---|---|---|
| S3 호환 저장소 `remove-private` | `tmp/gait/{orgId}/{jobId}.mp4` | 보행 영상 | Lifecycle 1일 + 분석 후 즉시 삭제 |
| | `audio/{orgId}/{consultationId}.webm` | 상담 녹음 | 최대 30일 |
| | `series/{orgId}/{sessionId}.json.gz` | 운동 시계열(대용량) | 환자 데이터 정책 |
| | `knowledge/{orgId}/{docId}/v{n}.pdf` | 지식 문서 | 문서 정책 |
| | `reports/{orgId}/{reportId}.pdf` | 리포트 PDF | 90일 |
| Qdrant | collection `knowledge_chunks` | 청크 벡터 + payload(환자 정보 없음) | 문서 수명 |
| PostgreSQL `langgraph` 스키마 | LangGraph 체크포인트 | 워크플로우 상태(마스킹 데이터) | 완료 후 30일 |
| Redis | BullMQ 키, rate limit | 작업 메타데이터(ID만, 본문 미포함) | 완료 작업 7일, 실패 작업 30일 |
