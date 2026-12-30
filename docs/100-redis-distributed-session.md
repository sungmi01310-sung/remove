# 100. Redis 분산 세션 — 저장소·Writer Lease·Fencing·Redis Adapter

## 저장소 선택

| `LIVE_STORE` | 용도 | 비고 |
|---|---|---|
| `memory` | 단일 인스턴스(로컬 개발·테스트) | 이 개발 PC에는 Redis·Docker가 없다. 기본값(non-production) |
| `redis` | 다중 인스턴스·production | production에서는 강제(env 검증). Redis Adapter·Pub/Sub 회수 버스도 이때만 켬 |

## 세션 소유(Writer 인스턴스가 엔진을 가진다)

- Writer Socket을 가진 인스턴스가 그 세션의 엔진을 메모리에 가진다. 다른 인스턴스는 엔진을 갖지 않는다.
- 결과는 세션 Room으로 보낸다. Redis Adapter가 다른 인스턴스의 구독자에게 전달한다.
- Snapshot(집계 값만)을 Redis에 저장한다. 어느 인스턴스에 연결해도 구독할 때 Snapshot을 받는다.
  - 저장 시점: 1초 간격, 반복 수가 바뀌면 즉시, Writer 변경·종료 시.

## Writer Lease + 세대(Fencing Token)

Redis Lua로 원자 실행한다(memory 구현도 같은 의미).
```
acquire(sid, owner, leaseMs, takeover, floor):
  cur = GET writer:{sid};  g = max(GET gen:{sid}, floor)
  cur == owner → 연장, 세대 유지
  cur 있음 && !takeover → 거부(WRITER_LEASE_HELD)
  그 외 → g+1 저장, owner 저장(PX leaseMs) → 새 세대
renew(sid, owner, gen) : owner·세대가 모두 같을 때만 연장(아니면 Fencing)
release(sid, owner)    : owner가 같을 때만 삭제
```
- owner = `{인스턴스ID}:{socket.id}`. Lease는 10초다. Batch(1/3 주기)·Heartbeat·5초 Sweep에서 연장한다.
- floor = DB의 마지막 세대 − 1이다. Redis 키가 사라져도 세대가 뒤로 가지 않는다(테스트).
- 넘겨받기(takeover)는 같은 기록 생성자의 다른 탭·기기만 할 수 있다(WRITER 역할 검사).
  - 세대가 오르면 `LIVE_WRITER_CHANGED`를 발행한다. 이전 세대 런타임은 다음 중 먼저 오는 시점에 즉시 폐기된다.
    - 버스 수신
    - 연장 실패
  - 이전 Writer의 Batch는 `WRITER_LEASE_REQUIRED/EXPIRED` 또는 `STALE_STREAM_GENERATION`으로 거부된다(테스트 15·16, 다중 인스턴스 M3).
- DB에는 Writer 변경 때만 쓴다: `sessionGeneration`, `status=ACTIVE`, 이벤트 `WRITER_ACQUIRED/CHANGED`.
- 동시 takeover 경쟁에서도 세대가 겹치지 않는다(저장소 계약 테스트).

## 운영 지표(Prometheus, Label에 ID 없음)

| 지표 | 종류 |
|---|---|
| `remove_live_socket_connections{role}` | 현재 연결 수 |
| `remove_live_active_sessions` | 이 인스턴스가 Writer로 처리 중인 세션 수 |
| `remove_live_socket_rejected_total{reason}` | 거부된 연결 수 |
| `remove_live_frames_accepted_total` | 처리한 프레임 수 |
| `remove_live_frames_dropped_total{reason}` | 버린 프레임 수 |
| `remove_live_batches_rejected_total{reason}` | 거부된 Batch 수 |
| `remove_live_duplicate_batches_total` | 중복 Batch 수 |
| `remove_live_sequence_gaps_total` | 누락 Sequence 수 |
| `remove_live_batch_processing_seconds` | Batch 처리 시간(Histogram) |
| `remove_live_revocations_total{reason}` | 권한 회수로 끊은 연결 수 |
| `remove_live_writer_takeovers_total` | Writer 넘겨받기 수 |

ADMIN 화면(시스템 상태)은 응답한 인스턴스의 연결·세션 수와 저장소 종류만 보여 준다. 환자·좌표·임상 값은 없다.

## 다중 인스턴스 검증(CI `live-realtime` 잡, 실제 Redis 7.4)

`test/live/02-multi-instance.live-spec.ts`: 같은 프로세스에 Nest 앱 2개(서로 다른 포트)를 띄우고 공유 Redis를 쓴다.

| 시나리오 | 확인 내용 |
|---|---|
| M1 | A에서 발급한 Ticket을 B에서 사용 → 다시 A에서 쓰면 거부 |
| M2 | A의 Writer 결과를 B의 치료사가 받음(좌표 없음), B의 Snapshot = A 상태 |
| M3 | B에서 takeover → 세대 2, A의 Batch 거부 |
| M4 | A에서 동의 철회 → B의 치료사·Writer 회수, 세션 CONSENT_REVOKED |
| M5 | A에서 로그아웃 → B의 Socket 회수 |
| M6 | A에서 종료 → B 구독자 session-ended, B 런타임 정리 |

로컬에는 Redis가 없어 이 테스트는 skip된다. 결과는 문서 104의 CI 기록을 기준으로 한다.

## 관련 문서

재연결·Backpressure·세션 만료는 [101](101-reconnection-and-backpressure.md)에 정리했다.
