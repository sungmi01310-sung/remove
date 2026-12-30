# 95. STEP 13 개요 — 실시간 AI 운동 분석 & WebSocket 피드백

## 목적

STEP 10에서 기록이 끝난 뒤 계산하던 관절 각도·반복 인식을 **기록하는 동안 실시간으로 잠정 계산**한다.
- 브라우저 MediaPipe가 만든 33개 좌표(숫자)를 Socket.IO(WebSocket)로 NestJS에 보낸다. 영상·이미지는 보내지 않는다.
- 서버의 TypeScript 스트리밍 엔진이 프레임을 하나씩(증분) 처리한다.
  - STEP 10과 같은 각도 정의
  - Causal EMA
  - 각속도
  - 온라인 반복 상태 머신
  - 측정 품질
  - 규칙 기반 피드백(Debounce·Cooldown)
- 담당 치료사는 환자가 동의한 경우에만 결과 Metric(각도·반복·품질)을 실시간으로 본다. 원본 좌표는 받지 않는다.
- 기록이 끝나면 기존 STEP 10 `MOTION_ANALYSIS` 작업으로 **확정 분석**을 요청한다(멱등).
  - 잠정 결과와 확정 결과는 따로 보관하고 표시한다.

단순 Echo 서버가 아니다. 서버가 실제로 각도·상태 머신을 계산한다. 이 계산은 shared-types 단위 테스트와 실제 Socket.IO 통합 테스트로 검증했다.

## 의료 안전 범위

- 실시간 결과는 **잠정 값**이며 확정 분석과 다를 수 있다. 화면에 `PROVISIONAL`·"잠정"으로 표시한다.
- 다음은 **구현하지 않았다**: 진단, 처방, 자동 강도 증가, 부상·낙상 위험 예측, 검증되지 않은 정확도 점수, 재활 계획 자동 변경.
- 피드백 문구는 촬영·측정 상태 안내만 한다. 예: "측정 관절이 화면 밖에 있습니다", "반복 동작이 관찰되었습니다(잠정)".
- 이 화면은 응급 감시·의료 안전 서비스가 아니다. 치료사가 연결되어 있어도 의료 감독을 뜻하지 않는다(환자·치료사 화면 모두 고지).
- 임계값은 STEP 10 분석 정의(DB 불변 버전, `DEMO_ENGINEERING_CONFIG`)를 그대로 쓴다.
  - 기존 모델·정의를 ACTIVE나 임상 검증 완료 상태로 바꾸지 않았다.

## STEP 12 결함 수정(시작 전)

| 항목 | 내용 |
|---|---|
| 결함 | 프레임이 10개 미만이면 `NOT_ANALYZABLE / NO_BODY_REFERENCE`로 보고됨(사유가 틀림) |
| 수정 | 유지 프레임 < `min_analysis_frames`(10, 기존 값 유지·설정에 명시)이면 `INSUFFICIENT_DATA / INSUFFICIENT_FRAMES`. 충분한 프레임에서 골반 기준이 없을 때만 `NO_BODY_REFERENCE` |
| 회귀 테스트 | 0·1·9프레임 → INSUFFICIENT_FRAMES, 최소 10프레임 → 프레임 관문 통과, 60프레임·골반 NaN → NO_BODY_REFERENCE |
| 영향 | 설정 해시만 바뀜. 평가 수치는 동일(D: P=0.992 R=0.969 F1=0.980). 유효성 기준은 약화하지 않음 |
| 커밋 | `67af600` |

추가 수정: main CI 52687581274에서 health check 테스트가 불안정하게 실패했다.
- 원인: 연결 거부 테스트의 300 ms 타임아웃이 바쁜 Runner에서 드라이버 초기화 시간과 겹쳤다.
- 조치: 그 테스트만 5000 ms로 늘렸다. 단언(CONNECTION_FAILED)은 그대로 두었다(`ad3909f`).

## Branch 상황

- 프롬프트에는 "STEP 12가 main에 Merge되지 않았다"고 적혀 있다. 실제로는 사용자 승인("어어") 후 `step12`를 main에 fast-forward했다(`8ced349`).
- `step13`은 그 main에서 만들었다. main에 직접 Push하거나 Merge하지 않았다.

## 산출물 지도

| 문서 | 내용 |
|---|---|
| [96](96-realtime-analysis-architecture.md) | 실시간 아키텍처·Socket.IO 선정 이유·Polling 비교·Preview/Streaming/Final 차이·Sequence Diagram |
| [97](97-websocket-event-contract.md) | 이벤트 카탈로그·ACK·Sequence·멱등·오류 코드·런타임 검증 |
| [98](98-websocket-authentication.md) | Ticket 인증·Origin·WSS·Room 권한·동의·회수 |
| [99](99-streaming-analysis-engine.md) | 스트리밍 엔진(각도·Causal EMA·속도·상태 머신·품질·피드백)·재생 도구 |
| [100](100-redis-distributed-session.md) | Redis 저장소·Writer Lease·Fencing Token·Redis Adapter·다중 인스턴스 검증·운영 지표 |
| [101](101-reconnection-and-backpressure.md) | 재연결 프로토콜·Backpressure·Rate Limit·세션 만료 |
| [102](102-live-analysis-api.md) | REST API·DB 변경·기존 STEP 08/10 연동·화면·테스트 목록 |
| [103](103-realtime-performance-benchmark.md) | 부하·지연·메모리 실측 |
| [104](104-step13-development-result.md) | 최종 결과·CI |
