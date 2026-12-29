# 32. 환자 데이터 접근 정책 (STEP 06)

STEP 05의 인증·권한 구조(JwtAuthGuard → CsrfGuard → RolesGuard, OrganizationGuard, PatientAccessPolicy)를 그대로 사용하고 STEP 06 행위를 추가했다.
클라이언트가 보낸 `organizationId`·`therapistId`·`patientId`만으로 권한을 판단하지 않는다. 판단 근거는 서버가 DB로 검증한 `AuthContext`다.

## 1. 행위(PatientAction)와 역할

| 행위 | PATIENT | THERAPIST | ADMIN |
|---|---|---|---|
| `VIEW`·`VIEW_ANALYSIS`(STEP 05) | 본인 | 활성 담당 | ✗ |
| `VIEW_OWN_RECORDS`·`WRITE_OWN_RECORDS` | 본인 | ✗ | ✗ |
| `VIEW_CLINICAL`·`WRITE_CLINICAL`(=MANAGE·MANAGE_REHAB_PLAN·MANAGE_TREATMENT_NOTE) | ✗ | 같은 기관 + 활성 CareAssignment | ✗ |
| `VIEW_OPERATIONAL`·`MANAGE_OPERATIONAL` | ✗ | ✗ | 같은 기관 |

- 공통 전제: 환자가 현재 Membership의 기관에 속함(다른 기관 ID는 없는 것으로 처리).
- 거부는 404 + `ACCESS_DENIED` 감사 로그(`metadata.action`, `role`) — 존재 여부를 노출하지 않는다.

## 2. 역할별 데이터 범위

| 데이터 | PATIENT(본인) | THERAPIST(담당) | ADMIN(같은 기관) |
|---|---|---|---|
| 환자 기본 정보 | 공개 가능한 항목 | ✓ | 운영 최소 정보(`/operational`) |
| 담당 치료사 | 이름 | ✓ | ✓(배정·변경·종료) |
| 평가 기록 | 완료·공개된 것만, 내부 메모 필드 없음 | ✓(내부 메모 포함) | ✗ |
| 재활 목표 | 공개된 것만(조회) | ✓(작성·상태) | ✗ |
| 재활 프로그램 | DRAFT 제외 조회 | ✓(작성·전환·버전) | ✗(작성·승인 역할 아님) |
| 일정·수행 기록 | ✓(본인 작성) | ✓(조회) | ✗ |
| 자기보고 | ✓(본인 작성·조회) | ✓(조회·확인 처리) | ✗ |
| 피드백 | 공개된 것만 | ✓(초안·내부 기록 포함) | ✗ |
| 타임라인 | 공개 기록 + 본인 활동 | 전체(요약, 원문 없음) | 등록·배정·상태 변경만 |
| 운영 통계 | ✗ | 담당 범위 대시보드 | 인원·배정 현황(임상 없음) |
| AI 분석 | (향후) 검토·공개된 결과만 | (향후) 검토 | ✗ |
| 운동 라이브러리 | 배정된 계획을 통해서만 | ✓ | ✗ |

## 3. 데이터 소유권 · ID 변조 방어

1. **환자 API의 본인 경로**(`/patients/me/...`)는 `ctx.patientId`만 사용하고 요청의 다른 환자 ID를 받지 않는다.
2. **리소스 ID 경로**(`/rehab-plans/:id`, `/exercise-sessions/:id`, `/clinical-assessments/:id` …)는 리소스를 `organizationId = ctx.organizationId` 조건으로 찾은 뒤, 그 리소스의 `patientId`로 정책을 다시 적용한다.
3. **DTO 화이트리스트**(`forbidNonWhitelisted`) — `source`, `patientId`, `organizationId`, 분석 점수, `status` 같은 필드를 보내면 400. Prisma update에는 허용 필드만 골라 전달한다.
4. **복합 FK** — 서비스 검증을 우회해도 DB가 다른 기관·다른 환자·다른 계획 버전 연결을 거부한다.

## 4. 경쟁 조건 · 즉시 차단

- 쓰기 트랜잭션은 `lockForWrite()`로 환자 행·활성 담당 행을 `FOR SHARE`로 잠그고 재검증한다.
- 담당 종료·환자 보관 커밋 직후의 요청부터 이전 치료사는 404(테스트: 담당자 변경 직후 조회·쓰기 모두 404).
- 사용자 비활성화·Membership 비활성화는 STEP 05 정책대로 세션 폐기 + 매 요청 재검증으로 차단된다.

## 5. 동의(Consent)와 개인정보

- `ConsentPolicy.assertActive(org, patient, types)` — 기능별 동의 확인 단일 출처. AI 분석 컨텍스트는 `CAMERA` + `AI_PROCESSING`이 모두 GRANTED여야 생성된다.
- 철회: 같은 행 `REVOKED` + `revokedAt`(STEP 03 트리거로 되돌릴 수 없음), 재동의는 새 행. 철회 이후 해당 목적의 신규 수집·처리는 차단된다(테스트로 확인).
- 기존 데이터의 보존·삭제는 자동으로 하지 않는다. 처리 원칙은 [16-data-governance](16-data-governance.md)를 따르며, 철회 후 삭제 요청 처리 절차는 STEP 13 이후 범위다.
- 이번 단계는 실제 카메라 영상·상담 음성을 수집하지 않는다. 동의 문구는 프로토타입용이며 실제 의료기관의 법적 개인정보 처리 요건 충족을 주장하지 않는다.

## 6. 감사 로그(STEP 06)

- 기록: `actorUserId`, `actorMembershipId`, `organizationId`, `action`, `resourceType`, `resourceId`, `result`, `requestId`, `createdAt`, 민감 값 없는 `metadata`(상태·개수·사유 코드).
- 상태 변경과 같은 트랜잭션에서 기록(`AuditService.write(tx)`) → 실패한 변경에는 성공 로그가 없다(테스트).
- 평가 내용·불편감 점수·자기보고 메모·피드백 원문은 metadata에 넣지 않는다(테스트에서 원문 검색으로 확인).
- 추가 액션: PATIENT_REGISTERED/UPDATED/STATUS_CHANGED, CARE_ASSIGNMENT_CREATED/ENDED, ASSESSMENT_CREATED/UPDATED/FINALIZED, REHAB_GOAL_CREATED/UPDATED, REHAB_PLAN_CREATED/UPDATED/ACTIVATED/PAUSED/RESUMED/COMPLETED/CANCELLED, REHAB_TEMPLATE_CHANGED, EXERCISE_CREATED/UPDATED/PUBLISHED/ARCHIVED, EXERCISE_SESSION_STARTED/COMPLETED/ABORTED, EXERCISE_SCHEDULE_SKIPPED, CHECK_IN_RECORDED, FEEDBACK_CREATED/PUBLISHED, CONSENT_CHANGED.
