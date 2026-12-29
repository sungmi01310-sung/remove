# RE:MOVE STEP 08 개발 결과

실시간 AI 자세 추정(MediaPipe Pose Landmarker)과 관절 좌표 추출·저장. 상세 설계는 문서 45~52를 참고한다.

## 1. 실제 구현 완료 기능

- 브라우저 실시간 추론: `@mediapipe/tasks-vision` 1.5.0 PoseLandmarker(VIDEO 모드). Web Worker 우선, 메인 스레드는 대체 경로. GPU를 먼저 시도하고 실패하면 CPU로 전환하며 사유를 기록. 33개 관절의 normalized·world 좌표와 visibility·presence.
- 카메라: 버튼을 누른 뒤에만 권한 요청, 마이크 미요청, 장치 선택·변경, 권한 거부·장치 없음·사용 중·분리 처리, 늦게 도착한 스트림 정리.
- 프레임 스케줄러(backpressure: 처리 중 도착한 프레임은 버리고 최신 프레임 우선, 중복 프레임 생략, 최대 FPS 제한, 늦은 결과 폐기). 입력·추론·렌더·기록 FPS를 구분해 측정.
- 스켈레톤 오버레이(영상 `object-contain` 영역에 맞춘 좌표 변환, DPR, 거울 표시는 화면에만 적용), 품질 플래그·추적 상태, 촬영 위치 안내, Landmark Inspector(250ms 갱신, normalized/world).
- 동의 4항목 분리(A 카메라 · B AI 처리 · C 좌표 저장 · D 원본 영상 저장은 사용 안 함). 철회하면 즉시 중단.
- 좌표 기록: 세션 API, 기록 FPS 10으로 샘플링, 30프레임 또는 2초 단위 배치, 순차 업로드와 재시도(batchId 멱등), 버퍼 상한, gzip chunk를 Object Storage에, 메타데이터를 PostgreSQL에 저장, 출처는 서버가 `CLIENT_MODEL`로 고정, 성능 값은 `CLIENT_REPORTED`.
- 서버 진단 엔진: FastAPI `PoseEstimationEngine`(IMAGE 모드, CPU)을 STEP 07 Engine Registry에 등록. 모델 체크섬 검증, 기본 비활성. NestJS `POST /dev/ai/pose-estimation`(허가된 테스트 이미지)는 Worker를 거쳐 `server_pose_results`에 저장하며 응답 계약을 검증.
- 모델·WASM 버전 고정, `yarn setup:pose-models`(SHA-256 검증 설치), 화면: 환자 `/patient/analysis/pose`, 치료사 `/therapist/patients/[id]/analysis/pose`, 개발 점검 `/dev/pose`(production 404).

## 2. AI Model 정보

| 항목 | 값 |
|---|---|
| Model Name | `mediapipe-pose-landmarker` (BlazePose GHUM 3D 기반 Pose Landmarker) |
| Model Variant | FULL(기본) · LITE(선택) · HEAVY(manifest만, UI 미노출) |
| Model Checksum | FULL `5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1` / LITE `59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a` |
| Model File Version | `float16/1` |
| SDK Version | `@mediapipe/tasks-vision` 1.5.0 |
| WASM Version | tasks-vision 1.5.0 `vision_wasm_internal.{js,wasm}`(classic Worker용, SHA-256 manifest 고정) |
| GPU/CPU Delegate | GPU를 먼저 시도하고 실패하면 CPU(실측 환경에서 GPU 초기화 성공, CPU 강제도 측정) |
| Python Model Version | `mediapipe` 1.5.0, 같은 `.task` 파일(FULL), IMAGE 모드·CPU(XNNPACK). 실측 평균 22.5 ms / p95 23.3 ms |
| License | Apache-2.0(Lite 모델 카드에서 확인. Full·Heavy 카드는 미확인) |

## 3. 실시간 추론 아키텍처

- Camera: `useCamera`. getUserMedia 요청(video만, 1280×720@30), 실제로 적용된 설정값을 읽는다.
- Frame Scheduler: `requestVideoFrameCallback`(지원하지 않으면 rAF), `FrameScheduler`(busy 상태·중복·최대 FPS·세대 번호로 늦은 결과 폐기), 단조 증가 timestamp.
- Worker: classic Worker(`pose.worker.ts`). ImageBitmap을 transfer하고 GPU는 OffscreenCanvas를 쓴다. 종료하면 `close()` 후 terminate.
- MediaPipe: `landmarker-factory`가 FilesetResolver를 만들고, 모델 fetch와 SHA-256 검증 뒤 `createFromOptions`를 호출한다(GPU 실패 시 CPU).
- Landmark Processing: `toTuples`(33개·유한값 확인, 점수가 없으면 null), `assessQuality`(품질 플래그·추적 상태). 표시용 EMA는 원본 좌표를 바꾸지 않는다.
- Skeleton Renderer: Canvas를 매 프레임 지우고 그린다. 공식 35개 연결선, 낮은 visibility는 흐리게, 미검출이면 그리지 않는다.

## 4. 실제 신체 관절 추출 결과

모든 값은 실제로 실행한 결과다. 입력은 MediaPipe 공식 테스트 이미지 pose.jpg(Apache-2.0)를 1280×720으로 레터박스한 가짜 카메라 영상이다.

- 정상 추출 Landmark 수: **33 / 33**(E2E 02, 화면 "33 / 33"). 미검출 화면(회색)에서는 `NO_POSE`이며 좌표 null, 그리기 0픽셀(E2E).
- 정확도 점검: 공식 기대 좌표(`pose_landmarks.pbtxt`)를 레터박스 좌표로 변환해 비교했고, 33개 관절의 x·y 최대 오차가 **0.03 미만**이었다(E2E 02 통과). 의학적 측정 정확도가 아니라 모델이 정상 실행되는지 확인한 값이다.
- Normalized·World 예시(FULL · Worker · GPU, 1프레임, 원본: `assets/step08/sample-frame-full.json`):

| # | 관절 | normalized [x, y, z, vis, pres] | world [x, y, z] (m, 모델 추정) |
|---|---|---|---|
| 0 | NOSE | [0.4686, 0.4286, -0.1404, 1.000, 1.000] | [-0.1226, -0.5910, -0.1707] |
| 11 | LEFT_SHOULDER | [0.5378, 0.4823, -0.0867, 0.9998, 0.9999] | [0.1706, -0.4951, -0.0881] |
| 12 | RIGHT_SHOULDER | [0.4564, 0.4871, -0.0167, 0.9999, 1.000] | [-0.1600, -0.4962, -0.0500] |
| 23 | LEFT_HIP | [0.5191, 0.7110, -0.0340, 0.9959, 0.9980] | [0.1038, 0.0087, -0.0333] |
| 24 | RIGHT_HIP | [0.4698, 0.7012, 0.0339, 0.9992, 0.9996] | [-0.1044, -0.0089, 0.0339] |
| 27 | LEFT_ANKLE | [0.6685, 0.9209, -0.0187, 0.9906, 0.9585] | [0.6731, 0.4453, -0.0070] |
| 28 | RIGHT_ANKLE | [0.3737, 0.9106, -0.0068, 0.9895, 0.9974] | [-0.4596, 0.4179, 0.0092] |

- Visibility: 위 프레임 33개 관절 모두 ≥ 0.5(최저는 발목 부근 0.98대).
- Pose Quality Flag: 위 프레임은 `[]`(전신 추적 `TRACKING`). 미검출 화면은 `["NO_POSE"]`.

## 5. 생성 및 수정 파일

- 신규:
  - 프론트엔드: `apps/frontend/src/features/pose-estimation/**`(api, constants, engines, workers, services, hooks, utils, components)
  - 페이지 3개(`/patient/analysis/pose`, `/therapist/patients/[id]/analysis/pose`, `/dev/pose`)
  - `apps/frontend/scripts/pose-benchmark.mjs`
  - E2E: `e2e/pose*.ts`, `tests/pose-estimation.test.tsx`
  - 백엔드: `apps/backend/src/pose-sessions/**`, `test/pose/**`, `vitest.config.pose.ts`, migration 2개
  - AI 서버: `apps/ai-server/app/engines/pose_estimation.py`, `pose_landmarks.py`, `tests/test_pose_engine.py`
  - 공유 패키지: `packages/shared-types/src/pose.ts`, `contracts/pose-landmarks.json`, 계약 fixture 6개, `tests/pose-contract.test.ts`
  - 스크립트: `scripts/pose-models.manifest.json`, `scripts/setup-pose-models.mjs`
  - 문서: `docs/45~53`, `docs/assets/step08/*`
- 수정:
  - 백엔드: schema.prisma, env 검증·설정, StorageService(chunk 키), setup-app(이 경로만 JSON 한도 확장), app.module, ConsentsService(철회 시 세션 중단), ai-jobs(POSE_ESTIMATION), Worker(진단 결과 저장·만료 정리), 응답 validator, file-policy(진단 이미지 JPEG), 예외 메시지
  - AI 서버: config, exceptions, base, registry, internal 계약, inference, requirements(mediapipe 1.5.0 추가 — 기존 pin 유지), Dockerfile(libgl1·libglib2.0-0)
  - 공유 enum·계약·스키마, 프론트엔드 nav·치료사 환자 상세 링크·AI 작업 라벨·eslint ignore·playwright 설정, CI 워크플로, `.gitignore`, `.env.example` 3개, 데이터베이스 테스트 기대값(테이블 수·최신 migration)

## 6. 데이터베이스 변경 사항

- `20261231010000_step08_enum_values`: enum 값 추가
  - ConsentType `LANDMARK_DATA_STORAGE`
  - CoordinateSystem `NORMALIZED_AND_WORLD`
  - AIJobType `POSE_ESTIMATION`
  - AuditAction POSE_SESSION_STARTED / COMPLETED / CANCELLED / FAILED, POSE_DATA_VIEWED
- `20261231010100_step08_pose_sessions`:
  - `motion_sessions`를 재사용해 `session_kind=POSE_CAPTURE`와 모델·실행·카운트·임대 필드를 추가했다. 운동 분석 세션만 exercise 필수.
  - `motion_series_artifacts`: 배치 필드 추가, 유니크 (session, sequence)·(session, batchId).
  - 신규 `server_pose_results`.
  - CHECK 제약, `ai_jobs` 대상 규칙 재정의, chunk 추가 가드 트리거, 서버 결과 불변 트리거.
- 기존 데이터·테이블을 삭제하지 않았다. 적용한 migration은 수정하지 않았다. dev·test DB 모두 `migrate deploy`로 적용했고 drift는 없다.

## 7. 구현 API 목록

`POST /pose-sessions` · `GET /pose-sessions/:id` · `POST /pose-sessions/:id/landmark-batches` · `POST /pose-sessions/:id/complete` · `POST /pose-sessions/:id/cancel` · `GET /pose-sessions/:id/chunks/:seq` · `GET /patients/me/pose-sessions` · `GET /patients/:patientId/pose-sessions` · `POST /dev/ai/pose-estimation` · `GET /dev/ai/pose-estimation/:jobId/result` (모두 `/api/v1`, 문서 48)

## 8. 좌표 저장 구조

- Session: `motion_sessions(session_kind=POSE_CAPTURE)`. 상태 RECORDING→COMPLETED/CANCELLED/FAILED(EXPIRED), 임대 120초, 최대 600초, 사용자당 동시 2개.
- Batch: 1부터 연속 번호, batchId 멱등, 내용 SHA-256, 최대 60프레임·1 MiB, 검증 실패 시 400.
- PostgreSQL: `motion_series_artifacts`(키·해시·크기·시간 범위·출처), 세션 카운트·품질 요약·clientStats.
- Object Storage: `organizations/{org}/motion-sessions/{id}/chunks/{seq}-{batchId}-{hash}.json.gz`(gzip 약 2.8배 압축). 객체를 먼저 올리고 DB에 기록하며, DB 기록이 실패하면 객체를 삭제한다.
- Data Provenance: `CLIENT_MODEL`(브라우저 추론, 서버 고정) / `SERVER_MODEL`(서버 진단 결과) / `SYNTHETIC_TEST`. 클라이언트가 출처를 지정하는 요청은 400으로 거부한다.

## 9. 개인정보 및 보안 구현

- Consent: A·B는 카메라, C는 서버 기록에 필요하다. D는 사용하지 않는다. 철회하면 즉시 중단하고 서버도 진행 중 세션을 CANCELLED로 바꾼다. 치료사는 동의를 대신할 수 없다.
- 원본 영상 처리 정책: 영상은 브라우저 안에서만 처리하며 서버 전송·저장은 없다. E2E에서 요청 본문을 검사해 확인했다.
- 환자 소유권: 환자 ID는 서버가 인증 정보로 결정하고, 세션을 만든 Membership만 배치를 보낼 수 있다.
- 기관별 접근 제한: 모든 조회는 organizationId 범위다. 치료사는 활성 담당 환자만, ADMIN은 403이다. 비활성 Membership은 즉시 차단한다. chunk 열람은 감사 로그에 남긴다.
- 세션 종료 및 기록 제한: 최대 시간·유휴 만료·동시 세션 제한·버퍼 상한. 페이지 이탈·로그아웃·기관 전환 시 업로드 중지, 세션 취소, Track 정지, Worker 종료.

## 10. 실제 성능 Benchmark

실측 결과(Ryzen 5 5600, Edge headless, 측정 구간 10초)이며 문서 50에 전체 표가 있다. 기본 경로인 FULL·Worker·GPU 기준:

| 지표 | 값 |
|---|---|
| Input FPS | 30.0 |
| Inference FPS | 23.17 |
| Render FPS | 23.0 |
| Recording FPS | 10(설정값. 저장 샘플링) |
| 평균 추론 시간 | 9.79 ms(중앙값 9.6) |
| p95 추론 시간 | 11.8 ms |
| Frame Drop | 처리 중 버린 프레임 0 / 최대 FPS 제한 69(10초). FULL·Worker·CPU는 128 |
| 모델 로딩 시간 | 다운로드와 SHA-256 53 ms(로컬), 초기화 543 ms, 첫 추론까지 3,623 ms(GPU 준비). CPU는 243 ms |

## 11. 모델 및 실행 구조 비교

실제로 측정한 결과만 적는다.

| 비교 | 결과 |
|---|---|
| LITE vs FULL (Worker·CPU) | 24.72 vs 17.03 추론 FPS, p95 25.9 vs 37.6 ms |
| LITE vs FULL (Worker·GPU) | 22.46 vs 23.17 FPS, 평균 8.27 vs 9.79 ms |
| Worker vs 메인 스레드 (LITE·GPU) | 22.46 vs 11.09 FPS(메인은 최대 15 FPS 제한) |
| GPU vs CPU (FULL·Worker) | 평균 9.79 vs 33.11 ms. 첫 추론 3,623 vs 243 ms |
| 압축 전·후 (30프레임) | JSON 약 204 KB → gzip 약 73 KB(약 2.8배) |
| FULL·메인 스레드·GPU | **측정 실패**(첫 결과가 120초 안에 오지 않음, 원인 미확인) |

## 12. 테스트 결과

| 구분 | Pass | Fail | Skip | Blocked |
|---|---|---|---|---|
| Unit: shared 66 / frontend 113 / backend 212 | 391 | 0 | 3(기존) | — |
| Model Integration: 브라우저 실제 모델(E2E 02·03·nopose 포함) | E2E에 포함 | 0 | — | — |
| Model Integration: Python(실제 모델 2건 포함) | 180 | 0 | 0 | — |
| API Integration: `test:pose` 40, pipeline-db 44 | 84 | 0 | 0 | 저장소는 메모리 테스트 더블(실제 S3는 CI) |
| E2E: pose·pose-nopose | 로컬 6 / **CI 8** | 0 | 로컬 2 | 로컬 05·06(저장소 없음) → CI에서 실제 RustFS로 통과 |
| Regression: rehab 76 / auth 94 / database 48 / backend e2e 15 / lint·typecheck·build·drift | 233 + 정적 검사 통과 | 0 | 0 | backend type-aware lint(tsgolint 차단 → CI) |

- Mock 테스트(카메라·fetch·AI 서버 스텁·메모리 저장소)는 모델 통합 검증으로 계산하지 않았다.
- CI 최종 실행 52503830140: 7개 잡 모두 성공(pose-e2e 8/8, AI Server 실제 모델 테스트 포함).

## 13. 사용자 직접 확인 방법

1. 프로젝트 실행 순서: `corepack yarn install` → `yarn build:shared` → `.env` 준비(DB·Secret, 저장소를 쓰면 `OBJECT_STORAGE_*`) → `yarn db:migrate:deploy` → `yarn dev:backend` / `yarn dev:frontend`
2. 모델 파일 준비: `yarn setup:pose-models`(lite·full 모델, WASM, 공식 테스트 자산을 SHA-256 검증 후 설치. Git에는 포함하지 않음)
3. 로그인: 데모 Seed 계정(예: `patient01.demo@example.test`, 비밀번호는 `.env`의 `SEED_DEMO_PASSWORD`로 Seed한 값)
4. 접속 경로:
   - 환자: `http://localhost:3000/patient/analysis/pose`(메뉴 "실시간 자세 인식")
   - 치료사: 환자 상세 → "실시간 자세 인식"
   - 개발 점검: `/dev/pose`
5. 카메라 사용: 동의 A·B를 켠 뒤 "카메라 시작" 버튼. 브라우저 권한을 허용한다.
6. 실제 좌표 확인: "Landmark Inspector(개발용)" 스위치를 켜면 33개 관절과 normalized/world 좌표가 보인다. 측정 정보 패널에서 실행 경로·Delegate·FPS·추론 시간을 확인한다.
7. 분석 저장 확인: 동의 C를 켠 뒤 "기록 시작"과 "기록 완료"를 누르면 "최근 좌표 기록" 목록에 표시된다. S3 호환 저장소 설정이 필요하며, 없으면 503 안내가 나온다.

## 14. 실제 발견한 문제 및 해결

- 단계별 문제와 해결:
  - Worker 초기화 실패("Cannot use import.meta outside a module"): tasks-vision 로더가 `importScripts`를 사용한다. classic Worker와 non-module WASM으로 바꿔 해결했고, 개발·production 빌드 모두 E2E로 확인했다.
  - 가짜 카메라 NotFoundError: 원본 이미지 높이 667px(홀수)이 원인이다. 1280×720 레터박스로 다시 인코딩하는 global setup으로 해결했다.
  - Nest 기본 JSON 파서가 생략됨: `jsonParser`라는 이름의 미들웨어를 등록하면 Nest가 기본 파서를 건너뛴다. pose 경로 파서를 다른 이름의 함수로 감싸 해결했다.
  - 30프레임 실제 배치 약 204 KB가 기본 JSON 한도(100kb)를 넘음: pose 경로만 `POSE_MAX_BATCH_BYTES`까지 허용했다.
  - React Compiler lint(ref를 렌더 중 접근): 기록 패널을 JSX props로 전달하는 Host 컴포넌트로 바꾸고, ref 동기화는 `useLayoutEffect`로 옮겼다.
  - ESLint가 복사된 WASM 로더(외부 배포물)를 검사함: `public/wasm`·`public/models`를 ignore에 추가했다.
  - 초기화 시간 표시가 0이었다: FilesetResolver는 경로만 정한다. 초기화(createFromOptions)와 다운로드·검증 시간을 분리해 측정했다.
  - uv lock 재생성 시 기존 패키지가 의도치 않게 업그레이드됨: 기존 lock을 입력으로 다시 생성해 추가만 반영했다.
  - E2E 07 실패: 서버 시각이 고정된 E2E에서 같은 환자의 철회·재동의 이력 시각이 같아졌다. 시나리오별로 환자를 분리해 해결했다.
- 로컬 Python mediapipe: 작업 초반에는 import가 애플리케이션 제어로 차단됐지만 이후 재실행에서 로드되어 실제 모델 테스트가 통과했고, 서버 처리 시간도 실측했다(FULL 평균 22.5 ms).
- CI 첫 실행 실패 3건:
  - Linux에서 libEGL 없음: apt로 설치(Dockerfile 포함).
  - DTO 인스턴스 spread lint 경고: 명시적으로 필드를 복사.
  - 동의 상태 조회가 같은 시각의 철회 행을 고르는 문제: GRANTED 행을 우선하도록 ConsentPolicy와 판단을 맞췄다.
- CI E2E 06이 찾은 버그: 기록 중에는 동의 버튼이 비활성화되어 철회할 수 없었다. 철회는 언제든 가능하도록 수정했다.
- 해결하지 않고 차단으로 기록: 로컬 Docker는 WSL 미설치로 사용할 수 없다.

## 15. 알려진 제한사항

- 브라우저 성능 값은 클라이언트가 보고한 값이며 서버가 독립적으로 측정하지 않는다. 다른 장치는 측정하지 않았다(실제 웹캠·모바일 포함).
- 좌표 저장 E2E(05·06)는 로컬에서 실행할 수 없다(S3 저장소 없음, Docker 사용 불가). CI에서는 실제 RustFS로 통과했다.
- FULL·메인 스레드·GPU 벤치마크 실패(원인 미확인). GPU의 첫 추론 지연은 약 3.5초다.
- 업로드 요청 본문은 압축하지 않는다(저장은 gzip). 오프라인 버퍼링은 하지 않는다. 메모리 상한을 넘으면 기록을 자동으로 멈춘다.
- 동의 철회 시 이미 저장된 좌표는 자동 삭제하지 않는다(보존·삭제 정책은 후속). 사용자가 취소한 기록은 삭제한다.
- Full·Heavy 모델 카드의 라이선스는 직접 확인하지 않았다. HEAVY는 UI에 노출하지 않는다.
- 좌표는 기술 데이터다. 체형·자세 분석 지표는 STEP 09 범위이며 이번 단계에서는 계산·표시하지 않는다.
- 실제 의료 서비스 운영에 필요한 법적 요건을 충족한다고 주장하지 않는다.

## 16. 포트폴리오 기술 어필 포인트

- Computer Vision / Pretrained Model Inference: 공개 사전학습 모델(BlazePose GHUM 3D)을 버전·체크섬으로 고정해 브라우저와 서버 양쪽에서 실제로 추론. 공식 기대 좌표로 정상 실행을 검증했다.
- Real-Time Pose Estimation / Browser-Based AI / WASM: tasks-vision WASM·GPU delegate로 브라우저에서 평균 약 10 ms 추론(실측).
- Web Worker / Frame Processing: classic Worker와 ImageBitmap transfer, rVFC 스케줄러와 backpressure로 큐가 쌓이지 않게 하고, 입력·추론·렌더·기록 FPS를 분리해 측정.
- Landmark Time-Series Data: 단조 시간·구간·배치·멱등·순서 보장, gzip chunk와 DB 메타, 품질 요약.
- Privacy-Preserving AI Architecture: 영상은 서버에 보내지 않고, 동의를 4개로 분리하고, 철회하면 즉시 중단, 출처·성능 값의 성격을 명시.
- Model Version Management: manifest 하나를 기준으로 TS·Python·서버 허용 목록이 같은지 테스트하고, 체크섬 불일치 시 실행을 거부.
- Performance Optimization: Worker와 메인 스레드, GPU와 CPU, LITE와 FULL을 실측으로 비교(문서 50).
- AI Model Integration Testing: Mock 테스트와 실제 모델 테스트를 분리. CI에서 실제 모델 테스트가 skip되면 실패하도록 설정.

## 17. STEP 08 완료 상태

**COMPLETED_VERIFIED**

검증한 내용:
- 브라우저와 Python 실제 모델 추론, 좌표 기록 API·DB·동의 흐름을 로컬과 CI에서 실제로 실행해 검증했다.
- 실제 S3 저장소(RustFS)를 쓰는 좌표 기록 E2E는 CI에서 통과했다(최종 CI 7개 잡 성공).

남은 한계(문서 15번 참고):
- 벤치마크 8개 조건 중 1개(FULL·메인 스레드·GPU)는 측정에 실패했다.
- 실제 웹캠·모바일 기기는 검증하지 않았다.

STEP 09(AI 체형·자세 분석 알고리즘)는 사용자 요청 전까지 진행하지 않는다.
