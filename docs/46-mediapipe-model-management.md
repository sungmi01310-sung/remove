# 46. MediaPipe 모델·WASM 관리 (STEP 08)

## 1. 고정 버전

| 자산 | 버전 | SHA-256 | 크기 |
|---|---|---|---|
| `@mediapipe/tasks-vision` (npm) | 1.5.0 | — | — |
| `mediapipe` (Python) | 1.5.0 | — | — |
| pose_landmarker_lite.task | float16/1 | `59929e1d…690d574a` | 5,777,746 B |
| pose_landmarker_full.task | float16/1 | `5134a3aa…839011b1` | 9,398,198 B |
| pose_landmarker_heavy.task | float16/1 | `64437af8…aad31fcbc7b` | 30,664,242 B |
| vision_wasm_internal.js / .wasm | 1.5.0 | manifest 참조 | — |

- 기준 파일: `scripts/pose-models.manifest.json` (URL·SHA-256·크기·라이선스·fixture).
- 같은 값을 `packages/shared-types/src/pose.ts`(서버 허용 목록), `apps/frontend/.../pose-config.ts`, `apps/ai-server/app/engines/pose_landmarks.py`가 사용하며 **세 곳 모두 테스트로 manifest와 일치 여부를 검증**한다(shared·frontend·Python).
- 모델: BlazePose GHUM 3D 기반 Pose Landmarker. 라이선스: Apache-2.0(Hugging Face litert-community Lite 모델 카드에서 확인. Full·Heavy 카드는 별도로 확인하지 않음 — 미확인으로 표기).

## 2. 설치

```bash
yarn setup:pose-models                       # lite,full + WASM + 공식 테스트 자산
yarn setup:pose-models --variants full,lite,heavy
yarn setup:pose-models --no-wasm             # node_modules 없이(Python CI)
yarn setup:pose-models --no-fixtures
```

- 공식 경로(storage.googleapis.com/mediapipe-models)에서 받아 **SHA-256이 다르면 설치하지 않는다**(`.part` 임시 파일 → 검증 후 rename).
- WASM은 설치된 npm 패키지에서 복사하며 체크섬이 manifest와 다르면 중단한다(버전 불일치 탐지).
- 설치 위치(모두 `.gitignore`): `apps/frontend/public/models/pose`, `apps/frontend/public/wasm/mediapipe`, `apps/ai-server/models/pose`, `apps/ai-server/tests/fixtures/pose`, `apps/frontend/e2e/fixtures/pose`.
- **대용량 파일은 Git에 커밋하지 않는다.** Docker 이미지에도 넣지 않고 `AI_POSE_MODEL_DIR`로 마운트한다.

## 3. 런타임 검증

- 브라우저: `fetch` → `crypto.subtle.digest('SHA-256')` → 고정값 비교. 404 → `MODEL_NOT_FOUND`, 불일치 → `MODEL_CHECKSUM_MISMATCH`, 네트워크 → `MODEL_FETCH_FAILED`. 오류 시 추론하지 않고 화면에 오류를 표시한다(E2E 03에서 손상 파일·404를 주입해 확인).
- 서버(NestJS): 세션 생성 시 클라이언트가 보고한 모델 이름·버전·SDK·체크섬이 허용 목록과 다르면 `422 POSE_MODEL_UNVERIFIED`.
- AI 서버: `health_check`에서 파일 존재·SHA-256·`mediapipe` import 가능 여부 확인 → `MODEL_NOT_FOUND`/`MODEL_CHECKSUM_MISMATCH`/`MEDIAPIPE_UNAVAILABLE`/`DISABLED_BY_CONFIG`. 로드 직전 다시 해시 확인.
- Worker 응답 검증: POSE_ESTIMATION 결과의 체크섬이 허용 목록과 다르면 저장하지 않고 작업 실패.

## 4. 테스트 자산(허가된 입력)

| 파일 | 출처 | 라이선스 | SHA-256 |
|---|---|---|---|
| pose.jpg (1000×667, 해변 요가 자세 1인) | google-ai-edge/mediapipe `mediapipe/tasks/testdata/vision` | Apache-2.0 | `c8a830ed…934ed62b` |
| pose_landmarks.pbtxt (공식 기대 좌표) | 같은 저장소 | Apache-2.0 | `69c79cdf…2ca5527` |

- 실제 환자 데이터가 아니다. Git에 커밋하지 않고 setup 스크립트로 받는다(문서 스크린샷은 이 공개 테스트 이미지를 입력으로 한 화면).
- E2E 가짜 카메라: Chromium은 짝수 해상도 MJPEG만 허용(원본 667px 높이는 NotFoundError) → global setup이 1280×720 레터박스로 재인코딩해 60프레임 MJPEG 생성(`e2e/pose-camera-fixture.ts`).
