# 101. 재연결·Backpressure

## 재연결 프로토콜

```mermaid
sequenceDiagram
  participant B as 브라우저(Writer)
  participant H as NestJS HTTP
  participant G as Gateway(인스턴스 X·Y)
  participant R as Redis
  B->>H: POST /live-analysis/socket-ticket (Cookie + CSRF)
  H->>R: SET ticket:{sha256} PX 30000
  H-->>B: { ticket }
  B->>G: WebSocket 연결 auth.ticket
  G->>R: GETDEL ticket:{sha256}
  G->>G: resolveContext(DB) · Origin 확인
  B->>G: live:subscribe → ACK {role, snapshot}
  B->>G: live:acquire-writer → Lua acquire → ACK {세대 g}
  loop 기록 중
    B->>G: live:frame-batch (g, epoch, seq)
    G-->>B: ACK (accepted, gapBefore, serverProcessingMs)
    G-->>B: live:metrics (5 Hz) · feedback · repetition
  end
  Note over B,G: 네트워크 끊김
  G->>R: Snapshot 저장(writerConnected=false) · Lease 해제
  B->>H: 새 Ticket (auth 콜백)
  B->>G: 재연결 → subscribe(Snapshot 복원) → acquire-writer(세대 g+1)
  Note over G: 상태 머신 새로 시작, 잠정 반복 수는 이어서 표시
```

## 재연결 처리

- Socket.IO는 놓친 이벤트를 재전송하지 않는다. Redis Adapter도 재전송하지 않는다. 연결 상태 복구 기능(connectionStateRecovery)은 쓰지 않는다.
- 클라이언트는 재연결마다 다음을 한다.
  1. 새 Ticket을 받는다(`auth` 함수).
  2. `subscribe`해서 Snapshot으로 화면을 복원한다.
  3. Writer라면 `acquire-writer`해서 새 세대를 받는다.
- Writer 연결이 끊기면 서버는 다음을 순서대로 한다.
  1. 마지막 Snapshot을 저장한다(`writerConnected=false`).
  2. Lease를 해제한다.
  3. 런타임을 정리한다.
  4. Room에 `WRITER_DISCONNECTED`를 보낸다.
- 재연결한 Writer는 takeover 없이 새 세대를 받는다. 잠정 반복 수는 이어서 표시하고, 상태 머신은 새로 시작한다(테스트 27).


## Backpressure·Rate Limit

| 계층 | 정책 |
|---|---|
| 브라우저 | 최대 약 15 fps 샘플링, 5프레임 Batch(최대 400 ms 대기), 응답 대기 Batch 최대 4개 — 넘으면 버퍼의 오래된 프레임부터 버리고 개수 표시 |
| 서버 연결당 | Token Bucket 초당 20 Batch(`LIVE_MAX_BATCHES_PER_SECOND`). 넘으면 `RATE_LIMIT_EXCEEDED` + 드롭 카운터(테스트 29). 제어 이벤트는 연결당 초당 20개 |
| 서버 세션 대기열 | 상한 8 Batch(`LIVE_QUEUE_MAX_BATCHES`). 넘으면 가장 오래된 Batch를 `SERVER_PRESSURE`로 버리고(최신 우선) Room에 `live:server-pressure`를 보냄. 버린 Batch는 Sequence 누락으로 처리되어 구간이 끊김(반복 이어 세기 없음) |
| 사용자 연결 수 | Membership당 인스턴스별 4개(`LIVE_MAX_CONNECTIONS_PER_USER`) |
| 메시지 크기 | 96 KiB, Batch 30프레임 |
| Heartbeat | 엔진 ping 10초 간격 / 8초 Timeout, 앱 heartbeat 4초(Lease 연장·RTT 표시) |


## 세션 만료

- `LIVE_SESSION_MAX_SECONDS`(900초)가 지나면 Batch 처리나 Sweep에서 `EXPIRED`로 종료한다.
- 종료 시 잠정 요약을 저장하고 모든 인스턴스에 `LIVE_SESSION_ENDED`를 보낸다.

