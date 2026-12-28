# 14. ERD (STEP 03 확정)

> 기준: [apps/backend/prisma/schema.prisma](../apps/backend/prisma/schema.prisma) · 마이그레이션 `20261228050944_init_remove_schema`
> 32개 모델은 **모두 초기 마이그레이션으로 생성됨**(후속 마이그레이션으로 미룬 모델 없음). 엔티티 사전은 [05-database-design.md](05-database-design.md).
> 다이어그램은 핵심 컬럼만 표시한다. `org` = `organization_id`.

---

## 1. 전체 관계도 (도메인 단위)

```mermaid
flowchart LR
    subgraph Tenancy["Identity & Tenancy"]
        U[User] --> M[Membership]
        O[Organization] --> M
        M --> P[Patient]
        M --> T[Therapist]
        P --> CA[CareAssignment]
        T --> CA
        P --> C[Consent]
        O --> MA[MediaAsset]
    end
    subgraph Measure["Assessment"]
        P --> A[Assessment]
        A --> AM[AssessmentMetric]
        A --> G[GaitResult]
    end
    subgraph Rehab["Rehabilitation"]
        O --> ET[ExerciseTemplate]
        P --> RP[RehabPlan]
        RP --> RPI[RehabPlanItem]
        ET --> RPI
        RPI --> RS[RehabSchedule]
    end
    subgraph Motion["Motion"]
        RPI --> MS[MotionSession]
        ET --> MS
        MS --> MM[MotionMetric]
        MS --> MR[MotionRepetition]
        MS --> SA[MotionSeriesArtifact]
    end
    subgraph Clinical["Consultation & Notes"]
        P --> CO[Consultation]
        C -.AUDIO_RECORDING.-> CO
        MA -.recording.-> CO
        CO --> TR[Transcript]
        TR --> TS[TranscriptSegment]
        CO --> TN[TherapyNote]
        TR --> TN
    end
    subgraph Knowledge["RAG"]
        KD[KnowledgeDocument] --> KC[KnowledgeChunk]
    end
    subgraph AI["AI Ops"]
        MV[ModelVersion] --> ME[ModelEvaluation]
        J[AIJob] --> X[AIExecution]
        P --> R[AIReport]
    end
    subgraph Ops["Operations"]
        U --> N[Notification]
        U --> AL[AuditLog]
    end
    MV -.-> A & MS & G & TR & TN & KC & X & R
    J -.target 1개.-> A & MS & CO & KD & R
```

---

## 2. 사용자 · 기관 · 동의

```mermaid
erDiagram
    User ||--o{ Membership : "joins"
    Organization ||--o{ Membership : "has"
    Membership ||--o| Patient : "PATIENT role"
    Membership ||--o| Therapist : "THERAPIST role"
    Organization ||--o{ Patient : "registers"
    Organization ||--o{ Therapist : "employs"
    Patient ||--o{ CareAssignment : "cared by"
    Therapist ||--o{ CareAssignment : "assigned"
    Patient ||--o{ Consent : "grants"
    Patient ||--o{ MediaAsset : "owns files"
    User ||--o{ MediaAsset : "uploads"

    User {
        uuid id PK
        varchar email UK "소문자 정규화 CHECK"
        varchar password_hash "nullable, API 미노출"
        user_status status
        bool is_platform_admin
        timestamptz deleted_at
    }
    Organization {
        uuid id PK
        varchar slug UK
        bool is_active
        bool is_demo
        timestamptz deleted_at
    }
    Membership {
        uuid id PK
        uuid organization_id FK
        uuid user_id FK
        user_role role
        membership_status status
    }
    Patient {
        uuid id PK
        uuid organization_id FK
        uuid membership_id FK "UK"
        user_role membership_role "PATIENT 고정"
        varchar patient_code "org 내 UK"
        varchar display_name "가명"
        smallint birth_year "nullable"
    }
    Therapist {
        uuid id PK
        uuid organization_id FK
        uuid membership_id FK "UK"
        user_role membership_role "THERAPIST 고정"
        varchar therapist_code "org 내 UK"
    }
    CareAssignment {
        uuid id PK
        uuid organization_id FK
        uuid patient_id FK "org 복합 FK"
        uuid therapist_id FK "org 복합 FK"
        assignment_status status "ACTIVE 쌍 부분 UK"
        timestamptz ended_at
    }
    Consent {
        uuid id PK
        uuid organization_id FK
        uuid patient_id FK
        consent_type consent_type
        consent_status status "GRANTED 1개 부분 UK"
        timestamptz granted_at
        timestamptz revoked_at
    }
    MediaAsset {
        uuid id PK
        uuid organization_id FK
        uuid patient_id FK "nullable"
        media_type media_type
        varchar bucket "bucket+key UK"
        varchar storage_key
        bigint size_bytes ">= 0"
        timestamptz expires_at
    }
```

**핵심 제약**
- `Patient(membership_id, organization_id, membership_role)` → `Membership(id, organization_id, role)` 복합 FK + `membership_role = 'PATIENT'` CHECK: **다른 기관·다른 역할의 Membership에 환자 프로필을 붙일 수 없다.** Therapist도 동일.
- `CareAssignment`는 `(org, patient_id)`, `(org, therapist_id)` 두 복합 FK로 **같은 기관끼리만** 연결된다.

---

## 3. 자세 · 운동 · 보행 분석

```mermaid
erDiagram
    Patient ||--o{ Assessment : "measured"
    Therapist |o--o{ Assessment : "performed by"
    Assessment ||--o{ AssessmentMetric : "contains"
    Assessment ||--o| GaitResult : "GAIT only"
    Organization ||--o{ ExerciseTemplate : "owns"
    Patient ||--o{ RehabPlan : "follows"
    Therapist ||--o{ RehabPlan : "authors"
    RehabPlan |o--o{ RehabPlan : "parent version"
    RehabPlan ||--o{ RehabPlanItem : "includes"
    ExerciseTemplate ||--o{ RehabPlanItem : "used in"
    RehabPlanItem ||--o{ RehabSchedule : "scheduled"
    Patient ||--o{ MotionSession : "performs"
    RehabPlanItem |o--o{ MotionSession : "executed as"
    ExerciseTemplate ||--o{ MotionSession : "template"
    MotionSession ||--o{ MotionMetric : "summary"
    MotionSession ||--o{ MotionRepetition : "reps"
    MotionSession ||--o{ MotionSeriesArtifact : "series file"
    ModelVersion |o--o{ Assessment : "analyzed by"
    ModelVersion |o--o{ MotionSession : "analyzed by"
    ModelVersion |o--o{ GaitResult : "analyzed by"

    Assessment {
        uuid id PK
        uuid organization_id FK
        uuid patient_id FK
        assessment_type assessment_type
        capture_direction capture_direction
        assessment_status status
        timestamptz captured_at "촬영 시각"
        varchar algorithm_version
        float quality_score "0~1"
        jsonb capture_metadata
    }
    AssessmentMetric {
        uuid id PK
        uuid assessment_id FK "org 복합 FK"
        varchar metric_code "assessment+code+side UK"
        body_side body_side
        float value "null = 측정 불가"
        measurement_unit unit
        metric_status status
        float confidence "0~1"
    }
    GaitResult {
        uuid id PK
        uuid assessment_id FK "UK, GAIT만"
        int assessed_step_count
        float cadence_estimate "steps/min"
        int average_cycle_duration_ms
        float temporal_asymmetry "ratio"
    }
    ExerciseTemplate {
        uuid id PK
        varchar exercise_code "org+code+version UK"
        int version
        exercise_analysis_type analysis_type
        jsonb analysis_config "치료사 입력"
        bool is_demo
    }
    RehabPlan {
        uuid id PK
        uuid parent_plan_id FK "이전 버전"
        rehab_plan_status status "환자당 ACTIVE 1개"
        date start_date
        date end_date
        int version
    }
    RehabPlanItem {
        uuid id PK
        uuid rehab_plan_id FK
        uuid exercise_template_id FK
        int target_repetitions "1~1000"
        int target_sets "1~50"
        jsonb analysis_config_snapshot
    }
    MotionSession {
        uuid id PK
        uuid rehab_plan_item_id FK "nullable"
        motion_session_status status "전이 트리거"
        int detected_repetitions "null = 측정 실패"
        int rehab_plan_version_snapshot
        jsonb analysis_config_snapshot
        varchar idempotency_key "org+key UK"
    }
    MotionRepetition {
        uuid id PK
        uuid motion_session_id FK
        int repetition_index "session+index UK"
        int start_offset_ms
        int end_offset_ms ">= start"
        repetition_quality quality_status
    }
    MotionSeriesArtifact {
        uuid id PK
        varchar storage_key UK
        series_format format
        coordinate_system coordinate_system
        float sample_rate "Hz"
    }
```

**핵심 제약**
- `GaitResult(assessment_id, org, assessment_type)` → `Assessment(id, org, assessment_type)` 복합 FK + `assessment_type = 'GAIT'` CHECK: **보행 결과는 GAIT 측정에만** 붙는다.
- 프레임별 33개 관절 좌표는 행으로 저장하지 않는다. 대신 `MotionSeriesArtifact`가 Object Storage 파일을 참조한다.

---

## 4. 상담 · 전사 · 치료 기록

```mermaid
erDiagram
    Patient ||--o{ Consultation : "attends"
    Therapist ||--o{ Consultation : "conducts"
    Consent |o--o{ Consultation : "AUDIO_RECORDING"
    MediaAsset |o--o{ Consultation : "recording"
    Consultation ||--o{ Transcript : "versions"
    Transcript |o--o{ Transcript : "parent (STT→edit)"
    Transcript ||--o{ TranscriptSegment : "segments"
    Consultation |o--o{ TherapyNote : "documents"
    Transcript |o--o{ TherapyNote : "source"
    TherapyNote |o--o{ TherapyNote : "parent version"
    User |o--o{ TherapyNote : "approved by"
    ModelVersion |o--o{ Transcript : "STT model"
    ModelVersion |o--o{ TherapyNote : "LLM"

    Consultation {
        uuid id PK
        uuid consent_id FK "같은 환자 + AUDIO_RECORDING"
        uuid media_asset_id FK "있으면 consent 필수"
        consultation_status status
    }
    Transcript {
        uuid id PK
        uuid consultation_id FK
        uuid parent_transcript_id FK
        transcript_origin origin "STT, MANUAL_EDIT, SYNTHETIC"
        text transcript_text "S2 민감"
        int version "consultation+version UK"
    }
    TranscriptSegment {
        uuid id PK
        uuid transcript_id FK
        int segment_index "transcript+index UK"
        int start_offset_ms
        int end_offset_ms
        varchar speaker_label "null = 미확인"
        float confidence "null = 미제공"
    }
    TherapyNote {
        uuid id PK
        uuid parent_note_id FK
        int version
        jsonb subjective "null = 미기재"
        jsonb objective
        jsonb assessment
        jsonb plan
        therapy_note_status status "APPROVED 불변 트리거"
        jsonb evidence_references
        uuid approved_by_user_id FK
        timestamptz approved_at
    }
```

**핵심 제약**
- `Consultation(consent_id, org, patient_id, consent_type)` → `Consent(id, org, patient_id, consent_type)` + `consent_type = 'AUDIO_RECORDING'` CHECK: **다른 환자의 동의, 녹음이 아닌 유형의 동의를 연결할 수 없다.** 또한 `media_asset_id IS NULL OR consent_id IS NOT NULL`이다.
- `therapy_notes_guard` 트리거: APPROVED 행은 내용을 바꾸거나 삭제할 수 없다. 허용되는 변경은 `APPROVED → SUPERSEDED`(새 버전 승인 시)뿐이다.

---

## 5. RAG · AI 모델 · 작업 · 리포트

```mermaid
erDiagram
    Organization ||--o{ KnowledgeDocument : "curates"
    KnowledgeDocument ||--o{ KnowledgeChunk : "chunks"
    ModelVersion ||--o{ KnowledgeChunk : "embedding model"
    ModelVersion ||--o{ ModelEvaluation : "evaluated"
    AIJob ||--o{ AIExecution : "attempts"
    ModelVersion |o--o{ AIExecution : "model"
    Assessment |o--o{ AIJob : "target"
    MotionSession |o--o{ AIJob : "target"
    Consultation |o--o{ AIJob : "target"
    KnowledgeDocument |o--o{ AIJob : "target"
    AIReport |o--o{ AIJob : "target"
    Patient ||--o{ AIReport : "about"
    User |o--o{ AIReport : "approved by"

    KnowledgeDocument {
        uuid id PK
        document_status status
        knowledge_audience audience
        int document_version
        varchar checksum
        timestamptz approved_at "APPROVED면 필수"
    }
    KnowledgeChunk {
        uuid id PK
        uuid document_id FK
        int chunk_index "document+index UK"
        uuid vector_point_id UK "Qdrant point"
        varchar content_hash
        index_status index_status
    }
    ModelVersion {
        uuid id PK
        varchar model_name "name+version UK"
        model_type model_type
        model_origin origin "SELF_TRAINED 구분"
        model_status status "VALIDATED = 내부 테스트"
        varchar artifact_key "가중치는 Storage"
    }
    ModelEvaluation {
        uuid id PK
        uuid model_version_id FK
        jsonb metrics "실측 후에만 기록"
        varchar split_strategy
        int sample_count
    }
    AIJob {
        uuid id PK
        ai_job_type job_type
        ai_job_status status "전이 트리거"
        uuid assessment_id FK "대상 FK 정확히 1개"
        uuid motion_session_id FK
        uuid consultation_id FK
        uuid knowledge_document_id FK
        uuid report_id FK
        varchar idempotency_key "org+key UK"
        int progress "0~100"
    }
    AIExecution {
        uuid id PK
        uuid ai_job_id FK
        varchar operation "job+op+attempt UK"
        int attempt_number
        int input_tokens "LLM만"
        decimal estimated_cost
        char currency
        varchar trace_id
    }
    AIReport {
        uuid id PK
        report_type report_type
        report_status status
        jsonb report_data "결정적 수치"
        uuid media_asset_id FK "PDF"
    }
```

**핵심 제약**
- `ai_jobs_single_target_chk`: `num_nonnulls(assessment_id, motion_session_id, consultation_id, knowledge_document_id, report_id) = 1`
- `ai_jobs_target_matches_type_chk`: 작업 유형과 대상 FK가 일치해야 한다. 예를 들어 TRANSCRIPTION은 consultation_id여야 한다.
- `ai_jobs_one_active_per_*_key`: 같은 대상·유형에 QUEUED/RUNNING 작업은 하나만 있을 수 있다(부분 유니크).

---

## 6. 운영 (알림 · 감사 로그)

```mermaid
erDiagram
    User ||--o{ Notification : "receives"
    Organization |o--o{ Notification : "scope"
    User |o--o{ AuditLog : "actor"
    Organization |o--o{ AuditLog : "scope"
    Notification {
        uuid id PK
        uuid user_id FK
        notification_type notification_type
        varchar message "민감정보 금지"
        timestamptz read_at
    }
    AuditLog {
        uuid id PK
        audit_action action
        varchar resource_type
        varchar resource_id "FK 없음(삭제 후 보존)"
        varchar request_id
        jsonb metadata "원문 금지"
    }
```

`audit_logs_append_only` 트리거는 UPDATE를 항상 막습니다. DELETE는 보관기간 배치가 트랜잭션 안에서 `remove.audit_purge=on`을 설정한 경우에만 허용합니다.

---

## 7. 관계 검토 결과

| 항목 | 결과 |
|---|---|
| 관계명 충돌 | User↔(TherapyNote/AIReport/KnowledgeDocument 등) 다중 관계는 모두 이름 있는 relation(`TherapyNoteApprover` 등)으로 구분 |
| 역방향 relation | 모든 relation에 역방향 필드 정의(prisma validate 통과) |
| 1:1 | Membership–Patient, Membership–Therapist, Assessment–GaitResult (정의 측 필드 조합 UK) |
| Optional | therapist(측정·리포트), rehabPlanItem(세션), consent·mediaAsset(상담), modelVersion(분석 결과) 등은 선택 관계. 복합 FK는 MATCH SIMPLE이라 대상 ID가 null이면 검사하지 않는다 |
| Cascade | 부모가 삭제되면 의미가 없는 하위 행에만 적용: AssessmentMetric, RehabPlanItem, RehabSchedule, MotionMetric, MotionRepetition, TranscriptSegment, KnowledgeChunk, AIExecution, GaitResult, Notification(사용자). 나머지 86개 FK는 **RESTRICT** |
| SetNull 미사용 | 복합 FK에 SET NULL을 쓰면 `organization_id`까지 null이 되므로 사용하지 않음. AuditLog FK도 append-only 트리거와 충돌해서 RESTRICT |
| 순환 참조 | 자기 참조(RehabPlan, Transcript, TherapyNote 버전)만 존재하며 모두 nullable |
| Composite FK | org 포함 복합 FK 45개 + 역할·유형 포함 복합 FK 4개(Patient, Therapist, GaitResult, Consultation) |
| 고아 데이터 | 하위 행은 Cascade 또는 RESTRICT로 고아가 생기지 않음. Object Storage·Qdrant는 DB 트랜잭션 밖이므로 정리 배치로 정합성을 유지([16-data-governance.md](16-data-governance.md) §5) |
