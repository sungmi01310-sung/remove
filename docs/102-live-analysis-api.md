# 102. 실시간 분석 API·DB·화면·테스트

## REST API

| 메서드·경로 | 역할 | 설명 |
|---|---|---|
| POST `/live-analysis/socket-ticket` | PATIENT·THERAPIST | 일회용 Ticket(Rate Limit) |
| POST `/live-analysis/sessions` | PATIENT·THERAPIST | 생성(기록당 1개, 멱등) |
| GET `/live-analysis/sessions/:id` | WRITER·MONITOR | 조회 |
| GET `/live-analysis/sessions/:id/summary` | WRITER·MONITOR | 잠정·확정 분리 요약 |
| POST `/live-analysis/sessions/:id/stop` | WRITER·MONITOR | 종료(멱등). `requestFinalAnalysis`는 담당 치료사일 때만 작업 생성 |
| POST `/live-analysis/sessions/:id/final-analysis` | 담당 THERAPIST(WRITE_CLINICAL — 실시간 확인 동의 F와 무관) | STEP 10 확정 분석(멱등). 실시간 세션 종료 후(진행 중이면 409), 기록 COMPLETED 필요(아니면 기존 422) |
| GET `/live-analysis/patients/:patientId/active-session` | THERAPIST | 진행 중 세션(동의 F 있을 때만) |
| GET `/live-analysis/ops/metrics` | ADMIN | 인스턴스 운영 지표(임상 데이터 없음) |

## 데이터베이스(마이그레이션 `20270104010000_step13_enum_values`, `20270104010100_step13_live_analysis`)

| 변경 | 내용 |
|---|---|
| `consent_type` | `LIVE_REMOTE_ANALYSIS`, `LIVE_THERAPIST_MONITORING` 추가 |
| `audit_action` | `LIVE_SESSION_STARTED`, `LIVE_SESSION_STOPPED`, `LIVE_MONITORING_JOINED`, `LIVE_ACCESS_REVOKED`, `LIVE_FINAL_ANALYSIS_REQUESTED` |
| `live_analysis_sessions` | 기록(motion_sessions)당 최대 1개(기관·기록 유니크), 상태 enum, 운동·측면·촬영 방향, 정의 ID·버전·해시, 엔진 버전, 마지막 세대, 모니터링 동의 여부(생성 시점), 잠정 요약 JSON, 확정 작업 ID, 시작·종료·만료 시각. CHECK: 측면 LEFT/RIGHT, 세대 ≥ 1 |
| `live_session_events` | 중요 이벤트만(세대·행위자·집계 metadata). CHECK: 세대 ≥ 1 |

- enum 값 추가는 같은 트랜잭션에서 쓸 수 없어 테이블 생성과 마이그레이션을 분리했다.
- 적용 마이그레이션은 수정하지 않았다. 개발·테스트 DB에 적용했고 Drift 검사 결과는 빈 마이그레이션이다.
- DB 기본 테스트: 애플리케이션 테이블 57개, 최신 마이그레이션 `step13_*`.

## 기존 STEP 08·10 연동

- 실시간 세션은 기존 `POSE_CAPTURE` MotionSession(운동·측면·촬영 방향 지정)에 붙는다.
- 좌표 저장은 기존 HTTP 배치 경로가 그대로 맡는다. WebSocket으로 대체하지 않았다.
- 요약은 볼 때마다 동의를 다시 확인한다. 확정 값은 AI 처리·좌표 저장 동의가 모두 있어야 하고(없으면 null과 `FINAL_CONSENT_REQUIRED`), 잠정 값은 AI 처리 동의가 없으면 null이다.
- 확정 분석은 기존 `AiJobsService.createPatientJob(MOTION_ANALYSIS)`를 호출한다. 기존 검사(완료된 기록·저장 chunk·정의·동의·세션당 진행 중 1개)를 모두 그대로 거친다.

## 화면

### 화면

| 화면 | 경로 | 내용 |
|---|---|---|
| 환자(또는 기록 중 치료사) | `/patient/analysis/exercise`, `/therapist/patients/{id}/analysis/exercise` | 동의 E·F 추가, 기록 패널 아래 "실시간 분석(잠정)" 패널(켜기/끄기·일시정지·상태 요약·피드백·그래프 6종·종료 후 잠정/확정 요약) |
| 담당 치료사 실시간 확인 | `/therapist/patients/{id}/live`(운동 동작 분석 화면에서 링크) | 진행 중 세션 자동 탐지(5초), 상태·그래프, 종료 후 확정 분석 요청·요약 |
| ADMIN 시스템 상태 | `/admin/system`(실제 로그인 모드) | 운영 지표(연결·Writer 세션·모니터 구독·드롭 발생 세션·저장소) — 임상 값 없음 |

기존 디자인 컴포넌트(Panel·Alert·Badge·Button·차트 팔레트)를 그대로 썼다. 전체 디자인은 바꾸지 않았다.

### 상태 흐름

- 동의 E가 없으면 안내만 보여 준다: "브라우저 미리보기만 동작합니다. 좌표는 서버로 전송되지 않습니다". 켜기 버튼은 표시하지 않는다(E2E 13a).
- 사용자가 켜고 기록을 시작하면 순서대로 진행한다.
  1. 세션을 만든다(기록당 1개).
  2. 새 Ticket을 받는다.
  3. Socket 연결 → subscribe → acquire-writer.
  4. 기록 패널이 넘겨준 프레임을 샘플링해 보낸다.
- 기록을 끝내면 세션을 종료하고 잠정 요약 카드를 보여 준다. 확정 분석 단계는 10초마다 다시 조회한다.
- 연결 상태 배지: CONNECTING, CONNECTED, RECONNECTING, DISCONNECTED, STALE(ACK·Heartbeat 시간 초과), PAUSED, EXPIRED.
- 오류는 한국어 안내로 보여 준다. 예: 다른 창에서 측정 중, 동의 철회로 중단, 보안 연결 아님.

### 그래프 6종(Recharts, 최근 60초)

1. 관절 각도: 원본(회색)·평활(파랑), 설정 범위 점선
2. 각속도(°/s), 0 기준선
3. 측정 품질(최근 3초 유효 비율), 0.7 점선
4. 동작 상태 타임라인(계단)
5. 잠정 반복 수(누적, 계단)
6. 전송 지연
   - 환자: ACK 왕복·서버 처리
   - 치료사: Heartbeat 왕복

- 애니메이션과 점 표시를 껐다. 갱신은 서버 Metric 주기(최대 5 Hz)를 넘지 않는다. 매 프레임 React를 렌더링하지 않는다.
- 측정 불가 구간은 선을 끊는다(화면에서 보간하지 않음).
- 메모리 상한: 시리즈 최대 900점이고 60초가 지난 점은 버린다. 네트워크 240점, 피드백 5개, 반복 50개다(프런트엔드 테스트).

### 저장 정책

- zustand 스토어는 메모리 전용이다. `persist`를 쓰지 않는다. localStorage·IndexedDB에 의료 데이터·좌표·Ticket을 저장하지 않는다(테스트에서 localStorage 확인).
- 화면을 떠나거나 기관을 바꾸면 Socket을 닫고 상태를 초기화한다. 기관이 바뀌면 기존 컴포넌트를 다시 만든다(key=Membership).
- Ticket은 `auth` 콜백 안에서만 쓰고 콘솔에 출력하지 않는다.

### 문구 원칙

- 모든 값에 "잠정"을 붙이고, 확정 분석과 다를 수 있다고 알린다.
- 피드백은 촬영·측정 상태 안내만 한다. 진단·처방·부상·낙상·정확도 점수·강도 조절 표현은 없다(금지어 테스트).
- 환자 화면과 치료사 화면 모두에 "응급 상황 감시 기능이 아니며, 치료사 연결은 의료 감독을 의미하지 않는다"를 고지한다.

## 테스트

### 시나리오 구분

| 구분 | 무엇을 | 어디서 | 상태 |
|---|---|---|---|
| A | 실제 브라우저 MediaPipe(공식 테스트 이미지 가짜 카메라) + 동의 E 없으면 좌표 미전송 | Playwright `live` 13a | 로컬(Edge)·CI 실행 |
| B | Socket 합성 동작으로 실제 반복 인식(5회 → 5 등) | 백엔드 실제 Socket.IO 통합 테스트(socket.io-client ↔ 전체 Nest 앱) | 로컬(memory)·CI(memory·redis) |
| C | 실제 인프라: 실제 모델 좌표 → WebSocket → 서버 잠정 처리 → 치료사 모니터 → 기록 종료 → STEP 10 확정 분석(Outbox → BullMQ → FastAPI) | Playwright `live` 13b | CI 전용(S3·FastAPI·Worker 필요) |
| D | 실제 사람 동작에서의 정확도 | — | **수행하지 않음**(사람 대상 데이터 수집 없음) |

가짜 카메라 입력은 정지 이미지다. 그래서 13b의 잠정 반복 수는 **0이어야 하고** 실제로 0을 확인한다. 움직임으로 꾸미지 않았다.

### 테스트 목록

| 테스트 | 실행 | 개수 |
|---|---|---|
| 스트리밍 엔진 단위(`packages/shared-types/tests/live-engine.test.ts`) | `yarn test:shared` | 24 |
| 이벤트 검증기(`live-analysis.test.ts`) | 〃 | 21 |
| 저장소 계약(`src/live-analysis/live-store.spec.ts`) | `yarn workspace @remove/backend test` | 메모리 7, Redis 7(REDIS_TEST_URL 있을 때) |
| 실제 Socket.IO 통합(`test/live/01-live-socket.live-spec.ts`) | `yarn workspace @remove/backend test:live` | 30(시나리오 01~31·28b, 일부 묶음) |
| 다중 인스턴스(`02-multi-instance.live-spec.ts`) | 〃 + REDIS_TEST_URL | 6 |
| 부하·메모리(`test/live/load/`) | `yarn workspace @remove/backend test:live-load` | 2(단계별) |
| 프런트엔드(`tests/live-analysis.test.tsx`) | `yarn workspace @remove/frontend test` | 9 |
| 브라우저 E2E(`e2e/live.spec.ts`) | `playwright test --project=live` | 2 |
| DB 기본(테이블 57개·최신 마이그레이션 step13) | `test:database` | 기존 갱신 |

### Socket.IO 통합 시나리오(01~31)

| # | 시나리오 | # | 시나리오 |
|---|---|---|---|
| 01 | Ticket 발급: 로그인·CSRF 필요 | 17 | 동의 F 없으면 담당 치료사도 구독 불가 |
| 02 | ADMIN Ticket 403 | 18 | 동의 F 후 Metric 수신, 원본 Landmark 미수신, 감사 1건 |
| 03 | Ticket 없는 연결 거부 | 19·20 | 비담당·다른 기관·다른 환자 → NOT_FOUND |
| 04 | URL Query Ticket 거부(소모 안 됨) | 21 | 동의 E 철회 → Writer 회수·CONSENT_REVOKED |
| 05 | Ticket 재사용 거부 | 22 | 동의 F 철회 → 치료사만 회수 |
| 06 | 만료 Ticket(5초) 거부 | 23 | 로그아웃 → 회수 |
| 07 | 허용 외 Origin·Origin 없음 거부 | 24 | 전체 로그아웃·비밀번호 변경 → 회수 |
| 08 | 동의 E 없으면 세션 생성 불가 | 25 | 담당 종료 → 모니터 회수(ASSIGNMENT_ENDED) |
| 09 | 세션 생성 멱등·남의 기록 404 | 26 | 일시정지 중 거부, 재개 후 새 epoch |
| 10 | 합성 5회 → 잠정 5, Metric·반복 이벤트 | 27 | 재연결: 새 Ticket·Snapshot 2회 유지 → +1 = 3, 세대 2 |
| 11 | role·patientId·organizationId 주입 거부 | 28 | 종료: COMPLETED·잠정 요약 3, session-ended, 이벤트 < 10행, 환자 확정 분석 403, 미완료 기록 422, 멱등 |
| 12 | 잘못된 Batch 거부·Sequence 미소비 | 29 | 연결당 Rate Limit |
| 13 | 중복 Batch → DUPLICATE, 반복 2 유지 | 30 | ADMIN 운영 지표(임상 필드 없음), 치료사 403 |
| 14 | Sequence 누락 3 → 기록·INTERRUPTED, 생성 안 함 | 28b | 기록 완료 후 담당 치료사 확정 분석 → MOTION_ANALYSIS 작업 1개(재요청 같은 ID), 진행 중 409, 비담당 404, 동의 F 없이 가능 |
| 15·16 | Writer 중복 → HELD, takeover → 세대 2, 이전 세대 거부 | 31 | 서버·감사 로그에 Ticket·좌표 없음 |

### 로컬 실행 결과(이 개발 PC, LIVE_STORE=memory)

- `test:live`: **30 passed, 6 skipped**(다중 인스턴스 — Redis 없음)
- 저장소 계약: 7 passed, 7 skipped(Redis)
- shared-types: 242 passed(신규 45 포함)
- 프런트엔드: 147 passed(신규 9)
- Playwright `live`: 13a passed(Edge), 13b skipped(S3·FastAPI 없음)
- 회귀: 백엔드 단위 250(+ Redis 전용 10 skip), DB 48, 인증 94, 재활 76, Pose 107, 파이프라인 DB 44 — 모두 통과

CI 결과는 문서 104에 적는다.
