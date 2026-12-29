# 47. Pose 좌표 데이터 계약 (schema 1.0)

## 1. 관절

- 33개, 인덱스 0~32, 이름은 MediaPipe 공식 순서(`packages/shared-types/contracts/pose-landmarks.json`). 연결선 35쌍(`POSE_CONNECTIONS`).
- TS(`POSE_LANDMARK_NAMES`)·Python(`POSE_LANDMARK_NAMES`)이 같은 JSON과 일치하는지 테스트한다.

## 2. 좌표 튜플

`[x, y, z, visibility, presence]`

| 필드 | 의미 |
|---|---|
| normalized x, y | 영상 기준 정규화 좌표(0~1 밖도 그대로 유지 — 잘라내지 않고 OUT_OF_FRAME 플래그) |
| normalized z | 엉덩이 중심 기준 상대 깊이(모델 추정) |
| world x, y, z | 모델이 추정한 3D 좌표(미터 단위 추정값, 실측 아님) |
| visibility, presence | 모델 점수 0~1. SDK가 주지 않으면 `null`(임의 기본값 금지) |

## 3. 프레임 (`PoseFrameRecord`)

`frameIndex`(증가), `relativeTimeMs`(기록 시작 기준, 증가), `sourceMediaTimeMs`, `inferenceDurationMs`, `frameWidth`, `frameHeight`, `detectedPoseCount`(0|1), `normalized`(33 또는 null), `world`(33 또는 null), `qualityFlags`.

- 미검출: `detectedPoseCount=0`, 좌표 `null`, `NO_POSE` 필수(이전 좌표로 채우지 않음).
- 카메라 전환으로 추론 시계가 초기화돼도 기록 패널이 시간을 이어 붙여 단조 증가를 유지하고 `segmentIndex`를 올린다.

## 4. 배치 (`LandmarkBatchRequest`)

`schemaVersion '1.0'`, `batchId`(UUID, 재전송 멱등), `sequenceNumber`(1부터 연속), `segmentIndex`, `firstTimestampMs`/`lastTimestampMs`(실제 첫·마지막 프레임과 일치), `frameCount`, `frames`.

서버 검증(`landmark-batch.validator.ts`): 정의 외 필드 거부, 유한값·범위(정규화 ±10, world ±10, 점수 0~1), 33×5, 시간·인덱스 엄격 증가, 최대 프레임 수(60), 최대 바이트(1 MiB), 세션 최대 시간, 단일 인물 모드. 정규화 직렬화 SHA-256을 `payloadHash`로 저장.

## 5. 저장 형식

- Object Storage 키: `organizations/{org}/motion-sessions/{sessionId}/chunks/{seq6}-{batchId}-{hash12}.json.gz`
- DB `motion_series_artifacts`: sequence·batchId·payloadHash·segment·시간 범위·byteSize(gzip)·rawByteSize·inferenceSource. 유니크 (session, sequence), (session, batchId).
- 출처(`inference_source`): `CLIENT_MODEL`(브라우저 추론, 서버 고정) / `SERVER_MODEL`(서버 모델 실제 추론) / `SYNTHETIC_TEST`.

## 6. 서버 진단 결과 (`PoseEstimationOutput`, FastAPI → NestJS)

`inferenceSource 'SERVER_MODEL'`, 모델 이름·변형·파일 버전·체크섬·SDK, 프레임 크기, `detectedPoseCount`, `normalized`/`world`(33 또는 null), `qualityFlags`(정의된 값만), `inferenceDurationMs`. JSON Schema는 Pydantic에서 생성(`export_contract_schema.py`)하고 TS 키 일치·fixture(유효 2·무효 4)를 양쪽에서 검증한다. 저장: `server_pose_results`(수정 불가 트리거, 미검출이면 좌표 null CHECK).
