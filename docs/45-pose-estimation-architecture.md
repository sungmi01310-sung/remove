# 45. 실시간 Pose Estimation 아키텍처 (STEP 08)

## 1. 목표와 범위

- 브라우저에서 **실제 MediaPipe Pose Landmarker**(`@mediapipe/tasks-vision` 1.5.0)로 카메라 영상의 33개 관절 좌표를 실시간 추론한다.
- 원본 카메라 영상은 서버로 보내지 않는다. 좌표 저장에 동의한 경우에만 **좌표 배치(JSON)** 를 NestJS로 보내 Object Storage(gzip)와 DB 메타데이터에 저장한다.
- 서버(FastAPI)에는 같은 모델의 **IMAGE 모드 진단 엔진**(POSE_ESTIMATION)을 STEP 07 Engine Registry에 등록한다. 허가된 테스트 이미지 전용이며 실시간 경로가 아니다.
- 계산하지 않은 지표(체형 점수·균형·보행 위험·운동 정확도·회복률)는 표시하지 않는다. 좌표는 기술 데이터이며 진단이 아니다.

## 2. 구성도

```text
[브라우저]
 getUserMedia(video only, 버튼 클릭 후) ─▶ <video>
   │ requestVideoFrameCallback (fallback rAF)
   ▼
 FrameScheduler ── busy/중복/최대FPS → 버림(backpressure, 최신 프레임 우선)
   │ ImageBitmap(transfer)
   ▼
 Web Worker(classic) ─ PoseLandmarker(VIDEO, GPU→CPU fallback)   ※ Worker 불가 시 메인 스레드 엔진
   │ {landmarks, worldLandmarks}
   ▼
 toTuples + assessQuality(품질 플래그) ─▶ Canvas 오버레이(object-contain 정렬·거울 표시)
   │                                 └▶ Landmark Inspector(250ms 갱신)
   ▼ (좌표 저장 동의 + 기록 중일 때만)
 LandmarkCollector(기록 FPS 10, 30프레임/2초 배치, 대기 5배치 상한)
   ▼
 LandmarkUploader(순차·재시도·batchId 멱등) ── POST /api/v1/pose-sessions/:id/landmark-batches
                                              │
[NestJS] PoseSessionsService ── 검증(구조·숫자·시간) → sha256 → gzip → S3(RustFS) putObject
                               └ DB 트랜잭션: motion_series_artifacts(메타) + motion_sessions(카운트·품질 요약·임대 연장)

[Worker 프로세스] Maintenance: 임대 만료 세션 → FAILED(EXPIRED)
[FastAPI] PoseEstimationEngine(IMAGE, CPU) ◀ BullMQ POSE_ESTIMATION 작업(DIAGNOSTIC_TEST 이미지) ─▶ server_pose_results
```

## 3. 주요 결정

| 항목 | 결정 | 이유 |
|---|---|---|
| 추론 위치 | 브라우저(클라이언트) | 원본 영상 미전송, 지연 최소화, 서버 GPU 불필요 |
| 실행 경로 | Web Worker 우선, 실패 시 메인 스레드 | UI 스레드 보호. 실측: Worker 22~25 FPS vs 메인 11~12 FPS(메인 최대 15 FPS 제한) |
| Worker 형식 | classic Worker + non-module WASM 로더 | tasks-vision 로더가 `importScripts`를 사용(module Worker에서 실패 확인) |
| Delegate | GPU 1회 시도 → 실패 시 CPU, 사유 기록 | 장치별 차이. 실패 사유를 화면·세션에 남김 |
| 모델 파일 | 자체 서버(`/models/pose`)에서 제공 + SHA-256 검증 | 외부 CDN 의존·변조 방지. 불일치 시 오류(합성 좌표 없음) |
| 저장 | Object Storage chunk(gzip JSON) + DB 메타 | 대량 좌표를 DB 행으로 넣지 않음. gzip 2.8배 압축(실측) |
| 요청 단위 | 배치(최대 30프레임/2초) | 프레임마다 HTTP 요청·BullMQ 작업을 만들지 않음 |
| 출처 | 서버가 `CLIENT_MODEL` 고정 | 클라이언트가 SERVER_MODEL을 지정할 수 없음 |
| 성능 값 | `clientStats.provenance = CLIENT_REPORTED` | 서버가 독립 측정한 값이 아님을 명시 |

## 4. 코드 위치

- 프론트엔드: `apps/frontend/src/features/pose-estimation/` (engines·workers·services·hooks·components·utils)
- 화면: `/patient/analysis/pose`, `/therapist/patients/[id]/analysis/pose`, 개발용 `/dev/pose`(production 404)
- 백엔드: `apps/backend/src/pose-sessions/`, 서버 진단 작업 `ai-jobs`(POSE_ESTIMATION), 응답 검증 `integrations/ai/analysis-response.validator.ts`
- AI 서버: `apps/ai-server/app/engines/pose_estimation.py`, `pose_landmarks.py`
- 공유 계약: `packages/shared-types/src/pose.ts`, `contracts/pose-landmarks.json`, `contracts/ai-contract.schema.json`(PoseEstimationOutput)
