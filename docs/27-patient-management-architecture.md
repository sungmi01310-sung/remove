# 27. 환자 관리 시스템 아키텍처 (STEP 06)

> 범위: 환자 CRM · 담당 관계 · 재활 프로그램 · 운동 라이브러리 · 일정 · 수동 운동 기록 · 자기보고 · 피드백 · 진행률 · AI 연동 기반.
> 모든 데이터는 합성 데이터이며, 이 구현은 실제 의료기관 운영이나 의료기기 인증 요건을 충족한다고 주장하지 않는다.

## 1. 구성 요소

```mermaid
flowchart LR
  subgraph Browser[Next.js 16 · 실제 인증 모드]
    UI[역할별 화면\n치료사·환자·관리자] --> RQ[TanStack Query\nKey = 도메인·기관 ID·…]
    RQ --> AC[api-client\nCookie · CSRF · Refresh single-flight]
  end
  AC -- HttpOnly Cookie + x-csrf-token --> G
  subgraph Nest[NestJS 12 /api/v1]
    G[JwtAuthGuard → CsrfGuard → RolesGuard\n세션·사용자·Membership 재검증] --> C[Controller\nDTO 화이트리스트]
    C --> S[Service\n트랜잭션·상태 정책]
    S --> P[PatientAccessPolicy\nresolve / lockForWrite]
    S --> AU[AuditService.write(tx)]
    S --> SP[RehabPlanStatePolicy\nScheduleSync · VersionService]
  end
  S --> DB[(PostgreSQL 18\n복합 FK · CHECK · 부분 유니크 · 트리거)]
  P --> DB
```

| 계층 | 책임 | 위치 |
|---|---|---|
| Controller | 라우팅, 역할(@Roles), DTO 검증, Swagger 문서 | `apps/backend/src/*/*.controller.ts` |
| Service | 트랜잭션 경계, 동시성 제어, 감사 로그, 응답 DTO 변환 | `*.service.ts` |
| Policy | 환자 데이터 접근(역할·기관·담당 관계), 상태 전이, 동의 | `authorization/patient-access.policy.ts`, `rehab-plans/domain/*`, `consents/consent.policy.ts` |
| Domain(순수 함수) | 일정 날짜 계산, 이행률, 세션 결과, 항목 정규화 | `rehab-plans/domain/*.ts` (단위 테스트 26개) |
| DB 제약 | 기관 간 연결 차단, 중복 방지, 값 범위, 불변성 | `prisma/migrations/20261229090000_step06_rehabilitation` |

## 2. 모듈

| 모듈 | 주요 API | 비고 |
|---|---|---|
| `patients` | 목록·상세·등록(초대)·수정·상태·타임라인 | STEP 05 경로 호환 유지 |
| `care-assignments` | 배정·변경·종료·이력·치료사 목록 | ADMIN 전용 |
| `assessments` | 치료사 평가(초기·경과·최종) | `/clinical-assessments` (STEP 05 `/assessments`는 AI 측정 기록) |
| `rehab-goals` | 목표 CRUD·상태 | 치료사 검토로만 달성 처리 |
| `exercises` | 라이브러리·버전·발행·보관 | THERAPIST 전용 |
| `rehab-plans` | 프로그램·항목·상태 전환·버전 | 상태 정책·일정 동기화·버전 서비스 포함 |
| `rehab-plan-templates` | 템플릿 CRUD·복제·보관 | 적용은 복사 |
| `exercise-schedules` | 오늘·기간 일정, 건너뛰기 | 기관 시간대 기준 |
| `exercise-sessions` | 시작·기록·완료·중단 | 멱등성 |
| `patient-check-ins` | 자기보고·확인 처리 | 진단 지표 아님 |
| `feedback` | 피드백 초안·공개 | 공개 전 환자 비노출 |
| `progress` | 이행률·치료사 대시보드·기관 운영 요약 | 서버 집계 |
| `consents` | 기능별 동의·철회, `ConsentPolicy` | 프로토타입 문구 |
| `analysis` | `AnalysisContextFactory`, 분석 조회 경계 | 실제 분석 없음 |
| `common/time` | `ClockService`, 날짜 유틸 | 테스트 고정 시각 |

## 3. 환자·치료사 관계 ERD

```mermaid
erDiagram
  Organization ||--o{ Membership : has
  Membership ||--o| Patient : "PATIENT 역할"
  Membership ||--o| Therapist : "THERAPIST 역할"
  Patient ||--o{ CareAssignment : ""
  Therapist ||--o{ CareAssignment : ""
  Membership ||--o{ CareAssignment : "assignedBy / endedBy"
  Patient ||--o{ ClinicalAssessment : ""
  Patient ||--o{ RehabGoal : ""
  Patient ||--o{ RehabPlan : ""
  Organization ||--o{ TherapistInvitation : "THERAPIST·PATIENT 초대"
  CareAssignment {
    uuid organizationId
    uuid patientId
    uuid therapistId
    enum status "ACTIVE|ENDED"
    timestamptz assignedAt
    timestamptz endedAt
    varchar endReason
  }
```

- `CareAssignment(organizationId, patientId)`·`(organizationId, therapistId)` 복합 FK → 다른 기관 환자·치료사 연결 불가(DB).
- `care_assignments_active_pair_key`(부분 유니크, `status='ACTIVE'`) → 동시 배정 요청도 하나만 성공.
- 복수 치료사 공동 담당은 STEP 03 설계대로 허용한다(주 담당 개념은 이번 범위에 추가하지 않음).

## 4. 요청 처리 흐름(쓰기)

```mermaid
sequenceDiagram
  participant FE as Frontend
  participant G as Guards
  participant S as Service
  participant DB as PostgreSQL
  FE->>G: PATCH /rehab-plans/:id (Cookie, x-csrf-token, revision)
  G->>DB: 세션·사용자·Membership·기관 재검증
  G->>S: AuthContext (서버 결정 role·organizationId·therapistId)
  S->>DB: BEGIN
  S->>DB: SELECT patients … FOR SHARE
  S->>DB: SELECT care_assignments … ACTIVE FOR SHARE
  S->>DB: SELECT rehab_plans … FOR UPDATE
  S->>DB: UPDATE … WHERE revision = :revision (불일치 → 409)
  S->>DB: INSERT rehab_plan_versions / 일정 동기화
  S->>DB: INSERT audit_logs
  S->>DB: COMMIT
  S-->>FE: RehabPlanDetailView
```

## 5. 프론트엔드 구조

- 화면별 `ModeSwitch(demo, auth)`: 시연 모드는 STEP 04 화면 그대로, 실제 인증 모드는 `features/rehab/**` 실제 API 화면.
- API 실패 시 Mock으로 대체하지 않고 `QueryState`가 로딩·접근 불가(404)·권한 없음(403)·네트워크 오류·빈 상태를 구분한다.
- 실제 모드 동적 경로는 `useParams`로 ID를 읽는다(시연용 정적 파라미터와 분리).
- Query Key는 항상 `[도메인, organizationId, …]`. 기관 전환·로그아웃·비밀번호 변경 시 `queryClient.clear()`(STEP 05).
- 의료 정보 성격의 변경(활성화·담당 변경·종료·운동 완료·상태 변경)은 낙관적 업데이트 없이 서버 응답 후 반영한다.
- 작성 중 데이터는 메모리에만 두고 localStorage에 저장하지 않는다(프로그램 작성 화면은 이탈 시 확인).
