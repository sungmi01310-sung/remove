# 05. 데이터베이스 설계 (STEP 03 구현 반영)

> **상태**: STEP 03에서 실제 구현했습니다. 32개 모델 전체가 초기 마이그레이션 `20261228050944_init_remove_schema`로 생성되어 있으며, 후속 마이그레이션으로 미룬 모델은 없습니다.
> 기준 파일: [apps/backend/prisma/schema.prisma](../apps/backend/prisma/schema.prisma) · 마이그레이션 SQL: `apps/backend/prisma/migrations/`
> 관련 문서: ERD [14](14-erd.md) · Prisma 운영 [13](13-prisma-setup.md) · AI 계약 [15](15-ai-data-contract.md) · 데이터 거버넌스 [16](16-data-governance.md)
> STEP 01 개념 모델 초안은 [archive/05-database-design.step01.md](archive/05-database-design.step01.md)에 보존했으며, 달라진 점은 §9에 정리했습니다.

---

## 1. 데이터베이스 아키텍처

```mermaid
flowchart LR
    API["NestJS (PrismaService)<br/>Prisma 7 + @prisma/adapter-pg"] -->|SQL| PG[("PostgreSQL<br/>schema public<br/>32 tables")]
    API -->|S3 API, presigned| OBJ[("Object Storage<br/>원본 미디어·시계열·PDF·모델 가중치")]
    AI["FastAPI AI Server"] -->|vector + payload| QD[("Qdrant<br/>임베딩 벡터")]
    AI -.read.-> OBJ
    PG -. "storage_key 참조" .-> OBJ
    PG -. "vector_point_id 참조" .-> QD
    API -->|queue, 임시 세션| RD[("Redis")]
```

| 저장소 | 저장하는 것 | 저장하지 않는 것 |
|---|---|---|
| PostgreSQL | 계정·기관·배정·동의, 측정 세션과 **요약 지표**, 반복 단위 결과, 전사 텍스트·세그먼트, SOAP 기록, 작업 상태, 파일·벡터의 **메타데이터와 키** | 원본 영상·음성(Base64 포함), 프레임별 관절 좌표 전체, 모델 가중치, 임베딩 벡터 |
| Object Storage | 동의받은 미디어, 시계열 파일(`MotionSeriesArtifact`), 리포트 PDF, 모델 아티팩트 | — |
| Qdrant | 지식 청크 벡터 + payload(`organizationId`, `documentId`, `documentVersion`, `status`, `audience`) | 환자 데이터 |
| Redis | 큐·진행 중 세션의 임시 데이터(STEP 07/13) | 영구 기록 |

---

## 2. 설계 규칙

| 규칙 | 구현 |
|---|---|
| ID | 모든 모델 `uuid` 타입, 기본값 `uuid(7)`(Prisma 생성, 시간순 정렬 가능). Frontend·Backend·AI 서버 모두 UUID 문자열로 교환 |
| 시간 | `timestamptz(3)`, 서버는 UTC로 저장하고 화면 표시는 클라이언트 시간대로 변환. **프레임·세그먼트 시간은 세션 기준 상대 offset(ms)** 으로 따로 저장(`start_offset_ms` 등). 촬영 시각(`captured_at`)과 서버 저장 시각(`created_at`)도 구분 |
| 네이밍 | Model PascalCase / field camelCase / table·column snake_case(`@@map`, `@map`) / enum type snake_case(`user_role`) |
| 삭제 표시 | `deleted_at`(User, Organization, Patient, Therapist, MediaAsset, MotionSeriesArtifact, KnowledgeDocument), 비활성 플래그(`is_active`, `status`) |
| 테넌트 | 기관 소속 엔티티는 `organization_id` + `@@unique([organizationId, id])`, 자식은 `(organization_id, parent_id)` 복합 FK |
| 측정값 | 단위 enum(`measurement_unit`), `algorithm_version`, `model_version_id`, `confidence`(0~1), `status`(VALID/LOW_CONFIDENCE/UNAVAILABLE). **측정 실패 = `value NULL`**(0과 구분, CHECK로 강제) |
| 실수 | `remove_is_finite()` CHECK로 NaN·±Infinity 저장 차단(PostgreSQL double은 기본 허용) |
| JSON | 스키마가 바뀔 수 있는 설정·메타데이터만 `jsonb`(조회 조건이 되는 값은 컬럼으로 분리). 설정 JSON은 `jsonb_typeof = 'object'` CHECK |
| FK 삭제 정책 | 기본 RESTRICT(86개), 부모 없이 의미 없는 하위 행만 CASCADE(10개), SET NULL 미사용 |

---

## 3. 엔티티 사전

표기: **PK**는 모두 `id uuid`입니다. **민감도**: S1 직접 식별 / S2 건강 관련 / S3 운영 메타 / S0 비민감. **삭제**: SD=소프트 삭제, AN=익명화, HD=하드 삭제, RT=보관 후 삭제, IMM=불변. `(org,x)`는 `(organization_id, x_id)` 복합 FK입니다.

### 3.1 Identity & Tenancy

| 모델 (table) | 목적 | 주요 컬럼 | FK | Unique / Index · 제약 | 생성 주체 | 접근 | 삭제 | 민감 |
|---|---|---|---|---|---|---|---|---|
| **User** (`users`) | 공통 계정 | email, password_hash(null 허용), display_name, status, is_platform_admin, deleted_at | — | UK email · IX status · CHECK 소문자 정규화 | 초대 수락·Seed | 본인, ADMIN(메타) | SD → AN(이메일·이름 익명화, 감사 로그 보존) | S1 |
| **Organization** (`organizations`) | 의료기관(테넌트) | name, slug, description, is_active, is_demo | — | UK slug · CHECK slug 형식 | Platform Admin | 소속 사용자 | SD(비활성 → 소속 데이터 접근 차단, 서비스 계층) | S0 |
| **Membership** (`memberships`) | 사용자-기관-역할 | role, status(ACTIVE/INVITED/INACTIVE), joined_at | org, user | UK(org,user) · UK(id,org,role) · IX user · IX(org,role,status) | 초대·ADMIN | 본인, ADMIN | 비활성 처리(이력 보존) | S3 |
| **Patient** (`patients`) | 기관별 환자 프로필 | patient_code, display_name(가명), birth_year, membership_role(PATIENT 고정) | org, **(membership,org,role)→Membership** | UK membership · UK(org,patient_code) · UK(org,id) · CHECK role=PATIENT, birth_year 범위 | 치료사·ADMIN | 본인, 배정 치료사, ADMIN(메타) | SD → 하위 임상 데이터 HD 후 AN | S2 |
| **Therapist** (`therapists`) | 기관별 치료사 프로필 | therapist_code, display_name, specialization, membership_role(THERAPIST 고정) | org, (membership,org,role) | UK membership · UK(org,therapist_code) · CHECK role=THERAPIST | 초대 수락 | 본인, 담당 환자(이름), ADMIN | SD(작성 기록 참조 유지) | S3 |
| **CareAssignment** (`care_assignments`) | 환자-담당 치료사 | status, assigned_at, ended_at | org, (org,patient), (org,therapist) | **부분 UK(patient,therapist) WHERE ACTIVE** · IX(org,therapist,status) · IX(org,patient,status) · CHECK ENDED⇔ended_at | ADMIN(치료사가 환자 등록 시 자동) | ADMIN, 당사자 | 삭제 없음, ENDED로 종료(이력 보존) | S3 |

### 3.2 Consent & Media

| 모델 | 목적 | 주요 컬럼 | FK | Unique / Index · 제약 | 생성 | 접근 | 삭제 | 민감 |
|---|---|---|---|---|---|---|---|---|
| **Consent** (`consents`) | 처리 목적별 동의 이력 | consent_type, status, policy_version, granted_at, revoked_at | org, (org,patient) | **부분 UK(patient,type) WHERE GRANTED** · UK(id,org,patient,type) · IX(org,patient,type,granted_at DESC) · CHECK REVOKED⇔revoked_at · 트리거: 철회 후 복구 금지·핵심 필드 불변 | 환자 본인 | 본인, 배정 치료사, ADMIN(유형·상태) | 철회도 기록으로 남김. 환자 삭제 시 AN 후 RT | S3 |
| **MediaAsset** (`media_assets`) | 파일 메타데이터 | media_type, bucket, storage_key, mime_type, size_bytes, checksum, duration_ms, expires_at | org, owner_user, (org,patient)? | UK(bucket,storage_key) · IX(org,patient) · IX expires_at · CHECK size≥0, duration≥0 | 업로드 API(STEP 12/14) | 권한 검증 후 제한 URL | 만료 배치가 객체 삭제 → deleted_at | S2(환자 미디어) |

동의 유형: `CAMERA`, `AUDIO_RECORDING`, `OPTIONAL_MEDIA_STORAGE`, `AI_PROCESSING`, `EXTERNAL_LLM_PROCESSING`. 마지막 유형은 STEP 03에서 추가했습니다(외부 LLM 전송 동의, docs/08 §8.3).

### 3.3 Assessment

| 모델 | 목적 | 주요 컬럼 | FK | Unique / Index · 제약 | 생성 | 접근 | 삭제 | 민감 |
|---|---|---|---|---|---|---|---|---|
| **Assessment** (`assessments`) | 측정 세션(자세·보행·움직임) | assessment_type, capture_direction, status, captured_at, completed_at, algorithm_version, processing_time_ms, quality_score, capture_metadata, error_code | org, (org,patient), (org,therapist)?, model_version? | UK(org,id) · UK(id,org,type) · IX(org,patient,captured_at DESC) · IX(org,type,status) · CHECK quality 0~1, COMPLETED⇒completed_at, completed≥captured | 환자·배정 치료사 | 본인, 배정 치료사 | 환자 삭제 시 HD | S2 |
| **AssessmentMetric** (`assessment_metrics`) | 개별 지표 | metric_code, body_side, value, unit, status, confidence, sample_count, measurement_method | org, (org,assessment) CASCADE | UK(assessment,code,side) · IX(org,code) · CHECK status/value, confidence 0~1, code 형식, finite | 시스템(분석 결과) | 상위와 동일 | 상위 CASCADE | S2 |
| **GaitResult** (`gait_results`) | 보행 지표(1:1) | assessed_step_count, cadence_estimate, *_cycle_duration_ms, temporal_asymmetry, observed_knee_angle_range, quality_score, algorithm_version, metadata | org, **(assessment,org,type=GAIT)** CASCADE, model_version? | UK assessment · CHECK type='GAIT', 음수 금지 | 시스템 | 본인, 배정 치료사 | 상위 CASCADE | S2 |

> 단위 규칙: 각도는 `deg`(카메라 추정값), 비율은 `ratio`, 정규화 좌표는 `normalized_coordinate`. **길이 단위(m, cm)는 enum에 없습니다.** 카메라 보정 없이 절대 거리를 저장하지 못하도록 막기 위함입니다. 진단 필드나 정상/비정상 판정 필드도 두지 않았습니다. 측정 단위와 조건은 [15-ai-data-contract.md](15-ai-data-contract.md) §4를 따릅니다.

### 3.4 Rehabilitation

| 모델 | 목적 | 주요 컬럼 | FK | Unique / Index · 제약 | 생성 | 접근 | 삭제 | 민감 |
|---|---|---|---|---|---|---|---|---|
| **ExerciseTemplate** (`exercise_templates`) | 운동 정의·분석 설정 | exercise_code, version, name, description, category, analysis_type, required_landmarks(int[]), analysis_config, is_demo, is_active | org, created_by_user, (org,reference_media)? | UK(org,code,version) · CHECK landmarks 0~32, config object, code 형식 | 치료사·Seed | 기관 치료사, 계획 포함 시 환자 | 사용 중이면 비활성만, 수정은 새 version | S0 |
| **RehabPlan** (`rehab_plans`) | 환자별 계획 | title, description, status, start_date, end_date, version, parent_plan_id | org, (org,patient), (org,therapist), (org,parent_plan)? | **부분 UK(org,patient) WHERE ACTIVE** · IX(org,patient,status) · CHECK date range, ACTIVE⇒start_date | 치료사 | 배정 치료사, 본인 | 삭제 없음, ACTIVE 수정 시 새 버전 + 이전 SUPERSEDED | S2 |
| **RehabPlanItem** (`rehab_plan_items`) | 계획 내 운동 | sort_order, target_repetitions, target_sets, target_duration_seconds, therapist_instruction, analysis_config_snapshot | org, (org,plan) CASCADE, (org,template) | UK(plan,sort_order) · CHECK reps 1~1000, sets 1~50, duration 1~7200 | 치료사 | 상위와 동일 | 상위 CASCADE | S2 |
| **RehabSchedule** (`rehab_schedules`) | 재활 일정 | scheduled_at, completed_at, status | org, (org,patient), (org,therapist)?, (org,plan_item) CASCADE | IX(org,patient,scheduled_at) · CHECK COMPLETED⇔completed_at | 치료사·시스템 | 본인, 배정 치료사 | 상위 CASCADE | S2 |

### 3.5 Motion

| 모델 | 목적 | 주요 컬럼 | FK | Unique / Index · 제약 | 생성 | 삭제 | 민감 |
|---|---|---|---|---|---|---|---|
| **MotionSession** (`motion_sessions`) | 운동 세션 | status, started_at, ended_at, duration_ms, detected_repetitions, target_repetitions_snapshot, rehab_plan_version_snapshot, valid/total_frame_count, analysis_config_snapshot, algorithm_version, idempotency_key | org, (org,patient), (org,plan_item)?, (org,template), model_version? | **UK(org,idempotency_key)** · IX(org,patient,started_at DESC) · IX(org,status) · CHECK 기간, 음수 금지, valid≤total, COMPLETED⇒시각 · **트리거 상태 전이** | 환자·시스템 | 환자 삭제 시 HD | S2 |
| **MotionMetric** (`motion_metrics`) | 세션 요약 지표 | metric_code, value, unit, status, confidence, metadata | (org,session) CASCADE | UK(session,code) · CHECK status/value, finite | 시스템 | CASCADE | S2 |
| **MotionRepetition** (`motion_repetitions`) | 반복 단위 결과 | repetition_index, start/end_offset_ms, observed_min/max_angle, similarity_score, confidence, quality_status | (org,session) CASCADE | UK(session,index) · CHECK end≥start≥0, min≤max, 점수 0~1 | 시스템 | CASCADE | S2 |
| **MotionSeriesArtifact** (`motion_series_artifacts`) | 시계열 파일 메타 | storage_key, format, schema_version, coordinate_system, sample_rate, frame_count, checksum | (org,session) RESTRICT | UK storage_key · CHECK rate>0 | 시스템(STEP 13+) | 객체 삭제 후 deleted_at | S2 |

### 3.6 Consultation · Transcript · TherapyNote

| 모델 | 목적 | 주요 컬럼 | FK | Unique / Index · 제약 | 생성 | 접근 | 삭제 | 민감 |
|---|---|---|---|---|---|---|---|---|
| **Consultation** (`consultations`) | 상담 세션 | status, started_at, ended_at, duration_ms, consent_type(AUDIO_RECORDING 고정) | org, (org,patient), (org,therapist), (org,media)?, **(consent,org,patient,type)?** | IX(org,patient,created_at DESC) · IX(org,therapist,status) · CHECK 녹음⇒동의 | 치료사 | 배정 치료사 | 녹음은 원문 확인 후·만료 시 삭제 | S2 |
| **Transcript** (`transcripts`) | 전사 결과(버전) | origin(STT/MANUAL_EDIT/SYNTHETIC), language, transcript_text, status, version, parent_transcript_id, processing_time_ms | (org,consultation), (org,parent)?, model_version? | UK(consultation,version) | 시스템·치료사(수정본) | 배정 치료사 | 환자 삭제 시 HD | S2(최고) |
| **TranscriptSegment** (`transcript_segments`) | 구간 전사·근거 | segment_index, start/end_offset_ms, text, speaker_label(null 허용), confidence(null 허용) | (org,transcript) CASCADE | UK(transcript,index) · CHECK offset | 시스템 | 상위 | CASCADE | S2 |
| **TherapyNote** (`therapy_notes`) | SOAP 초안·승인 기록 | subjective/objective/assessment/plan(jsonb, null=미기재), status, version, parent_note_id, evidence_references, validation_warnings, prompt_version, approved_by_user_id, approved_at | (org,consultation)?, (org,patient), (org,therapist), (org,transcript)?, (org,parent)?, model_version?, approved_by | IX(org,therapist,status) · IX(org,patient,created_at) · CHECK 승인 상태⇔승인자·시각 · **트리거 APPROVED 불변** | 시스템(DRAFT)·치료사 | 배정 치료사, 환자(승인·공유분, STEP 15) | DRAFT만 삭제 가능, APPROVED는 IMM | S2 |

### 3.7 Knowledge (RAG)

| 모델 | 목적 | 주요 컬럼 | FK | Unique / Index · 제약 | 삭제 |
|---|---|---|---|---|---|
| **KnowledgeDocument** (`knowledge_documents`) | 승인 자료 | title, source_type, source_uri, audience, document_version, checksum, status, indexed_at, approved_at | org, uploaded_by, approved_by?, (org,media)? | IX(org,status) · CHECK APPROVED⇒승인자·시각 | ARCHIVED 시 Qdrant 포인트 삭제 → SD |
| **KnowledgeChunk** (`knowledge_chunks`) | 청크 위치·벡터 연결 | chunk_index, page_number, content_hash, vector_point_id, index_status | (org,document) CASCADE, embedding_model_version | UK(document,chunk_index) · **UK vector_point_id** · IX(org,index_status) | 문서와 함께. 벡터는 Qdrant에서만 삭제 |

벡터 자체는 PostgreSQL에 저장하지 않습니다(중복 저장 방지). 검색 필터는 서버가 인증 컨텍스트로 만들며, `organizationId`는 필수 조건입니다(docs/04 §8, docs/16 §1).

### 3.8 AI Ops

| 모델 | 목적 | 주요 컬럼 | FK | Unique / Index · 제약 | 삭제 |
|---|---|---|---|---|---|
| **ModelVersion** (`model_versions`) | 모델 카탈로그(기관 공통) | model_name, model_type, version, origin, provider, artifact_key, checksum, config, status, retired_at | — | UK(model_name,version) · IX(type,status) | 삭제 없음(RETIRED, 과거 결과 재현성) |
| **ModelEvaluation** (`model_evaluations`) | 실측 평가 | dataset_version, evaluation_type, metrics, sample_count, split_strategy, evaluation_config, runtime_environment, artifact_key, evaluated_at | model_version | IX(model_version,evaluated_at DESC) · CHECK metrics object | 보존. **실험 수행 후에만 기록**(Seed 없음) |
| **AIJob** (`ai_jobs`) | 비동기 작업 상태 | job_type, status, 대상 FK 5종(정확히 1개), idempotency_key, external_job_id, attempts, progress, started/finished_at, error_code, error_message, request_id, config_version | org, requested_by, (org,patient)?, (org,각 대상)? | **UK(org,idempotency_key)** · **부분 UK(job_type,대상) WHERE QUEUED/RUNNING ×5** · IX(org,status,created_at) · CHECK progress 0~100, 단일 대상, 유형-대상 일치 · **트리거 상태 전이** | RT 90일 |
| **AIExecution** (`ai_executions`) | 시도 단위 실행 이력 | operation, attempt_number, status, latency_ms, input/output_tokens, estimated_cost(decimal 12,6), currency, trace_id, prompt_version, error_code | (org,job) CASCADE, model_version? | UK(job,operation,attempt) · CHECK 비용⇒통화, 통화 형식 | 작업과 함께 |
| **AIReport** (`ai_reports`) | 통합 리포트 | report_type, title, summary, report_data, status, prompt_version, approved_by, approved_at | (org,patient), (org,therapist)?, (org,media)?, model_version?, approved_by? | IX(org,patient,created_at DESC) · IX(org,status) · CHECK APPROVED⇒승인자 | 환자 삭제 시 HD, PDF 90일 |

### 3.9 Operations

| 모델 | 목적 | 주요 컬럼 | FK | Index · 제약 | 삭제 |
|---|---|---|---|---|---|
| **Notification** (`notifications`) | 인앱 알림 | notification_type, title, message(민감정보 금지), link_path, read_at | user CASCADE, org? | IX(user,read_at,created_at DESC) | RT 90일 |
| **AuditLog** (`audit_logs`) | 접근·변경 이력 | action, resource_type, resource_id(FK 없음), request_id, metadata | org?, actor? (RESTRICT) | IX(org,created_at DESC) · IX(actor,created_at DESC) · **트리거 append-only** | RT 1년(purge 설정 시에만 DELETE) |

---

## 4. 인덱스 요약

요구된 인덱스는 모두 구현되어 있으며, PK·UK를 포함해 인덱스는 총 86개입니다.

| 요구 | 구현 |
|---|---|
| User email | `users_email_key` (UK) |
| Membership org+user | `memberships_organization_id_user_id_key` |
| Patient org+patientCode | `patients_organization_id_patient_code_key` |
| CareAssignment org+therapist+status / org+patient+status | 두 인덱스 + 활성 쌍 부분 UK |
| Assessment org+patient+capturedAt / org+type+status | 두 인덱스(capturedAt DESC) |
| MotionSession org+patient+startedAt / org+status | 두 인덱스 + UK(org,idempotency_key) |
| RehabPlan org+patient+status | 인덱스 + ACTIVE 부분 UK |
| TherapyNote org+therapist+status | 인덱스 |
| AIJob org+status+createdAt | 인덱스 + 부분 UK 5개 |
| KnowledgeDocument org+status | 인덱스 |
| Notification user+readAt+createdAt | 인덱스(createdAt DESC) |
| AuditLog org+createdAt | 인덱스(DESC) |

부분 유니크 인덱스 8개는 Prisma 7.10의 `partialIndexes` 미리보기 기능(`@@unique(..., where: raw(...))`)으로 스키마에 정의했습니다. drift 검사에 걸리지 않도록 PostgreSQL 정규화 형식으로 작성했습니다. 예: `IN (...)` 대신 `= ANY (ARRAY[...])` (docs/13 §8).

---

## 5. 제약조건 요약 (DB 수준)

| 종류 | 개수 | 예 |
|---|---|---|
| CHECK | 83 | confidence 0~1, progress 0~100, 음수 금지, 종료≥시작, status/value 일관성, 승인⇔승인자, finite, 형식(email·slug·metric_code·currency) |
| 트리거 | 5 | `motion_sessions_transition_guard`, `ai_jobs_transition_guard`, `consents_guard`, `therapy_notes_guard`, `audit_logs_append_only` |
| 부분 UK | 8 | 활성 배정 쌍, 유형별 GRANTED 동의 1개, 환자당 ACTIVE 계획 1개, 대상별 진행 중 AI 작업 1개 ×5 |
| 복합 FK | 49 | org 포함 45 + 역할·유형 포함 4 |

CHECK와 트리거는 마이그레이션 SQL 하단에 "수동 추가 제약" 블록으로 들어 있습니다. Prisma는 이 둘을 drift로 판정하지 않으며, 이는 `prisma migrate diff`로 확인했습니다.

---

## 6. 데이터 접근 범위

### 6.1 DB가 보장하는 것 (DB 통합 테스트로 검증)

1. **교차 기관 연결 불가**: 기관 A의 환자는 기관 B의 치료사·계획·측정·상담·작업에 연결될 수 없습니다(복합 FK).
2. **역할 일치**: Patient 프로필은 같은 기관의 PATIENT Membership에만, Therapist 프로필은 THERAPIST Membership에만 연결됩니다.
3. **유형 일치**: GaitResult는 GAIT 측정에만, 상담 동의는 같은 환자의 AUDIO_RECORDING 동의에만 연결됩니다. AI 작업 대상은 작업 유형과 일치해야 합니다.
4. **불변성**: 승인된 치료 기록, 철회된 동의, 감사 로그는 일반 UPDATE로 바뀌지 않습니다.

### 6.2 서비스 계층이 반드시 검증해야 하는 것 (STEP 05~06)

DB로 표현하기 어렵거나 시점에 따라 달라지는 규칙입니다.

| 규칙 | 이유 |
|---|---|
| 요청자 인증·역할(RBAC) | DB는 "누가 요청했는지"를 모름 |
| 치료사는 **ACTIVE CareAssignment가 있는 환자만** 조회 | 배정 상태가 시간에 따라 변함 |
| 모든 조회에 `organizationId` 조건 포함 | 복합 FK는 "연결"을 막을 뿐, 잘못된 조회까지 막지는 못함 |
| 동의가 **요청 시점에 GRANTED**인지 | FK는 동의 행의 존재만 보장(철회 여부는 시점 의존) |
| Membership·User·Organization의 활성 상태 | 비활성 계정·기관 접근 차단 |
| 계획·노트 상태 전이 규칙(DRAFT→PENDING_REVIEW 등) | DB 트리거는 불변성·핵심 전이만 강제 |
| ADMIN에게 임상 데이터 미노출 | 응답 DTO 수준 규칙 |

> **Row Level Security(RLS)는 적용하지 않았습니다.** 3차 심화 단계의 검토 항목이며, 적용·검증 없이 구현했다고 표시하지 않습니다.

---

## 7. 트랜잭션 설계

| 작업 | 트랜잭션 범위 (PostgreSQL) | 외부 저장소 |
|---|---|---|
| 사용자 + Membership + 프로필 생성 | 하나의 `$transaction` (Seed에서 사용 중) | — |
| 환자 + 담당 배정 | 하나의 트랜잭션(STEP 06) | — |
| 재활 계획 + 항목 | 하나의 트랜잭션. 수정 시: 새 버전 생성 + 이전 버전 SUPERSEDED를 함께 처리 | — |
| 운동 세션 완료 + 지표·반복 | 하나의 트랜잭션(일부 실패 시 전체 롤백, 테스트로 검증) | 시계열 파일 업로드는 커밋 **이전**에 하고, 실패하면 고아 객체 정리 배치가 처리 |
| 치료 기록 승인 | 새 버전 APPROVED + 이전 버전 SUPERSEDED를 함께 처리(테스트로 검증) + 감사 로그 | — |
| AI 작업 완료 | 결과 저장 + AIJob SUCCEEDED를 함께 처리 | Qdrant 인덱싱·객체 삭제는 DB 커밋과 별도 → 재시도 + 정합성 배치(docs/16 §5) |

---

## 8. 상태 전이 (DB 트리거로 강제되는 부분)

```mermaid
stateDiagram-v2
    direction LR
    state "MotionSession" as MS {
        [*] --> CREATED
        CREATED --> IN_PROGRESS
        CREATED --> FAILED
        CREATED --> CANCELLED
        IN_PROGRESS --> COMPLETED
        IN_PROGRESS --> FAILED
        IN_PROGRESS --> CANCELLED
    }
    state "AIJob" as AJ {
        [*] --> QUEUED
        QUEUED --> RUNNING
        QUEUED --> CANCELLED
        RUNNING --> SUCCEEDED
        RUNNING --> FAILED
        FAILED --> QUEUED: retry
    }
```

- 종료 상태(COMPLETED/FAILED/CANCELLED, SUCCEEDED/CANCELLED)에서 다른 상태로 바꾸려 하면 `REMOVE_INVALID_STATE_TRANSITION` 오류가 납니다.
- TherapyNote: `DRAFT → PENDING_REVIEW → APPROVED | REJECTED`. 이 순서 자체는 서비스 계층이 강제합니다. DB는 **APPROVED 이후 불변**만 보장하며, 허용되는 변경은 `APPROVED → SUPERSEDED`뿐입니다.
- 승인된 기록을 수정하려면 `parent_note_id`로 연결된 새 DRAFT 버전을 만들고, 그 버전을 승인합니다. 이전 버전은 SUPERSEDED가 됩니다.

---

## 9. STEP 01 초안 대비 변경

| 항목 | STEP 01 (v1) | STEP 03 (구현) |
|---|---|---|
| ID | cuid2 또는 uuid v7(미정) | uuid v7 |
| 동의 유형 | VIDEO_ANALYSIS, AUDIO_RECORDING, EXTERNAL_LLM_PROCESSING, DATA_RETENTION_RAW, RESEARCH_USE | CAMERA, AUDIO_RECORDING, OPTIONAL_MEDIA_STORAGE, AI_PROCESSING, EXTERNAL_LLM_PROCESSING (RESEARCH_USE는 학습 데이터 수집 단계에서 재검토) |
| Membership | 사용자당 1기관(MVP) | 다기관 참여 허용(UK org+user) |
| 치료 기록 | aiDraft / workingContent / approvedContent 필드 분리 | **버전 행 분리**(parent_note_id): AI 초안 v1 → 수정본 새 버전 → 승인. 승인본은 트리거로 불변 |
| 계획 변경 이력 | RehabPlanRevision 보조 테이블 | 버전 행(parent_plan_id) + SUPERSEDED 상태 |
| AIJob 대상 | targetType/targetId | 명시적 FK 5종 + CHECK(정확히 1개, 유형 일치) |
| 추가 모델 | — | MediaAsset, MotionRepetition, MotionSeriesArtifact, TranscriptSegment, KnowledgeChunk, ModelEvaluation, AIExecution, RehabSchedule |
| 보조 엔티티(RefreshToken, Invitation, Feedback, DataDeletionRequest) | STEP 03 설계 예정 | **아직 생성하지 않음** — 해당 기능 단계(STEP 05·06·21)에서 후속 마이그레이션으로 추가 |
