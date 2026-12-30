# 97. WebSocket 이벤트 계약

정의: `packages/shared-types/src/live-analysis.ts`(클라이언트·서버 공용). 네임스페이스 `/live-analysis`, `schemaVersion: '1.0'`.

## 클라이언트 → 서버(모두 ACK 콜백)

| 이벤트 | Payload(허용 필드만) | 성공 ACK `data` |
|---|---|---|
| `live:subscribe` | eventId, liveSessionId, knownStateVersion? | `{role, snapshot}` |
| `live:unsubscribe` | eventId, liveSessionId | `{}` |
| `live:acquire-writer` | eventId, liveSessionId, takeover? | `{sessionGeneration, streamEpoch, leaseExpiresInMs, nextSequenceNumber}` |
| `live:frame-batch` | eventId, liveSessionId, sessionGeneration, streamEpoch, sequenceNumber, sentAt, frames[1..30] | `{acceptedSequence, acceptedFrames, droppedFrames, gapBefore, echoSentAt, serverProcessingMs, pressure}` |
| `live:pause` / `live:resume` | eventId, liveSessionId, sessionGeneration | `{streamEpoch, nextSequenceNumber}` |
| `live:request-snapshot` | eventId, liveSessionId | Snapshot |
| `live:heartbeat` | eventId, clientTime, liveSessionId? | `{echoClientTime, serverStateVersion}` |

프레임: `{frameSequence, captureTimestampMs, frameWidth, frameHeight, landmarks: [x,y,z,visibility,presence][33] | null}`.
`captureTimestampMs`는 브라우저 monotonic 시각(기록 시작 기준)이다. 서버 Wall Clock과 비교하지 않는다.

ACK 형식: `{eventId, status: OK|ACCEPTED|DUPLICATE|REJECTED, errorCode, serverStateVersion, data}`.

## 서버 → 클라이언트

| 이벤트 | 내용 | 대상 |
|---|---|---|
| `live:metrics` | 최근 점(t·segmentId·raw·smoothed·velocity·quality), 상태, 잠정 반복 수, 품질, 드롭 수, 서버 처리 시간 — **좌표 없음** | 세션 Room, 최대 5 Hz |
| `live:feedback` | 피드백 이벤트(유형·심각도·messageCode·occurredAt·expiresAt·근거 Metric) | 세션 Room, 즉시 |
| `live:repetition` | 반복 이벤트(상태·잠정 번호·구간·진폭·관측 비율·사유), `provisional: true` | 세션 Room, 즉시 |
| `live:session-state` | 스트림 상태·세대·stateVersion·사유(WRITER_ACQUIRED, PAUSED, WRITER_DISCONNECTED…) | 세션 Room |
| `live:server-pressure` | 대기열 깊이·드롭 프레임 수 | 세션 Room |
| `live:session-ended` | 종료 상태 | 구독자 |
| `live:access-revoked` | 사유(CONSENT_REVOKED·SESSION_REVOKED·ASSIGNMENT_ENDED…) | 해당 Socket, 이후 연결 종료 |
| `live:error` | 코드(예: WRITER_LEASE_EXPIRED) | 해당 Socket |

## 런타임 검증

타입만으로 네트워크 입력을 믿지 않는다. `validateLive*`가 다음을 거부한다.
- 알 수 없는 필드, 필수 필드 누락
- 잘못된 schemaVersion, eventId 형식(8~64자 `[A-Za-z0-9._:-]`), UUID가 아닌 liveSessionId
- NaN·Infinity: JSON에서 null이 되므로 튜플 검증에서 거부
- 정수가 아닌 sequence, 범위 밖 visibility·presence
- 좌표 |값| > 10, 튜플 길이 ≠ 5, Landmark ≠ 33개, 프레임 0개 또는 31개 이상
- Batch 안의 frameSequence·Timestamp 역전·중복
- 이미지 등 추가 필드
- 거부된 Batch는 Sequence를 소비하지 않는다(테스트 12).

## Sequence·세대·멱등

| 상황 | 처리 |
|---|---|
| `sessionGeneration` ≠ 현재 Writer 세대 | `REJECTED / STALE_STREAM_GENERATION`(이전 Writer·넘겨받기 전 Batch) |
| `streamEpoch` ≠ 현재(재개 전 Batch) | `REJECTED / STALE_STREAM_GENERATION` |
| sequence < 기대값, 또는 최근 eventId 재전송 | `DUPLICATE`(처리하지 않음 — 반복을 두 번 세지 않음, 테스트 13) |
| sequence > 기대값 | 누락 수만 기록(`missingSequenceCount`, ACK `gapBefore`). 누락 프레임을 만들지 않는다. 진행 중 반복은 `INTERRUPTED`, 시작 구간부터 다시 확인(테스트 14) |
| 일시정지 중 | `REJECTED / LIVE_SESSION_NOT_ACTIVE` |
| 재개 | 새 epoch, sequence 1부터(테스트 26) |

## 오류 코드

Socket: `SOCKET_AUTH_REQUIRED`, `SOCKET_TICKET_EXPIRED`, `ORIGIN_NOT_ALLOWED`, `LIVE_SESSION_NOT_FOUND`, `LIVE_SESSION_NOT_ACTIVE`, `LIVE_SESSION_EXPIRED`, `LIVE_MONITORING_CONSENT_REQUIRED`, `LIVE_CONSENT_REVOKED`, `LIVE_ACCESS_REVOKED`, `INVALID_EVENT_PAYLOAD`, `INVALID_FRAME_BATCH`, `STALE_STREAM_GENERATION`, `WRITER_LEASE_REQUIRED`, `WRITER_LEASE_EXPIRED`, `WRITER_LEASE_HELD`, `RATE_LIMIT_EXCEEDED`, `SERVER_PRESSURE`, `LIVE_STORE_UNAVAILABLE`.
(`SOCKET_TICKET_REUSED`·`INVALID_SEQUENCE_NUMBER`·`FINALIZATION_CONFLICT`는 계약에 예약만 해 두었다. 재사용 Ticket은 정보 노출을 막기 위해 `SOCKET_TICKET_EXPIRED`로 응답한다.)

REST(공용 `ERROR_CODES`): `LIVE_ANALYSIS_DISABLED`, `LIVE_SESSION_NOT_ELIGIBLE`, `LIVE_SESSION_NOT_ACTIVE`, `LIVE_STORE_UNAVAILABLE`.


REST API는 [102](102-live-analysis-api.md)에 정리했다.
