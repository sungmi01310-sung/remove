# 96. 실시간 분석 아키텍처

## 구성

```mermaid
flowchart LR
  subgraph Browser[환자 브라우저]
    Cam[카메라] --> MP[MediaPipe Worker<br/>33 Landmark]
    MP --> Rec[STEP 08 기록 패널<br/>HTTP 배치 저장]
    MP --> Tap[실시간 패널<br/>동의 E + 사용자 켬]
    Tap -->|auth.ticket, WebSocket| GW
  end
  subgraph API[NestJS 인스턴스 N개]
    TK[POST socket-ticket] --> Store[(LiveStore<br/>Redis/메모리)]
    GW[LiveAnalysisGateway<br/>/live-analysis] --> RT[세션 런타임<br/>LiveStreamingEngine]
    GW --> Store
    GW <-->|Redis Adapter| GW2[다른 인스턴스]
    Bus[LiveBus Pub/Sub] --> GW
    REST[세션·종료·확정 분석] --> DB[(PostgreSQL<br/>LiveAnalysisSession<br/>LiveSessionEvent)]
    REST --> Jobs[STEP 10 MOTION_ANALYSIS<br/>Outbox→BullMQ→FastAPI]
  end
  GW2 --> Mon[치료사 브라우저<br/>Metric만]
```

## Socket.IO를 쓴 이유와 HTTP Polling 비교

| 항목 | HTTP Polling/배치 POST(STEP 08 기록 방식) | WebSocket(Socket.IO) |
|---|---|---|
| 지연 | 배치 주기만큼 지연, 서버 → 클라이언트 알림은 Polling 주기 | 연결 유지, 서버가 즉시 전송(피드백·반복·Metric) |
| 요청 비용 | 요청마다 헤더·Cookie·CSRF·인증 처리 | 연결 시 1회 인증, 이후 프레임 단위 메시지 |
| 양방향 | 응답만 가능 | ACK·서버 Push·Room 방송 |
| 다중 인스턴스 | 상태 없음(간단) | Room 전달에 Adapter 필요(Redis Adapter) |
| 신뢰성 | 재시도·멱등(batchId) 쉬움 | ACK·Sequence·세대로 직접 설계 |

- Socket.IO를 고른 이유: ACK 콜백, Room, 자동 재연결, 공식 Redis Adapter, NestJS Gateway 지원.
  - 원시 WebSocket이었다면 이 기능들을 직접 구현해야 했다.
- 기록 저장은 HTTP 배치로 그대로 둔다. 실패 재시도·멱등이 이미 검증되어 있다. WebSocket은 **실시간 잠정 분석과 결과 Push**에만 쓴다.
- WebSocket 전송만 쓴다(Long-Polling Fallback 없음). 그래서 Sticky Session이 필요 없다(문서 98).

## Local Preview · Streaming · Final Analysis

| | A. Local Preview | B. Streaming Analysis | C. Offline Final Analysis |
|---|---|---|---|
| 계산 위치 | 브라우저(STEP 10 TS 각도) | NestJS TS 엔진(세션 런타임) | FastAPI STEP 10 Python 엔진(Worker 경유) |
| 입력 | 현재 프레임 | 도착한 프레임(누락·드롭 가능) | 저장된 전체 기록 |
| 처리 | 즉시 표시 | Causal(미래 프레임 없음) EMA·상태 머신 | 전체 시계열, 비인과 후처리 가능, DTW 기준 비교 |
| 결과 | 저장 안 함 | 잠정(PROVISIONAL), 요약만 DB | 확정 결과 저장 → 치료사 검토 → 공개 |
| 동의 | A·B(카메라·AI 처리) | + E(원격 분석), 치료사 확인은 F | 기존 STEP 10 동의 |

반복 수가 서로 같다고 가정하지 않는다. 다를 수 있는 이유:
- Streaming에서는 누락·드롭 구간을 끊는다.
- 저장 데이터와 전송 데이터의 샘플링이 다르다(저장 10 fps / 전송 최대 약 15 fps).
- Filter가 다르다(Causal / 비인과).
- 이벤트 검증 시점이 다르다.

## 데이터 흐름

1. 환자는 운동·측면을 고르고 STEP 08 기록을 시작한다. 기존 HTTP 배치 저장은 **그대로** 동작한다(대체하지 않음).
2. 동의 E(`LIVE_REMOTE_ANALYSIS`)가 있고 사용자가 "실시간 분석 켜기"를 누르면 다음이 이어진다.
   - `POST /live-analysis/sessions`로 세션을 만든다(기록당 1개, 멱등).
   - `POST /live-analysis/socket-ticket`으로 일회용 Ticket을 받는다.
   - Socket에 연결한다. 이후 `subscribe`와 `acquire-writer`를 보낸다.
3. 같은 프레임을 최대 약 15 fps로 샘플링해 5프레임씩 `live:frame-batch`로 보낸다. 응답을 기다리는 Batch는 최대 4개다.
4. Writer 연결을 가진 인스턴스의 런타임이 처리한다.
   - 순서: Sequence·세대 확인 → 엔진 증분 처리 → 결과 전송.
   - 결과는 세션 Room(`live:{id}`)에 보낸다.
     - 피드백·반복: 즉시
     - Metric 묶음: 최대 5 Hz
5. 치료사는 담당 관계와 동의 F(`LIVE_THERAPIST_MONITORING`)가 확인되면 같은 Room을 구독한다.
   - Writer와 다른 인스턴스에 연결되어 있으면 Redis Adapter가 전달한다.
6. 기록이 끝나면 실시간 세션을 종료한다(`POST .../stop`). 이때 잠정 요약을 DB에 저장한다.
7. 담당 치료사가 `POST .../final-analysis`를 요청하면 기존 STEP 10 작업이 생성된다.
   - 같은 세션은 같은 작업이다: 기존 작업 서비스의 멱등 규칙과 Idempotency-Key `live-final-{id}`(기존 키 형식 `[A-Za-z0-9_-]{8,100}`)를 쓴다.

## 저장 정책

| 저장소 | 저장하는 것 | 저장하지 않는 것 |
|---|---|---|
| PostgreSQL | 세션 메타데이터, 종료 시 잠정 요약(반복 수·관측 범위·프레임 수), 중요 이벤트(생성·Writer 획득/교체·일시정지·재개·종료·만료·동의 철회·확정 분석 요청) | 프레임·좌표·각도 시계열. 프레임마다 INSERT하지 않고 BullMQ 작업도 만들지 않음 |
| Redis | Ticket(SHA-256 키, 30초 TTL), Writer Lease·세대, Snapshot(집계 값·최근 각도) | 좌표, 프레임 목록(List 미사용) |
| 인스턴스 메모리 | 엔진 상태·품질 창(최근 3초)·그래프용 최근 점(최대 120개) | — |

## 결과 단계(UI)

| 단계 | 의미 | 출처 |
|---|---|---|
| PREVIEW | 브라우저 미리보기(STEP 10 화면 각도, 동의 E 없을 때) | 브라우저 |
| PROVISIONAL | 실시간 잠정 결과 | 서버 스트리밍 엔진 |
| FINAL_ANALYSIS_PENDING | 확정 분석 작업 진행 중 | STEP 10 작업 상태 |
| FINAL_ANALYSIS_COMPLETED | 확정 결과(치료사 검토 전) | AnalysisResult |
| THERAPIST_REVIEWED | 검토 이력 있음 | AnalysisResultReview |
| PUBLISHED | 환자에게 공개 | AnalysisResultPublication |

환자는 공개(PUBLISHED)된 확정 결과만 본다(STEP 10 규칙 유지). 잠정 결과와 확정 결과의 반복 수가 다르면 `PROVISIONAL_AND_FINAL_COUNT_DIFFER`를 표시하고, 서로 덮어쓰지 않는다.

## 모듈

| 위치 | 역할 |
|---|---|
| `packages/shared-types/src/live-engine.ts` | 스트리밍 엔진(서버·재생 도구·테스트 공용) |
| `packages/shared-types/src/live-analysis.ts` | 이벤트 계약·REST 모델·런타임 검증 |
| `apps/backend/src/live-analysis/` | Gateway, 세션 서비스(REST·권한·확정 분석), 스트림 런타임, LiveStore, LiveBus, IoAdapter |
| `apps/frontend/src/features/live-analysis/` | Socket Hook, zustand 스토어, 환자 패널, 치료사 화면, 그래프 6종, ADMIN 운영 패널 |
