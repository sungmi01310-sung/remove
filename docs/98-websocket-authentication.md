# 98. WebSocket 인증·권한·동의·회수

## 인증: 일회용 Socket Ticket

- 기존 인증 구조는 바꾸지 않았다(HttpOnly Cookie JWT + AuthSession + CSRF).
  - Refresh Token·Access Token은 Socket으로 보내지 않는다.
- `POST /api/v1/live-analysis/socket-ticket`의 조건:
  - 로그인 상태, CSRF 검사(전역 Guard), Rate Limit 버킷 `live-socket-ticket`
  - 역할은 PATIENT·THERAPIST만. ADMIN은 403이다.
- Ticket과 Claims:
  - Ticket은 32 byte 난수(base64url 43자)다.
  - 저장소 키는 `remove:live:ticket:{SHA-256(ticket)}`이고 TTL은 30초다(`LIVE_SOCKET_TICKET_TTL_SECONDS`).
  - 값(Claims)은 `{userId, authSessionId, membershipId, organizationId, role, issuedAt}`다.
- 전달: socket.io의 `auth.ticket`으로만 보낸다.
  - URL Query에 `ticket`이 있으면 그 값을 쓰지 않고 거부한다(`SOCKET_AUTH_REQUIRED`).
  - 테스트 04는 Query에 넣었던 Ticket이 소모되지 않았음을 확인한다. 즉 서버가 그 값을 읽지 않았다.
- 사용: Redis는 `GETDEL`로, 메모리 저장소는 조회와 삭제를 한 번에 해서 **원자적으로 1회만** 쓰인다.
  - 만료·재사용·위조 Ticket은 모두 `SOCKET_TICKET_EXPIRED`로 같게 응답한다(구분 정보를 노출하지 않음).
  - 저장소 계약 테스트는 동시에 3번 사용하면 1번만 성공함을 확인한다.
- 연결 시 재검증: Claims로 `SessionService.resolveContext()`를 다시 실행한다. JwtStrategy와 같은 검사다.
  - AuthSession이 폐기·만료되지 않았는지
  - 사용자 상태
  - Membership·기관 일치
- 로그: Ticket·JWT·좌표를 어디에도 기록하지 않는다.
  - 테스트 31은 발급한 Ticket 모두가 서버 로그와 감사 로그에 없음을 확인한다.
  - 프런트엔드는 Ticket을 메모리에서 바로 `auth`에 넘기고 저장하지 않는다.

## 전송·Origin

- WebSocket 전송만 쓴다(`transports: ['websocket']`, `allowUpgrades: false`, EIO3 거부).
  - HTTP Long-Polling을 쓰지 않으므로 다중 인스턴스에 Sticky Session이 필요 없다.
- Origin 허용 목록은 `FRONTEND_URL`(와일드카드 금지)이며 두 단계에서 확인한다.
  1. 어댑터 `allowRequest`(핸드셰이크 전)
  2. Gateway 미들웨어 재확인
  - Origin 헤더가 없는 연결도 거부한다.
- CORS만으로 WebSocket이 보호된다고 가정하지 않는다. 브라우저 밖 클라이언트는 Origin을 위조할 수 있다.
  - 그래서 실제 보호는 Ticket(로그인 세션에서만 발급)과 서버 측 권한 재검증이 맡는다.
- 메시지 크기 상한은 `maxHttpBufferSize = 96 KiB`다. Batch당 최대 30프레임·33 Landmark다.
- **production은 WSS만 허용한다.**
  - 서버: TLS 종단 프록시 뒤에서만 운영한다. ws:// 평문을 외부에 노출하지 않는다.
  - 프런트엔드: production 빌드에서 API 주소가 https가 아니면(localhost 제외) 연결하지 않는다(`INSECURE_TRANSPORT`).
  - 환경 검증: production에서는 `LIVE_STORE=redis`만 허용한다.

## 권한

| 행위 | 허용 조건(모두 서버 DB 기준) |
|---|---|
| 세션 생성 | 진행 중 POSE_CAPTURE 기록의 생성자 본인 + 환자 쓰기 권한(PATIENT 본인 / 담당 THERAPIST) + 동의 CAMERA·AI_PROCESSING·LIVE_REMOTE_ANALYSIS |
| WRITER(좌표 전송) | 세션 생성자 + 현재도 쓰기 권한 + 원격 분석 동의 유지 + Writer Lease |
| MONITOR(결과 구독) | THERAPIST + 활성 담당 관계(`VIEW_CLINICAL`) + LIVE_THERAPIST_MONITORING 동의 |
| 확정 분석 요청 | 담당 THERAPIST(`WRITE_CLINICAL`) + 기존 STEP 10 동의 — 실시간 확인 동의(F)는 필요 없음(STEP 10 경로) |
| ADMIN | Ticket 발급 불가, 임상 실시간 데이터 접근 불가. 운영 지표(`GET /live-analysis/ops/metrics`: 연결·세션 수·저장소 종류)만 |

- Socket Payload에 `role`·`patientId`·`organizationId`가 있어도 권한 판단에 쓰지 않는다.
  - 이런 필드는 알 수 없는 필드이므로 검증 단계에서 `INVALID_EVENT_PAYLOAD`로 거부된다(테스트 11).
- 존재 여부는 숨긴다. 비담당 치료사·다른 환자·다른 기관에는 `LIVE_SESSION_NOT_FOUND`를 돌려준다.
  - 예외: 담당 치료사에게만 동의 부족(`LIVE_MONITORING_CONSENT_REQUIRED`)을 알린다.
- Room은 세션 단위(`live:{id}`)뿐이다. 기관 전체 Room에 임상 결과를 방송하지 않는다.
- 치료사에게 원본 Landmark를 중계하지 않는다(테스트 18·다중 인스턴스 M2·E2E 13b에서 수신 프레임에 `landmarks`가 없음을 확인).

## 동의

- E `LIVE_REMOTE_ANALYSIS`: 이 동의가 없으면 브라우저 미리보기만 동작한다. 좌표를 전송하지 않는다(E2E 13a: Socket 연결 자체가 없음).
- F `LIVE_THERAPIST_MONITORING`: 원격 모니터링은 자동으로 켜지지 않는다. 환자가 F에 동의해야 한다.
- E·F는 운동 동작 분석 화면의 동의 목록에만 표시한다. 다른 화면의 기존 A~D는 바뀌지 않는다.

## 권한 회수(Revocation)

| 사건 | 발행 위치(커밋 후) | 결과 |
|---|---|---|
| 로그아웃 / 세션 종료 / 기관 전환 | AuthService.logout·revokeOwnSession·switchOrganization → `AUTH_SESSION_REVOKED` | 그 AuthSession의 Socket 재검증 → 실패 → `access-revoked(SESSION_REVOKED)` + 연결 종료 |
| 전체 로그아웃 / 비밀번호 변경 | logoutAll·changePassword → `USER_SESSIONS_REVOKED` | 그 사용자의 모든 Socket |
| Membership 비활성 | OrganizationsService.setMembershipStatus → `MEMBERSHIP_CHANGED` | 그 Membership의 Socket |
| 동의 철회 | ConsentsService.revoke → `PATIENT_ACCESS_CHANGED` | E 철회: Writer 종료 + 세션 `CONSENT_REVOKED`. F 철회: 치료사만 종료, Writer는 계속 |
| 담당 종료·교체 | CareAssignmentsService.end/assign(replace) → `PATIENT_ACCESS_CHANGED` | 치료사 모니터 `ASSIGNMENT_ENDED` |

- 신호는 "다시 검증하라"는 뜻일 뿐이다. 받은 인스턴스는 DB에서 현재 권한을 다시 확인하고, 신호 내용을 권한 근거로 쓰지 않는다.
- Redis Pub/Sub은 놓친 메시지를 다시 보내지 않는다. 그래서 백스톱을 둔다.
  - Batch 처리 전 마지막 검증이 2초를 넘었으면 동기 재검증한다.
  - 5초 주기 Sweep에서 모든 Socket을 재검증한다.
- 발행 실패는 원래 작업을 실패시키지 않는다(로그아웃·동의 철회는 항상 성공).
- 테스트:
  - 단일 인스턴스: 21~25
  - 다중 인스턴스(A에서 철회·로그아웃 → B의 Socket 종료): M4·M5
