# 91. 보행 분석 API·DB·Worker·권한

## 기록 세션(보행 프로토콜) — `POST /api/v1/pose-sessions`

STEP 08 요청에 다음을 추가했다.
- `walkingDirection`, `walkingMode`: 둘 다 주거나 둘 다 생략
- `captureView: BACK`: 보행 기록에서만 허용
- 응답(`PoseSessionView`): `walkingDirection`·`walkingMode`

검증(400): 한쪽만 지정, 운동 지정과 동시 사용, 보행이 아닌 기록의 BACK, 알 수 없는 값.

## 분석 요청 — `POST /api/v1/analysis/jobs`(기존 경로)

```json
{ "analysisType": "GAIT_ANALYSIS", "patientId": "…", "motionSessionId": "…", "reanalyze": false }
```

- **권한:** 담당 치료사만 요청할 수 있다. 비담당 404, 환자·ADMIN 403.
- **동의:** 카메라·AI 처리·좌표 저장(없으면 403 `CONSENT_REQUIRED`).
- **세션 조건:** 완료된 POSE_CAPTURE 세션 + 저장된 chunk + 보행 프로토콜.
  - 미완료·좌표 없음 → 422 `GAIT_SESSION_NOT_ANALYZABLE`
  - 프로토콜 없음 → 422 `GAIT_PROTOCOL_NOT_SET`
- **중복 방지:** 같은 세션·같은 알고리즘 버전의 진행 중/성공 작업은 같은 작업을 돌려준다(`replayed`). 진행 중 재분석은 409. 세션당 진행 중 작업 1개는 DB 부분 유니크 인덱스가 보장한다.
- **입력 제한:** 클라이언트는 기준 동작·분류 확인 ID 등을 지정할 수 없다(400).
- 프로토콜이 지원 범위 밖이어도 작업은 만든다. 엔진이 `UNSUPPORTED_PROTOCOL` 결과를 기록한다.

## 결과 API(`apps/backend/src/gait-analysis`)

| 메서드 | 경로 | 역할 | 비고 |
|---|---|---|---|
| GET | `/patients/me/gait-results?page&limit` | 환자 | 공개된 본인 결과만(동의 철회 시 빈 목록) |
| GET | `/patients/:patientId/gait-results?page&limit` | 치료사 | 담당 환자. limit ≤ 50 |
| GET | `/gait-results/compare?currentId&previousId` | 환자·치료사 | 이전 결과 비교 |
| GET | `/gait-results/:id` | 환자·치료사 | 상세(시계열 제외) |
| GET | `/gait-results/:id/events` | 환자·치료사 | 확정·거부 이벤트 |
| GET | `/gait-results/:id/cycles` | 환자·치료사 | 주기 |
| GET | `/gait-results/:id/waveforms` | 환자·치료사 | 101점 Waveform |
| GET | `/gait-results/:id/time-series` | 환자·치료사 | RustFS에서 읽어 SHA-256·크기·작업 ID 확인(불일치 503) |
| POST | `/gait-results/:id/reviews` | 치료사 | 검토 이력 추가(CSRF) |
| POST | `/gait-results/:id/publications` | 치료사 | 최근 검토가 REVIEWED일 때만(409 `GAIT_REVIEW_REQUIRED`), 공개 시점 동의 재확인 |

- **동의 철회 뒤의 치료사 목록:** 기록과 `total`은 남고 걸음 수·분당 걸음 수·시간·유효 주기 수는 null이다(`valuesHidden: true`).
- **접근 거부:** 없음·비담당·미공개·동의 철회를 구분하지 않고 404로 응답한다(존재를 숨김). ADMIN은 역할 가드에서 403이다(임상 결과·좌표 접근 불가).
- **감사 로그:** `GAIT_ANALYSIS_VIEWED`·`GAIT_ANALYSIS_REVIEWED`·`GAIT_ANALYSIS_PUBLISHED`. 검토 메모 원문·좌표는 남기지 않는다.
- **비교:**
  - `NOT_COMPARABLE`: 촬영 방향·보행 모드 다름, 알고리즘 주 버전 다름
  - `COMPARISON_LIMITED`: 진행 방향·설정 해시·Pose 모델·품질·검토 제외 차이, 기록 시간 차이(걸음 수)
  - 차이는 delta = 현재 − 이전 수치다. 회복·악화·치료 효과로 해석하지 않는다.
- Swagger 태그는 `Gait Analysis`다.

## Worker(BullMQ — `analysis.processor.ts`)

1. **사전 확인:** 요청자 멤버십·담당 관계·동의, 세션 완료·chunk·프로토콜(`GAIT_INPUT_UNAVAILABLE`)을 확인한다.
2. **입력 구성:** `gaitInput`을 만든다. 세션 행의 프로토콜·좌표 출처·Pose 모델과, chunk 키·크기·SHA-256만 담는다.
3. **응답 검증(`validateGait`):**
   - 계약 키 일치, 세션·좌표 출처·프로토콜 일치
   - 점수·진단 금지 키 없음
   - 확정 IC 수 = 걸음 수(품질 부족이면 null)
   - Stance/Swing은 0~100이고 COMPLETE에서만
   - cm·m/s Metric 없음
   - 시계열 열 길이 일치
4. **시계열 업로드:** Signal·Waveform 시계열을 트랜잭션 밖에서 RustFS에 먼저 올린다. 저장소 장애는 재시도 대상 오류(`GAIT_STORAGE_UNAVAILABLE`)로 처리하고 결과를 저장하지 않는다.
5. **저장 직전 재검증(같은 트랜잭션):** 동의 행을 FOR SHARE로 다시 읽고, 세션 완료 여부와 좌표 출처·프로토콜 일치를 확인한다. 실패하면 결과를 저장하지 않고 업로드한 시계열도 지운다.
6. **저장:** `analysis_results`에 GAIT 행을 만든다. 불변이며 작업·시도당 1행(유니크)이다.

STEP 07의 Idempotency·Retry·Timeout·Cancellation·Lease·Fencing Token·중복 결과 방지를 그대로 쓴다. 프레임마다 작업을 만들지 않는다.

## DB(Migration 3개, 새 테이블 없음)

| Migration | 내용 |
|---|---|
| `20270103010000_step12_enum_values` | `audit_action` 3개(새 enum 값은 같은 트랜잭션에서 쓸 수 없어 분리). `GAIT_ANALYSIS` 작업 유형은 STEP 03부터 존재 |
| `20270103010100_step12_gait_analysis` | `motion_sessions`·`analysis_results`에 `walking_direction`·`walking_mode` 추가. CHECK: 촬영 방향 BACK 추가, 값 목록, 둘 다/둘 다 없음, GAIT 작업 대상(Assessment 또는 기록 세션), GAIT 결과 필수 필드(프로토콜·품질·입력/설정 해시·시계열은 모두 있음/모두 없음), 보행 컬럼은 GAIT 결과에서만 |
| `20270103010200_step12_time_series_fields` | STEP 10 제약이 시계열 컬럼을 MOTION_ANALYSIS 전용으로 묶어 GAIT 저장을 막던 문제 해결(새 Migration으로 재정의 — 적용된 Migration은 수정하지 않음) |

- 개발·테스트 DB에 적용했고 Schema Drift는 없다(`prisma migrate diff` 빈 결과).
- 기존 데이터는 삭제하지 않았다.
