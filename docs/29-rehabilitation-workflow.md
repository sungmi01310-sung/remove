# 29. 재활 업무 흐름 · 상태 전이 · 동시성 (STEP 06)

## 1. 전체 업무 흐름

```mermaid
flowchart TD
  A[관리자: 환자 등록 초대] --> B[환자: 초대 수락\n신규 계정 또는 본인 로그인 후 기존 계정 연결]
  B --> C[관리자: 담당 치료사 배정]
  C --> D[치료사: 초기 평가 DRAFT → 완료]
  D --> E[치료사: 재활 목표]
  E --> F[치료사: 프로그램 작성 DRAFT\n운동 버전·목표·요일]
  F --> G[활성화: v1 스냅샷 + 오늘 이후 일정 생성]
  G --> H[환자: 오늘의 운동 → 세션 시작]
  H --> I[항목별 수동 기록]
  I --> J{완료/중단}
  J -->|완료| K[일정 COMPLETED/PARTIALLY_COMPLETED]
  J -->|중단| L[일정 SCHEDULED 복귀\n선택: 불편감·확인 요청]
  K --> M[환자: 자기보고]
  M --> N[치료사: 기록 확인 → 피드백 초안 → 공개]
  N --> O[치료사: 활성 중 변경 → v+1, 미래 미수행 일정만 갱신]
```

## 2. 재활 프로그램 상태 전이

```mermaid
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> ACTIVE: activate (조건 검증 + v1 + 일정)
  DRAFT --> CANCELLED: cancel
  ACTIVE --> PAUSED: pause (미래 미수행 일정 취소)
  ACTIVE --> COMPLETED: complete
  ACTIVE --> CANCELLED: cancel
  PAUSED --> ACTIVE: resume (최신 버전으로 일정 재생성)
  PAUSED --> COMPLETED: complete
  PAUSED --> CANCELLED: cancel
  COMPLETED --> [*]
  CANCELLED --> [*]
```

- 규칙의 단일 출처: `RehabPlanStatePolicy`(`rehab-plans/domain/rehab-plan-state.policy.ts`). DB 트리거가 같은 규칙을 다시 강제한다.
- 종료 상태(COMPLETED·CANCELLED, STEP 03의 SUPERSEDED)는 다시 활성화하지 않는다. 필요하면 새 계획(`parentPlanId` 연결 가능).
- 활성화 검증: 환자 관리 상태 ACTIVE(트랜잭션 내 잠금), 활성 담당 관계, 시작·종료일, 종료일 ≥ 오늘, 운동 항목 ≥ 1, 각 항목의 운동 버전 PUBLISHED이며 운동이 ARCHIVED 아님, 기간 안에 요일 규칙상 일정이 1건 이상. 실패 시 `422 REHAB_PLAN_NOT_READY` + 항목별 사유.
- 환자당 진행 중(ACTIVE) 계획 1개: STEP 03 부분 유니크 `rehab_plans_one_active_per_patient_key` → `409`.
- 화면은 서버가 준 `allowedTransitions`만 버튼으로 표시하되, 서버가 모든 요청을 다시 검증한다.

## 3. 프로그램 버전 관리

- 계획 ID는 수정해도 바뀌지 않는다. `version` = 마지막 `RehabPlanVersion` 번호, `revision` = 낙관적 잠금 카운터.
- 활성화: `version`(=1) 스냅샷 생성. DRAFT 편집은 버전을 만들지 않는다(`revision`만 증가).
- ACTIVE/PAUSED 편집: `changeReason` 필수 → `version+1` 스냅샷. ACTIVE면 같은 트랜잭션에서 일정 동기화(PAUSED는 재개 시).
- 항목 유지: 같은 운동 버전의 기존 항목은 ID를 유지(수행 기록 연결 유지). 운동 버전을 바꾸면 기존 항목은 `removedAt`, 새 항목 생성.
- 제거: 한 번도 활성화되지 않았고 기록이 없으면 물리 삭제, 아니면 `removedAt`(과거 버전·기록 보존).
- 스냅샷에는 운동 구성·목표값만 넣고 평가·메모 같은 임상 원문은 넣지 않는다.

## 4. 운동 수행 세션 상태 전이

```mermaid
stateDiagram-v2
  [*] --> IN_PROGRESS: POST /exercise-sessions/start\n(오늘 · 본인 · 활성 계획 일정)
  IN_PROGRESS --> IN_PROGRESS: POST …/performances (항목별 기록·갱신)
  IN_PROGRESS --> COMPLETED: POST …/complete\n(전 항목 완료 → 일정 COMPLETED, 일부 → PARTIALLY_COMPLETED)
  IN_PROGRESS --> ABORTED: POST …/abort\n(일정 SCHEDULED 복귀)
  COMPLETED --> [*]
  ABORTED --> [*]
```

- 기록이 하나도 없거나 모두 건너뜀이면 완료 거부(`EXERCISE_SESSION_INVALID / NO_PERFORMANCE`) — 중단·건너뛰기를 사용한다.
- 종료 세션의 기록 추가·수정 거부(`409 EXERCISE_SESSION_ALREADY_COMPLETED`) + DB 트리거.
- 세션 종료는 재활 목표 달성을 의미하지 않는다. 건너뛰기·중단을 실패·악화로 표시하지 않는다.

## 5. Idempotency(멱등성)

| 요청 | 키 | 재전송·동시 요청 결과 |
|---|---|---|
| 세션 시작 | `(patientId, clientRequestId)` 유니크 | 같은 세션 반환. 같은 키·다른 일정이면 409 `EXERCISE_DUPLICATE_REQUEST` |
| 세션 시작(다른 키) | 일정당 IN_PROGRESS 부분 유니크 | 진행 중 세션을 이어서 반환 |
| 수행 기록 | `(sessionId, itemId)` 유니크 + 마지막 `clientRequestId` | 같은 키 재전송은 무시, 다른 키는 진행 중 세션에서 값 갱신(행 1개) |
| 완료·중단 | 상태 | 이미 같은 종료 상태면 현재 상태 반환 |
| 자기보고 | `(patientId, clientRequestId)` 유니크 | 같은 기록 반환 |
| 일정 생성 | `(rehabPlanId, scheduledDate)` 유니크 | 중복 생성 없음 |

프론트엔드는 카드·요청 단위로 Web Crypto UUID를 만들고, 버튼은 요청 중 비활성화한다.

## 6. Optimistic Concurrency Control

1. 화면은 마지막으로 받은 `revision`을 함께 보낸다.
2. 서버는 트랜잭션 안에서 계획 행을 `FOR UPDATE`로 잠그고 `revision`을 비교한다.
3. 갱신은 `updateMany({ where: { id, revision } })` — 영향 행이 1이 아니면 `409 REHAB_PLAN_VERSION_CONFLICT`.
4. 화면은 409에서 "다른 사용자가 먼저 변경했습니다 → 최신 내용 불러오기"를 안내한다(`MutationError`).

평가·목표·피드백·템플릿도 같은 방식(`revision`)이며 충돌 코드는 `RESOURCE_CONFLICT`.
검증: 같은 revision의 동시 요청 2개 → 정확히 200 1개·409 1개(`04-rehab-plans` 통합 테스트).

## 7. 트랜잭션 경계

| 작업 | 한 트랜잭션에 포함 |
|---|---|
| 프로그램 활성화 | 권한 잠금, 상태 갱신, v1 스냅샷, 일정 생성, 감사 로그 (하나라도 실패 시 전부 롤백 — 테스트로 확인) |
| 활성 중 변경 | 헤더·항목 갱신, v+1 스냅샷, 미래 미수행 일정 동기화, 감사 로그 |
| 담당자 변경 | 기존 배정 종료 + 신규 배정 + 감사 로그 2건 |
| 환자 보관 | 상태 변경 + 활성 담당 종료 + 감사 로그 |
| 환자 초대 수락 | 사용자(신규) + Membership + Patient + 초대 사용 처리 + 감사 로그 |
| 세션 완료 | 세션 종료 + 일정 결과 + 감사 로그 |
| 세션 중단 | 세션 중단 + 일정 복귀 + (선택) 자기보고 + 감사 로그 |

## 8. 담당 관계 경쟁 조건

`PatientAccessPolicy.lockForWrite()`가 쓰기 트랜잭션 안에서 환자 행과 활성 담당 행을 `FOR SHARE`로 잠근 뒤 다시 검증한다.
담당 종료(`UPDATE care_assignments`)는 진행 중인 쓰기의 잠금이 풀릴 때까지 기다리고, 종료가 커밋된 뒤의 요청은 404로 거부된다.
환자 상태 변경(`FOR UPDATE`)도 같은 방식으로 진행 중인 치료사 쓰기와 직렬화된다.
