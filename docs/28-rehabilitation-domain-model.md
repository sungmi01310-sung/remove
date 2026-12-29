# 28. 재활 도메인 데이터 모델 (STEP 06)

마이그레이션: `20261229090000_step06_rehabilitation`(추가·백필·CHECK·트리거), `20261229090100_step06_schedule_days_default`(drift 오탐 해소용 기본값 제거).
기존 STEP 03·05 제약은 유지했다. 예외 1건: `therapist_invitations_role_chk`를 같은 이름으로 재정의해 `PATIENT` 초대를 허용했다(ADMIN 초대는 계속 금지).

## 1. 기존 모델 재사용 · 확장 결정

| 요구 모델 | 결정 | 이유 |
|---|---|---|
| Patient | **확장**: `status`·`registeredAt`·`statusChangedAt`·`archivedAt` | 환자 관리 상태는 계정(Membership) 상태와 별개 |
| CareAssignment | **확장**: `assignedByMembershipId`·`endedByMembershipId`·`endReason` | 배정 책임자·종료 사유 보존 |
| Assessment(요구: 치료사 평가) | **신규 `ClinicalAssessment`** | 기존 `Assessment`는 AI 측정 세션(POSTURE/GAIT, 처리 상태)으로 책임이 다름 |
| Exercise / ExerciseVersion | **신규 헤드 `Exercise` + 기존 `ExerciseTemplate`을 버전 행으로 재사용** | STEP 03이 이미 (코드, 버전)별 행 구조 — 헤드만 추가, 기존 행은 마이그레이션에서 헤드로 백필 |
| RehabPlan | **확장**: `revision`·`activatedAt`·`pausedAt`·`completedAt`·`cancelledAt`·`sourceTemplateId`, 상태 `PAUSED` | 계획 ID를 유지하는 버전 관리(아래) |
| RehabPlanExercise | **기존 `RehabPlanItem` 확장**: `targetType`·`restDurationSeconds`·`scheduleDays`·`removedAt` | 동일 책임 |
| RehabPlanVersion | **신규** | 스냅샷(append-only) |
| ExerciseSchedule | **신규** | 기존 `RehabSchedule`은 항목·시각 단위 예약(알림용)이고 seed 행이 같은 날짜에 여러 개라 (계획, 날짜) 유니크로 전환하면 데이터 삭제가 필요 → 유지 |
| ExerciseSession / Performance | **신규** | 기존 `MotionSession`은 단일 운동 AI 분석 세션 — 수동 다항목 세션과 책임이 다름. `MotionSession.exerciseSessionId`로 연결 |
| PatientCheckIn, TherapistFeedback, RehabGoal, RehabPlanTemplate(+Item) | **신규** | 해당 책임 모델 없음 |
| Consent | **재사용**(enum 변경 없음) + `ConsentPolicy` | 기존 유형(CAMERA·AUDIO_RECORDING·AI_PROCESSING…)으로 충분 |
| AuditLog | **확장**: `actorMembershipId`, 인덱스 `(organizationId, resourceType, resourceId)`, 액션 30종 | |
| AI 모델 | `MotionSession`·`Assessment`에 `reviewStatus`·`reviewedAt`·`reviewedByTherapistId`·`sharedWithPatientAt`, `MotionSession`에 `exerciseSessionId`·`rehabPlanVersionId` | 처리 상태와 검토 상태 분리 |

## 2. ER Diagram(STEP 06 핵심)

```mermaid
erDiagram
  Exercise ||--o{ ExerciseTemplate : "versions(v1, v2…)"
  RehabPlan ||--o{ RehabPlanItem : "현재 구성(removedAt=null)"
  ExerciseTemplate ||--o{ RehabPlanItem : "배정된 운동 버전"
  RehabPlan ||--o{ RehabPlanVersion : "스냅샷(append-only)"
  RehabPlan ||--o{ ExerciseSchedule : "계획당 날짜당 1건"
  RehabPlanVersion ||--o{ ExerciseSchedule : "당시 버전"
  ExerciseSchedule ||--o{ ExerciseSession : "IN_PROGRESS ≤ 1"
  ExerciseSession ||--o{ ExercisePerformance : "(세션, 항목) 1건"
  RehabPlanItem ||--o{ ExercisePerformance : "목표 Snapshot 복사"
  ExerciseSession ||--o{ PatientCheckIn : "선택"
  ExerciseSession ||--o{ MotionSession : "향후 AI 분석"
  RehabPlanVersion ||--o{ MotionSession : "향후 AI 분석"
  RehabPlanTemplate ||--o{ RehabPlanTemplateItem : ""
  Patient ||--o{ TherapistFeedback : ""
```

## 3. 무결성 장치(스키마 · 마이그레이션 · 서비스)

| 요구 | 장치 |
|---|---|
| 기관 간 잘못된 연결 방지 | 모든 자식이 `(organizationId, parentId)` 복합 FK |
| 일정이 다른 환자 계획·다른 계획 버전을 가리키지 않음 | `exercise_schedules (organization_id, rehab_plan_id, patient_id)` → `rehab_plans_org_id_patient_key`, `(rehab_plan_version_id, rehab_plan_id)` → `rehab_plan_versions_id_plan_key` |
| 세션이 일정·버전·환자와 일치 | `(exercise_schedule_id, patient_id, rehab_plan_version_id)` 복합 FK, ON UPDATE RESTRICT |
| 수행 기록의 항목·운동 버전 일치 | `(rehab_plan_item_id, rehab_plan_id)`, `(rehab_plan_item_id, exercise_version_id)` 복합 FK — 기록이 있는 항목은 운동 버전 변경 불가 |
| 환자 코드 중복 | `patients (organization_id, patient_code)` 유니크 + 대기 중 초대 부분 유니크 |
| 프로그램·운동 버전 중복 | `rehab_plan_versions (rehab_plan_id, version)`, `exercise_templates (exercise_id, version)`, 운동당 DRAFT 1개 부분 유니크 |
| 중복 일정 | `exercise_schedules (rehab_plan_id, scheduled_date)` 유니크 + createMany skipDuplicates |
| 중복 세션·기록 | `(patient_id, client_request_id)` 유니크, 일정당 IN_PROGRESS 부분 유니크, `(exercise_session_id, rehab_plan_item_id)` 유니크 |
| 잘못된 상태 전이 | `RehabPlanStatePolicy` + 트리거 `rehab_plans_transition_guard`, `exercise_sessions_transition_guard` |
| 날짜 범위 | `rehab_plans_date_range_chk`(STEP 03), `rehab_plans_max_duration_chk`(≤366일), 상태별 필수 시각 `rehab_plans_lifecycle_chk` |
| 음수·범위 밖 값 | 계획 항목·수행 기록·템플릿 항목 CHECK(세트 1~50, 횟수 1~1000, 시간 1~7200, 휴식 0~3600, 기록 0 이상) |
| 불편감 범위 | `patient_check_ins_discomfort_chk`(0~10), 난이도 1~5, 빈 기록 금지 |
| 순서 충돌 | 제거되지 않은 항목끼리 `(rehab_plan_id, sort_order)` 부분 유니크 + 2단계 재번호 |
| 기록이 참조하는 콘텐츠 삭제 방지 | FK ON DELETE RESTRICT, 발행 버전 삭제·수정 금지 트리거, 운동 삭제 API 없음(보관만) |
| 과거 기록 변경 방지 | `exercise_performances_guard`(종료 세션 기록 수정·삭제 금지), `rehab_plan_versions_append_only` |
| 완료 평가·공개 피드백 보호 | `clinical_assessments_guard`, `therapist_feedback_guard`, 내부 기록 공개 금지 CHECK |
| 외부 URL 저장 금지 | `exercise_templates_media_reference_chk` |

> 새 enum 값(`PAUSED` 등)은 같은 마이그레이션 트랜잭션에서 enum으로 캐스팅할 수 없어 CHECK는 `status::text`로 비교했다.

## 4. 인덱스(쿼리 패턴 기준)

| 인덱스 | 사용 쿼리 |
|---|---|
| `patients (organization_id, status, registered_at desc)` | 환자 목록(상태 필터·등록일 정렬) |
| `care_assignments (patient_id, assigned_at desc)` | 담당 이력 |
| `exercise_schedules (organization_id, patient_id, scheduled_date)` | 오늘·기간 일정, 이행률 groupBy |
| `exercise_sessions (organization_id, patient_id, started_at desc)` | 최근 활동·수행 기록 |
| `patient_check_ins (organization_id, patient_id, recorded_at desc)` | 자기보고·최근 활동 |
| `therapist_feedback (organization_id, patient_id/therapist_id, created_at desc)` | 피드백 목록·대시보드 |
| `exercises (organization_id, status, category)`, `(organization_id, body_region)` | 라이브러리 필터 |
| `audit_logs (organization_id, resource_type, resource_id)` | 환자 상태 변경 타임라인 |

인덱스 수 자체로 성능 개선을 주장하지 않는다. 측정 결과는 [34](34-rehabilitation-integration-test.md) §성능.

## 5. 마이그레이션 영향 검토(실제 적용 결과)

- 적용 대상: 개발 DB `remove_db`, 테스트 DB `remove_test`(각각 `migrate deploy`). Reset·데이터 삭제 없음.
- 백필(개발 DB 기준): 기존 `exercise_templates` 4행 → 헤드 `exercises` 4건(기관 A 3·기관 B 1, 기관·코드별), `version_status=PUBLISHED`; 환자 `registered_at=created_at`; ACTIVE 계획 `activated_at`; 시간만 있는 항목 `target_type=DURATION`.
- `SMALLINT[]` 기본값은 Prisma가 다른 표현으로 비교해 drift를 보고(오탐) → 적용된 파일을 수정하지 않고 후속 마이그레이션에서 DB 기본값을 제거, 서비스가 항상 값을 저장.
- 적용 후: `migrate status` 최신, `migrate diff`(DB↔schema, migrations↔schema) 모두 차이 없음.
