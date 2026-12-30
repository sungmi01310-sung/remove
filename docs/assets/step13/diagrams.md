# STEP 13 다이어그램(설계 자료 — Mermaid 원본)

> 이 파일의 그림은 **구현된 구조를 설명하는 설계 다이어그램**이다(측정 결과 아님).
> 실제 실행 결과는 `charts/`(실측·재생 그래프), `load/`(측정 JSON), `replay/`(재생 결과), `screenshots/`(CI 브라우저 E2E)에 있다.

## 1. 전체 실시간 AI 아키텍처

```mermaid
flowchart LR
  subgraph Browser[환자 브라우저]
    Cam[카메라] --> MP[MediaPipe Web Worker]
    MP --> Prev[Local Preview<br/>STEP 10 TS 각도]
    MP --> Rec[STEP 08 기록<br/>HTTP 배치]
    MP --> Buf[Bounded Buffer<br/>≤15fps · 5프레임 · 대기 ≤4]
  end
  Buf -->|WebSocket auth.ticket| GW[NestJS Gateway /live-analysis]
  GW --> RT[세션 런타임<br/>TS Streaming Engine]
  RT -->|live:metrics 5Hz · feedback · repetition| Room((Room live:id))
  Room --> PatientUI[환자 실시간 패널]
  Room -->|Redis Adapter| TherapistUI[치료사 실시간 확인<br/>Metric만]
  GW <--> Redis[(Redis<br/>Ticket · Lease · 세대 · Snapshot · Pub/Sub)]
  Rec --> PG[(PostgreSQL)]
  GW -->|세션·중요 이벤트·잠정 요약| PG
  Stop[기록 종료] --> Final[STEP 10 MOTION_ANALYSIS<br/>Outbox → BullMQ → FastAPI]
  Final --> PG
```

## 2. WebSocket 이벤트 Sequence

```mermaid
sequenceDiagram
  participant P as 환자 브라우저
  participant G as Gateway
  participant E as 런타임(엔진)
  participant T as 치료사 브라우저
  P->>G: live:subscribe
  G-->>P: ACK {role: WRITER, snapshot}
  T->>G: live:subscribe
  G-->>T: ACK {role: MONITOR, snapshot}
  P->>G: live:acquire-writer
  G-->>P: ACK {세대 1, epoch 1, seq 1}
  loop 초당 ~3 Batch
    P->>G: live:frame-batch(seq n)
    G->>E: 세대·epoch·seq 확인 → 증분 처리
    G-->>P: ACK ACCEPTED (gapBefore, serverProcessingMs)
    E-->>P: live:metrics / live:feedback / live:repetition
    E-->>T: (같은 Room) 좌표 없는 Metric
  end
  P->>G: (HTTP) stop
  G-->>P: live:session-ended
  G-->>T: live:session-ended
```

## 3. Socket 인증

```mermaid
sequenceDiagram
  participant B as 브라우저
  participant A as NestJS HTTP(Cookie JWT + CSRF)
  participant R as LiveStore
  participant G as Gateway
  participant D as PostgreSQL
  B->>A: POST /live-analysis/socket-ticket
  A->>D: JwtStrategy.resolveContext(세션·Membership)
  A->>R: SET remove:live:ticket:{sha256(t)} = claims, PX 30000
  A-->>B: { ticket t } (응답 외 기록 없음)
  B->>G: WebSocket (Origin 허용 목록) auth.ticket = t
  G->>G: Query에 ticket 있으면 거부
  G->>R: GETDEL ticket:{sha256(t)} (1회만)
  G->>D: resolveContext(claims) — 폐기·만료·기관 전환 확인
  G-->>B: connect 또는 connect_error(code)
```

## 4. Redis 다중 인스턴스

```mermaid
flowchart TB
  subgraph X[인스턴스 A]
    WA[Writer Socket] --> RTA[런타임 세대 g]
  end
  subgraph Y[인스턴스 B]
    MB[치료사 Socket]
    WB[새 Writer Socket takeover]
  end
  RTA -- emit to Room --> AD[(Redis Adapter)] --> MB
  WB -- Lua acquire takeover --> L[(writer:id · gen:id)]
  L -- 세대 g+1 --> WB
  WB -- LIVE_WRITER_CHANGED --> PS[(Pub/Sub remove:live:control)] --> X
  X -- 세대 g < g+1 → 런타임 폐기(Fencing) --> RTA
```

## 5. 권한 철회 처리

```mermaid
sequenceDiagram
  participant U as 환자(HTTP)
  participant C as ConsentsService
  participant D as PostgreSQL
  participant P as Pub/Sub
  participant G as 각 인스턴스 Gateway
  U->>C: POST consents/LIVE_REMOTE_ANALYSIS/revoke
  C->>D: 트랜잭션: 동의 REVOKED + 감사
  C->>P: PATIENT_ACCESS_CHANGED (커밋 후, 실패해도 철회는 성공)
  P->>G: 신호
  G->>D: 해당 환자 구독 Socket 재검증(신호 내용은 근거로 쓰지 않음)
  G-->>U: live:access-revoked(CONSENT_REVOKED) → 연결 종료
  G->>D: 세션 CONSENT_REVOKED + 잠정 요약
  Note over G: 백스톱: Batch 전 2초 · Sweep 5초 주기 재검증
```
