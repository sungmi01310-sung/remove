# 48. Pose 좌표 기록 세션 API (STEP 08)

모든 API: HttpOnly Cookie 인증, 변경 요청은 `X-CSRF-Token`, 역할 `PATIENT`·`THERAPIST`만(ADMIN 403). 환자 리소스의 없음·권한 없음은 404로 구분하지 않으며 거부는 `ACCESS_DENIED` 감사 로그에 남는다.

| Method | Path | 설명 |
|---|---|---|
| POST | `/api/v1/pose-sessions` | 기록 시작(201). 환자는 본인(`patientId` 생략), 치료사는 담당 환자 `patientId` 필수 |
| GET | `/api/v1/pose-sessions/:id` | 상세(메타데이터·CLIENT_REPORTED 성능) |
| POST | `/api/v1/pose-sessions/:id/landmark-batches` | 좌표 배치 저장(200). 같은 batchId·같은 내용 → `replayed:true` |
| POST | `/api/v1/pose-sessions/:id/complete` | 완료. `lastSequenceNumber`가 서버 값과 같아야 함 |
| POST | `/api/v1/pose-sessions/:id/cancel` | 취소. 저장된 chunk 삭제(DB는 deletedAt, 객체 삭제 best-effort) |
| GET | `/api/v1/pose-sessions/:id/chunks/:seq` | 저장된 배치 원본(서버 경유, 해시 재검증, `POSE_DATA_VIEWED` 감사) |
| GET | `/api/v1/patients/me/pose-sessions` | 내 기록 목록(PATIENT) |
| GET | `/api/v1/patients/:patientId/pose-sessions` | 담당 환자 기록 목록(THERAPIST) |
| POST | `/api/v1/dev/ai/pose-estimation` | 서버 MediaPipe 진단 작업(202, ADMIN·THERAPIST, `AI_POSE_ENGINE_ENABLED` 비운영 환경 전용) |
| GET | `/api/v1/dev/ai/pose-estimation/:jobId/result` | 서버 진단 결과(33 좌표·모델 정보) |

## 생성 규칙

1. `POSE_RECORDING_ENABLED` 꺼짐 → 404 `FEATURE_DISABLED`
2. 모델 이름·파일 버전·SDK·체크섬이 허용 목록과 다르면 422 `POSE_MODEL_UNVERIFIED`
3. 저장소 미설정 → 503 `STORAGE_UNAVAILABLE`
4. 트랜잭션: 환자 행·담당 관계 `FOR SHARE` 재검증(ACTIVE 환자) → 동의 3종(CAMERA·AI_PROCESSING·LANDMARK_DATA_STORAGE) 확인(403 `CONSENT_REQUIRED`) → 사용자별 advisory lock 후 동시 진행 세션 수 제한(409 `POSE_SESSION_LIMIT`, 기본 2)
5. `inferenceSource=CLIENT_MODEL` 고정, `expiresAt = now + 유휴 제한(120초)`, 감사 `POSE_SESSION_STARTED`
6. `clientRequestId` 멱등: 같은 사용자·같은 환자면 기존 세션 반환

## 배치 규칙

- 형식 오류 400 `POSE_BATCH_INVALID`(필드·사유 포함), 크기 초과 400.
- 세션을 만든 Membership만 전송 가능(다른 사용자·담당 치료사도 404).
- 같은 batchId 다른 내용 / 같은 순번 다른 batchId → 409 `POSE_BATCH_CONFLICT`. 순번 건너뜀 → 409 `POSE_BATCH_OUT_OF_ORDER`(`expected_n`).
- 진행 중 아님·임대 만료·최대 시간 초과 → 409 `POSE_SESSION_NOT_ACTIVE`.
- gzip 객체를 먼저 올리고 DB 트랜잭션(세션 `FOR UPDATE`, 권한·동의 재검증)에서 메타데이터 기록. DB 실패 시 객체 삭제. DB 트리거 `remove_pose_chunk_guard`가 종료된 세션의 chunk 추가를 최종 차단.
- 성공 시 저장 프레임 수·품질 요약 누적, 임대 연장.

## 종료·정리

- 완료: 누락 배치가 있거나 배치가 0개면 409 `POSE_BATCHES_INCOMPLETE`. `clientStats`는 `provenance: CLIENT_REPORTED`로 저장. 재호출 멱등.
- 동의 철회(CAMERA·AI_PROCESSING·LANDMARK_DATA_STORAGE): 같은 트랜잭션에서 진행 중 세션 `CANCELLED(CONSENT_REVOKED)`. 저장된 좌표는 자동 삭제하지 않음(보존 정책 별도).
- Worker 정리 작업: 임대가 지난 세션 → `FAILED(EXPIRED)`.
- 비활성 Membership은 모든 요청에서 인증 단계에서 차단(통합 테스트로 확인).

## 환경 변수

`POSE_RECORDING_ENABLED`(true), `POSE_MAX_SESSION_SECONDS`(600), `POSE_MAX_BATCH_FRAMES`(60), `POSE_MAX_BATCH_BYTES`(1 MiB — 이 경로만 Express JSON 한도 확장, 다른 API는 기본 100kb 유지), `POSE_MAX_ACTIVE_SESSIONS_PER_USER`(2), `POSE_SESSION_IDLE_TIMEOUT_SECONDS`(120), `AI_POSE_ENGINE_ENABLED`(false, production true 거부).
