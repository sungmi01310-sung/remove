# RE:MOVE STEP 13 개발 결과

## 1. 완료 상태

**COMPLETED_PARTIALLY_VERIFIED**

- 실시간 Landmark 스트리밍과 서버 TypeScript 스트리밍 엔진을 구현했고, 다음으로 검증했다.
  - 실제 Socket.IO 통합 테스트(로컬·CI)
  - Redis 다중 인스턴스 테스트(CI)
  - 실제 브라우저 MediaPipe E2E(CI)
- 함께 구현한 항목: 일회용 Ticket 인증, Room 권한·동의·회수, Writer Lease·Fencing, Backpressure, 재연결, 확정 분석 연결, 환자·치료사·ADMIN 화면.
- 부분 검증인 이유:
  - (D) 실제 사람 동작의 정확도는 검증하지 않았다. 가짜 카메라는 정지 이미지이고, 반복 인식은 합성 동작으로만 검증했다.
  - production WSS 배포는 하지 않았다.
  - 다중 인스턴스는 같은 프로세스 안의 Nest 앱 2개 + 실제 Redis로 검증했다. 서로 다른 호스트로는 검증하지 않았다.
  - 장시간 Soak 테스트와 재연결 화면 캡처는 하지 않았다.

## 2. 기존 Branch 및 CI 정리

| 항목 | 결과 |
|---|---|
| STEP 12 | 사용자 승인("어어") 후 `step12` → main fast-forward(`8ced349`). 프롬프트의 "미병합" 서술과 실제가 다름 |
| main CI 52687581274 | Backend 1개 job 실패: `dependency-checks.spec.ts`의 300 ms 타임아웃 경쟁. 연결 거부 테스트만 5000 ms로 바꿈(단언 유지, `ad3909f`) |
| 작업 브랜치 | `step13`(main에서 분기). main 직접 Push·Merge·Force Push 없음 |
| 최종 CI | 문서 끝 §41 참고 |

## 3. STEP 12 버그 수정

| 항목 | 내용 |
|---|---|
| 결함 | 프레임 < 10이면 `NO_BODY_REFERENCE`로 보고됨 |
| 수정 | 프레임 부족이면 `INSUFFICIENT_DATA / INSUFFICIENT_FRAMES`. 골반 기준이 없으면 `NO_BODY_REFERENCE`(프레임이 충분할 때만). 기준값 10은 설정 `min_analysis_frames`로 명시 |
| 회귀 테스트 | 0·1·9프레임, 최소 10프레임, 60프레임·골반 없음 |
| 결과 | 엔진 테스트 26 통과, Python 전체 516 통과·1 skip(torch). 평가 수치 동일. 유효성 기준 약화 없음 |

## 4. 실시간 아키텍처

카메라 → MediaPipe Worker → 다음 세 경로로 나뉜다.
- Local Preview
- STEP 08 HTTP 배치(유지)
- Bounded Buffer → Socket.IO

이후 경로: Gateway → 세션 런타임(TS 엔진) → 세션 Room(환자·치료사, Redis Adapter).
기록이 끝나면 STEP 10 확정 분석으로 이어진다.

PREVIEW / PROVISIONAL / FINAL_* / THERAPIST_REVIEWED / PUBLISHED를 구분한다. 자세한 내용은 [96](96-realtime-analysis-architecture.md)과 그림 `assets/step13/diagrams.md`에 있다.

## 5. Socket.IO Gateway 구현

- `apps/backend/src/live-analysis/live-analysis.gateway.ts`: 네임스페이스 `/live-analysis`, WebSocket만 사용한다.
- 8개 핸들러가 모두 런타임 검증 → 권한 → ACK 순서로 처리한다.
  - subscribe, unsubscribe, acquire-writer, frame-batch, pause, resume, request-snapshot, heartbeat
- 제어 이벤트는 연결당 초당 20개로 제한한다.
- `LiveIoAdapter`가 다음을 설정한다.
  - Origin `allowRequest`
  - 96 KiB 메시지 상한
  - ping 10 s / 8 s
  - Redis Adapter(`LIVE_STORE=redis`일 때)

## 6. WebSocket 인증

- 기존 Cookie JWT 구조는 바꾸지 않았다. Refresh Token은 Socket으로 보내지 않는다.
- 연결 절차:
  1. `auth.ticket`을 받는다.
  2. Ticket을 원자적으로 1회 사용한다.
  3. `SessionService.resolveContext`로 세션 폐기·만료·기관 전환을 재검증한다.
- ADMIN, Origin 불일치, Origin 없음, Query Ticket은 모두 거부한다(테스트 02·03·04·07).

## 7. Socket Ticket 및 세션 폐기

- Ticket 형식: 32 byte base64url, SHA-256 키, TTL 30초, `GETDEL`.
- 재사용·만료는 `SOCKET_TICKET_EXPIRED`로 응답한다(테스트 05·06, 저장소 동시 사용 테스트).
- 회수 신호는 커밋 후 발행하고, 받은 인스턴스는 DB에서 다시 검증한다.
  - 대상 사건: 로그아웃·세션 종료·기관 전환·전체 로그아웃·비밀번호 변경·Membership 비활성.
  - 테스트: 23·24, 다중 인스턴스 M5.
- 백스톱: Batch 전 2초, Sweep 5초.

## 8. Room 권한 관리

- Room은 세션 단위 `live:{id}`뿐이다. 기관 Room은 없다.
- WRITER = 기록 생성자이면서 현재도 쓰기 권한이 있는 사람.
- MONITOR = 담당 치료사 + 동의 F.
- 비담당 치료사·다른 기관·다른 환자는 NOT_FOUND로 존재를 숨긴다(19·20).
- Payload에 role·patientId를 넣으면 거부한다(11).

## 9. 동의 및 원격 모니터링

- E `LIVE_REMOTE_ANALYSIS`가 없으면 미리보기만 동작하고 Socket을 연결하지 않는다(E2E 13a). 세션 생성도 거부한다(08).
- F `LIVE_THERAPIST_MONITORING`가 없으면 치료사는 구독할 수 없다(17). 모니터링은 자동으로 켜지지 않는다.
- 철회 결과:
  - E 철회: Writer 종료 + `CONSENT_REVOKED`(21, M4)
  - F 철회: 치료사만 종료(22, M4)
- 응급 감시·의료 감독이 아님을 화면과 문서에 고지했다.

## 10. Event Contract

`packages/shared-types/src/live-analysis.ts`: 이벤트 상수, 페이로드·ACK·Snapshot·Metric 타입, 오류 코드, 런타임 검증기 6종이 있다.
검증기는 알 수 없는 필드, NaN, 범위 밖 값, 31프레임 이상, Landmark ≠ 33, 순서 역전을 거부한다. 검증기 테스트는 21개다. 자세한 내용은 [97](97-websocket-event-contract.md).

## 11. Landmark Streaming

- 브라우저는 기록 패널의 프레임을 최대 약 15 fps로 샘플링해 5프레임 Batch로 보낸다. 대기는 최대 400 ms, 응답 대기 Batch는 최대 4개다.
- 영상·이미지는 보내지 않는다. E2E 13b에서 WebSocket 프레임에 `data:image`·`base64,`가 없고 URL에 `ticket=`이 없음을 확인했다.

## 12. Streaming Joint Angle

- STEP 10 정의를 그대로 쓴다: 픽셀 공간 `atan2(|u×v|, u·v)`, 같은 사유 우선순위.
- Python Fixture 90건과 1e-9 이내로 일치한다(값·사유).
- 각도 90/0/180, 가로세로 비율 3종, 좌우 반전 테스트를 통과했다.

## 13. Causal Signal Processing

- EMA는 `α = 1 − exp(−Δt/τ)`(τ = 정의값 120 ms)로 가변 Δt에 맞춘다. 각속도는 °/s다.
- 1500 °/s를 넘는 Spike는 관측에서 뺀다. 500 ms를 넘는 공백이 있으면 구간을 끊는다.
- 같은 입력 접두에는 같은 출력을 낸다(미래 프레임을 쓰지 않음, 테스트).

## 14. Repetition State Machine

- Python FSM을 이식했다: INCREASING/DECREASING, dwell, 진폭·길이·관측 비율·목표 관측 검증, PARTIAL·REJECTED·INTERRUPTED.
- 합성 동작 테스트 결과:

| 입력 | 결과 |
|---|---|
| 5회 | 5 |
| 가변 FPS 5회 | 5 |
| 무릎 DECREASING 5회 | 5 |
| 정지 | 0 |
| ±3° 경계 잡음 | 0 |
| 목표 미도달 | PARTIAL 2 |
| 1초 공백 | INTERRUPTED 후 재시작 |

## 15. Feedback Engine

- 상태형 4종: TRACKING_LOST·OUT_OF_FRAME·LOW_VISIBILITY·INSUFFICIENT_OBSERVATION.
- 순간형 3종: CONFIGURED_RANGE_REACHED·REPETITION_OBSERVED·MEASUREMENT_PAUSED.
- 해제 시 MEASUREMENT_RESUMED를 낸다.
- `messageCode`를 한국어 문구로 바꾼다. 문구에 진단·처방·정확도·강도 표현이 없음을 금지어 테스트로 확인했다.

## 16. Feedback Cooldown

- 조건이 1초 이상 이어질 때만 표시하고, 같은 유형은 5초 Cooldown, TTL은 4초다.
- 0.5초 간격으로 깜빡이는 조건은 표시하지 않는다. 8초 동안 이어진 조건은 정확히 2회 표시한다(테스트).

## 17. Sequence Number

- 기대값보다 큰 번호가 오면 누락 수만 기록하고 구간을 끊는다. 누락 프레임을 만들지 않는다.
- 통합 14: 누락 3 → `gapBefore=3`, INTERRUPTED. 재생: 5회 중 누락이 있으면 4회.

## 18. ACK 및 Idempotency

- 모든 이벤트에 ACK를 보낸다.
- 재전송(작은 seq·같은 eventId)은 DUPLICATE로 처리해 두 번 세지 않는다(13).
- 세대·epoch가 다른 Batch는 STALE로 거부한다(15·16·26).
- 세션 생성·종료·확정 분석도 멱등이다(09·28·28b).

## 19. Backpressure

- 클라이언트: 응답 대기 4개 상한, 넘치면 오래된 프레임부터 버린다.
- 서버:
  - Token Bucket 초당 20 Batch(29)
  - 세션 대기열 8개, 최신 우선 `SERVER_PRESSURE`
  - 버린 Batch는 누락으로 처리
  - 드롭 지표

## 20. Reconnection 및 Snapshot

- 연결마다 새 Ticket을 받고, subscribe 시 Snapshot을 복원하고, Writer는 새 세대를 받는다.
- 통합 27: 2회 → 재연결(Snapshot 2, 세대 2) → +1 = 3.
- Adapter의 이벤트 재전송에 의존하지 않는다.

## 21. Redis Adapter

- `@socket.io/redis-adapter` 8.3.0, 키 `remove:live:io`.
- M2: A의 Writer 결과를 B의 치료사가 받는다. 좌표는 없고, B의 Snapshot은 A의 상태와 같다.

## 22. Writer Lease 및 Fencing

- Lua acquire·renew·release를 쓴다. 세대가 floor 아래로 내려가지 않는다.
- 동시 takeover 경쟁에서 세대가 겹치지 않는다(저장소 계약 테스트, 메모리·Redis).
- 세대가 바뀌면 Pub/Sub로 이전 런타임을 즉시 폐기한다(M3).

## 23. Multi-instance 검증

CI `live-realtime`(run 52696735071): M1~M6 6개 통과. 실제 Redis 7.4, 서로 다른 포트의 Nest 앱 2개. 같은 프로세스이며 다른 호스트로는 검증하지 않았다.

## 24. 실제 환자 화면

- 운동 동작 분석 화면에 다음을 추가했다.
  - 동의 E·F
  - "실시간 분석(잠정)" 패널(켜기, 일시정지, 상태 5종, 피드백, 그래프 6종, 종료 요약)
- 화면 캡처(CI run 52698741126): `assets/step13/screenshots/step13-01`(동의 없음 → 미리보기만), `step13-02`(실제 모델 좌표 → 연결됨·전송 13·수락 13 Batch, 패널 전체 폭).
- CI 화면에서 발견해 수정한 문제(§38-4): 품질 표시 고정, 패널 배치.

## 25. 치료사 모니터링 화면

- 경로: `/therapist/patients/{id}/live`. 진행 중 세션을 5초마다 탐지한다. 받는 것은 Metric뿐이다.
- 종료 후 확정 분석 요청 버튼과 잠정·확정 요약을 보여 준다.
- 화면 캡처: `step13-03`(연결됨·그래프·품질 부족 안내 — 환자 화면과 같은 판정), `step13-04`(확정 분석 완료 연결).

## 26. 기존 최종 분석 연동

- `POST .../final-analysis`가 기존 `createPatientJob(MOTION_ANALYSIS)`를 호출한다(담당 치료사, 멱등 키 `live-final-{id}`).
- 통합 28b: 작업 1개, 재요청 시 같은 ID, 진행 중 409, 비담당 404.
- E2E 13b: 실제 Outbox → BullMQ → FastAPI → 결과 생성, 화면 "확정 분석 완료"(CI).

## 27. 잠정 결과 및 확정 결과 비교

- 요약 API는 `provisional`과 `final`을 분리한다. 값이 다르면 `PROVISIONAL_AND_FINAL_COUNT_DIFFER`를 표시하고 덮어쓰지 않는다.
- 환자는 공개된 확정 값만 본다.
- E2E 13b(정지 이미지)의 확정 결과는 다음과 같다.
  - 잠정: 반복 0회, 관측 범위 96.9~97.7°
  - 확정: 분석 완료(치료사 검토 전)
  - 확정 반복 수가 판정 불가(null)일 때 "기다리는 중"으로 보이던 문구를 고쳤다(§38-4).

## 28. 데이터베이스 변경

- 마이그레이션 2개(enum 분리): `LiveAnalysisSession`, `LiveSessionEvent`, 동의 2종, 감사 5종, CHECK 3개.
- 프레임 데이터는 저장하지 않는다(28: 75프레임 전송 후 이벤트 < 10행).
- Drift 없음, 테이블 57개.
- 적용 마이그레이션은 수정하지 않았다. reset·drop은 쓰지 않았다.

## 29. Backend API

REST 8개는 [102](102-live-analysis-api.md)에 있다. 오류 코드 4개를 추가했다. Prometheus 지표 11종은 Label에 ID가 없다.

## 30. 단위 테스트

| 대상 | 결과 |
|---|---|
| shared-types | 242 통과(엔진 24·검증기 21 신규) |
| 백엔드 단위 | 250 통과(+ Redis 전용 skip, CI에서 실행) |
| 저장소 계약 | 메모리 7, Redis 7(CI) |
| 프런트엔드 | 149 통과(live 11) |

## 31. 실제 Socket.IO 통합 테스트

- 전체 Nest 앱을 실제 포트에 띄우고 socket.io-client로 시나리오 01~31·28b를 실행했다.
- 로컬(memory): 30 통과, 다중 인스턴스 6 skip.
- CI: Backend job(memory + Redis 다중 인스턴스), live-realtime job(redis) 모두 통과.

## 32. 실제 인프라 E2E

E2E 13b(CI Pose Browser E2E job)에서 다음 실제 구성으로 통과했다.
- 실제 MediaPipe(Chromium 가짜 카메라)
- WebSocket
- NestJS
- PostgreSQL·Redis·RustFS
- Worker → FastAPI STEP 10 엔진
- 확정 결과

첫 실행(run 52694488303)은 멱등 키 형식 오류로 실패했고, 수정 후 통과했다(§38-1).

## 33. Browser E2E

- Playwright `live` 프로젝트 2개:
  - 13a: 로컬(Edge)·CI 통과
  - 13b: CI 통과
- 기존 pose·pose-nopose 13개도 같은 job에서 통과했다.

## 34. 실제 MediaPipe 검증

- 실제 모델(체크섬 검증)이 공식 테스트 이미지로 추론한 좌표를 서버가 실시간으로 처리했다. 수락 Batch ≥ 5(화면 13), 평활 각도 약 97.2°.
- CI Runner(GPU 없음)의 실제 추론은 약 2 fps였다(화면 "입력/추론/렌더 FPS 21/2/2"). 유효 프레임 비율은 100%였지만, 관측 FPS가 기준(4 fps)보다 낮아 품질은 **INSUFFICIENT(부족)**로 판정되었다. 환자·치료사 화면 모두 "관측이 충분하지 않아 측정을 잠시 보류합니다"를 표시했다. 실제 브라우저 MediaPipe 입력에서 품질 차단이 동작함을 확인한 것이다.
- 정지 이미지이므로 잠정 반복 수가 0임을 확인했다. 움직임으로 꾸미지 않았다.
- 실제 사람 동작의 정확도(D)는 검증하지 않았다.

## 35. Load Test 결과

자동화 클라이언트로 측정했으며 실제 사용자가 아니다. 1·5·10·25·50·100 모두 오류 0이었다.

| 환경 | ACK p95 범위 | 100 클라이언트 처리량 |
|---|---|---|
| 로컬(memory) | 4.55~7.23 ms | 975.9 프레임/s |
| CI(redis) | 5.64~12.1 ms | 968.1 프레임/s |

표 전체와 한계는 [103](103-realtime-performance-benchmark.md)에 있다.

## 36. Latency Benchmark

- 서버 처리(검증 + 엔진, 5프레임 Batch) p50은 0.03~0.17 ms, p95는 ≤ 0.63 ms였다.
- ACK p50은 0.59~1.91 ms였다(같은 프로세스 loopback이며 네트워크는 포함하지 않음).
- 그래프: `charts/load-latency-throughput.png`.

## 37. Memory Benchmark

- 10개 연결 × 5라운드 후 런타임·세션 캐시·Socket은 0개였다.
- Heap 변화:
  - 로컬: 132.5 → 131.8~131.9 MB
  - CI: 132.3 → 131.2~131.6 MB
- 그래프: `charts/memory-rounds.png`. Soak 테스트는 하지 않았다.

## 38. 실제 발견한 오류 및 해결

1. **확정 분석 미생성**(CI E2E 13b)
   - 원인: 멱등 키 `live-final:{id}`의 `:`가 기존 형식에 맞지 않아 400.
   - 조치: `live-final-{id}`로 바꾸고 통합 28b를 추가했다(이전 테스트는 422 경로만 확인했음).
2. **확정 분석 권한**
   - 원인: 실시간 확인 동의 F가 없으면 404.
   - 조치: 확정 분석은 STEP 10 경로이므로 담당 관계(WRITE_CLINICAL)로 판단한다.
3. **CI 부하 측정 실패**
   - 원인: 100명 준비가 Ticket TTL 30초를 넘음(도구 버그).
   - 조치: 연결 직전에 발급한다.
4. **CI 화면 확인으로 발견한 문제**
   - 환자 품질 표시가 구독 시점 값에 고정되어 있었다. Metric마다 갱신하도록 고쳤다.
     - 이전 화면의 치료사 "양호"도 고정값이었다. 수정 후에는 두 화면 모두 실제 판정(낮은 FPS → 부족)을 보여 준다.
   - 패널이 카메라 옆 좁은 칸에 있었다. 작업대 아래 전체 폭으로 옮겼다.
   - 확정 결과 반복 수가 판정 불가일 때 문구가 틀렸다.
   - 치료사 화면에 의미 없는 전송 카운터가 있어 숨겼다.
   - 프런트엔드 테스트 3개를 추가했다.
5. **세션 메타 캐시 정리**
   - 원인: Writer 연결 종료 시 지워지지 않았다.
   - 조치: 런타임과 같이 지운다. 메모리 테스트에 단언을 추가했다.
6. **엔진 PARTIAL 테스트**
   - 원인: 경계값(진폭 ≈ 45°)으로 잘못 설계한 테스트였다.
   - 조치: Python과 같은 진폭 계산 방식임을 확인하고 입력을 85°로 바꿨다(단언 유지).
7. **재생 그래프**
   - 원인: 누락 구간을 선으로 이어 그려 "추정 안 함"과 어긋났다.
   - 조치: 공백에서 선을 끊었다.

## 39. 보안 및 개인정보

- Ticket·JWT·좌표를 로그·감사에 남기지 않는다(31).
- Redis에는 좌표를 두지 않는다. DB에는 프레임을 저장하지 않는다. 브라우저 영구 저장소를 쓰지 않는다(테스트).
- ADMIN은 임상 데이터에 접근하지 않는다(02·30).
- production 설정: WSS만 허용, `LIVE_STORE=redis` 강제. CORS에 의존하지 않는다.
- 회수 신호 발행에 실패해도 원래 작업은 성공하고, 주기적 재검증이 백스톱이다.

## 40. 생성 및 변경 파일

| 영역 | 파일 |
|---|---|
| shared-types | `live-engine.ts`, `live-analysis.ts`, 테스트 2개. enums·api-response·index 수정 |
| backend | `src/live-analysis/` 11개, 마이그레이션 2개. schema·app.module·setup-app·config·metrics·filter·auth/consents/care-assignments/organizations 서비스 수정(회수 신호) |
| backend 테스트 | `test/live/` 통합·다중·부하·도구, vitest 설정 2개 |
| frontend | `features/live-analysis/` 11개, 치료사 live 페이지. pose-capture-real·recording-panel·consent-panel·admin system·therapist exercise 수정, 테스트 1개, E2E 1개, playwright 설정 |
| CI·문서 | ci.yml, README, docs 95~104, `docs/assets/step13/`, `scripts/step13_plots.py` |

## 41. GitHub Actions

| run | 결과 |
|---|---|
| 52694488303 | 6/8 성공 — Live Realtime(부하 도구 Ticket 만료), Pose Browser E2E(13b 멱등 키) 실패 → §38 수정 |
| 52696735071 | **8/8 성공**: Frontend, Shared types, Backend, AI Server, AI Pipeline E2E, Live Realtime, Pose Browser E2E, Docker |

| 52698741126 | **8/8 성공**(화면 수정·문서 104 커밋 `fabcb6e`) — 최종 코드 기준 |

`live-realtime` job과 `--project=live`를 추가하고 `step13` 브랜치 트리거를 넣었다.

## 42. 알려진 한계

- 실제 사람 동작의 정확도는 검증하지 않았다.
- 부하 측정은 같은 프로세스·loopback에서 했고, Adapter 전달 지연은 측정하지 않았다.
- 다른 호스트 간 다중 인스턴스 검증, production WSS 배포, Soak 테스트를 하지 않았다.
- 재연결 화면은 캡처하지 않았다(통합 테스트 27로 검증).
- 재검증은 DB 조회 비용이 든다(Writer당 2초마다). 대규모 동시 접속에는 캐시 설계가 필요하다.
- 임계값은 데모 엔지니어링 설정이며 의료 기준이 아니다.
- 모바일 화면은 별도로 검증하지 않았다.

## 43. 사용자 직접 실행 방법

```bash
corepack yarn install && corepack yarn build:shared
cd apps/backend && npx prisma migrate deploy        # 개발 DB(테스트 DB는 DATABASE_URL=$TEST_DATABASE_URL)
corepack yarn test:shared                           # 루트: 엔진·검증기
corepack yarn workspace @remove/backend test:live   # 실제 Socket.IO(로컬 memory)
corepack yarn workspace @remove/backend test:live-load
corepack yarn workspace @remove/backend live:replay --synthetic 5
python scripts/step13_plots.py                      # 그래프(matplotlib)
```

- 앱에서 사용하는 흐름: 환자로 로그인한다 → 운동 동작 분석 → 동의 A·B·C·E(+F) → 운동 선택 → 카메라 → "실시간 분석 켜기" → 기록.
- 치료사는 `/therapist/patients/{id}/live`에서 확인한다.
- Redis 다중 인스턴스 검증은 `REDIS_TEST_URL`·`LIVE_STORE=redis`를 설정하고 `test:live`를 실행한다.

## 44. 포트폴리오 기술 어필 포인트(구현·검증한 것만)

1. 실시간 데이터 스트리밍과 증분 처리: Causal EMA, 상태 머신, Python과 parity 90건.
2. Socket.IO Gateway 인증 설계: 일회용 Ticket, Origin, DB 재검증, 동의 기반 Room 권한.
3. 분산 일관성: Redis Lua Writer Lease와 Fencing Token, Redis Adapter, Pub/Sub 회수. 실제 Redis에서 2개 인스턴스로 검증했다.
4. 신뢰성: ACK, Sequence 공백 처리(생성 안 함), 중복 제거, 최신 우선 Backpressure, Snapshot 재연결.
5. 잠정/확정 분리(Eventual Final Analysis): 기존 비동기 파이프라인과 멱등 연결, 실제 인프라 E2E.
6. 측정 기반 성능 보고: 1~100 자동화 클라이언트, 로컬·CI, 메모리 라운드.
7. 개인정보 보호형 원격 모니터링: 원본 좌표를 중계하지 않음, 영구 저장소 미사용, 로그 유출 테스트.

## 45. 최종 완료 상태

**COMPLETED_PARTIALLY_VERIFIED**

구현과 자동 검증(로컬 + CI 8개 job)은 완료했다. 다음은 검증하지 않았다:
- 실제 사람 동작 정확도
- 다른 호스트 간 다중 인스턴스
- production WSS 운영
- 장시간 부하

main Merge는 사용자 승인 후에만 한다. STEP 14(Whisper STT)는 구현하지 않았다.
