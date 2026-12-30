# RE:MOVE STEP 10 개발 결과

> 상태: **COMPLETED_PARTIALLY_VERIFIED** — 기능은 모두 실제 코드로 구현했고 로컬 테스트를 통과했다. 실제 인프라 E2E(파이프라인 05·브라우저 09)는 CI에서만 실행할 수 있으며(로컬 Docker/WSL 없음), 실제 반복 동작 영상·Ground truth 검증은 데이터가 없어 미수행(UNVERIFIED).

## 1. 실제 구현 완료 기능

- 서버 엔진 `exercise-motion-analysis`(GEOMETRY_ALGORITHM): 관절 각도 → 시계열 전처리 → 평활 → 각속도·범위 → 상태 머신 반복 인식·분할 → 템포·일관성 → 기준 동작 DTW → 품질 상태
- 백엔드: MOTION_ANALYSIS 작업(중복 방지·409·재분석), 분석 정의·기준 동작 버전 관리, 결과·시계열(RustFS) 저장, 검토·공개·비교, 감사 기록
- 프론트엔드: 운동 촬영 화면(환자·치료사), 운동·측면·촬영 방향 선택, 측정 관절 Skeleton 강조, 임시 각도 미리보기(TS), 분석 요청·폴링, 결과 그래프 A~F·반복 목록·DTW 표·한계·비교·검토/공개, 메뉴·환자 상세 링크
- 검증: TS/Python parity, 시나리오 01~14, 평활 비교, 실제 MediaPipe 정지 좌표, 파이프라인 E2E 05, 브라우저 E2E 09/09a, 벤치마크

## 2. 관절 각도 알고리즘

`atan2(|u×v|, u·v)` 내부각, 종횡비 보정 픽셀(x·W, −y·H), 짧은 벡터(0.02·min(W,H))·저가시성·화면 밖·미검출 사유. 팔꿈치·무릎 = 180 − 내부각, 팔 들기 = 내부각. → [66](66-joint-angle-algorithm.md)

## 3. 좌표계·측정 종류

`IMAGE_CARTESIAN_PX`, `PROJECTED_2D_ANGLE`. 거울 표시는 측정에 사용하지 않음. 촬영 방향은 좌표로 일부만 확인 가능(항상 한계로 표시).

## 4. 시계열 처리

실제 타임스탬프, 중복·역전 제외, 구간 분리(FRAME_GAP·CAPTURE_SEGMENT_CHANGED·FRAME_SIZE_CHANGED·OBSERVATION_GAP), 250ms 이하 결측만 선형 보간(관찰 비율 제외), 외삽 금지. → [67](67-motion-time-series-processing.md)

## 5. 평활 비교

Median·EMA(α = 1 − e^(−Δt/τ))·Savitzky-Golay(재표본). 기본 SG는 가우시안 잡음에서 오차 최소. **EMA는 9개 잡음 조건 모두 원본보다 나쁨(lag), SG는 스파이크 3조건에서 MAE 증가** — 결과에 그대로 기록. → [71](71-exercise-algorithm-evaluation.md)

## 6. 각속도·움직임 범위

ω = Δθ/Δt(°/s), 구간 경계를 넘지 않음, Raw/Smoothed 분리. 관찰 범위·p05~p95 강건 범위, 계산 불가는 null + 사유.

## 7. 상태 머신

UNINITIALIZED / READY / MOVING_UP / TOP_REACHED / MOVING_DOWN / COMPLETED / INTERRUPTED, Hysteresis(진입≠이탈), Dwell(실제 관측 시간, 보간 프레임 제외). → [68](68-repetition-state-machine.md)

## 8. 반복 분할·템포·일관성

COMPLETED / PARTIAL / INTERRUPTED / REJECTED_BY_ANALYSIS_RULE, 겹침 없음 불변식, 횟수 0과 판정 불가(null) 구분. 템포·일관성은 STEP 09 강건 통계 재사용(점수 없음).

## 9. DTW

NumPy 직접 구현, Sakoe-Chiba 0.25, 반대각선 벡터화, raw·경로 정규화 거리(단위 없음), 0~100 점수 없음. → [69](69-reference-motion-and-dtw.md)

## 10. 기준 동작 버전 관리

SYNTHETIC / CONSENTED_DEMO / THERAPIST_APPROVED, 불변 버전·폐기, 서버 계산 SHA-256 체크섬, 호환성 검사(REFERENCE_INCOMPATIBLE), 없으면 COMPARISON_NOT_AVAILABLE.

## 11. 품질 상태

VALID / LIMITED / INSUFFICIENT_DATA / UNSUPPORTED_PROTOCOL / NOT_ANALYZABLE. 기술 기준이며 의료 판정 아님. 값을 0으로 채우지 않음.

## 12. FastAPI 엔진

Engine Registry `exercise-motion-analysis`, chunk SHA-256 검증, 정의 스냅샷 해시·기준 체크섬 재확인, 결정적 출력(실행 시간 필드 제외), Pydantic 계약 + JSON Schema(교차 언어 Fixture).

## 13. DB·Migration

`20270101010000_step10_enum_values`, `…010100_step10_exercise_motion_analysis`(정의·기준 테이블, 세션 측면, 결과 메타·시계열 참조, CHECK 재정의 — 삭제 없음), `…010200_step10_reference_retired_audit`. dev·test DB 적용, `db:drift` 차이 없음.

## 14. API

카탈로그·정의·기준·결과(목록/상세/반복/시계열/비교)·검토·공개. → [70](70-exercise-analysis-api.md)

## 15. Worker·파이프라인

AIJob + Outbox → BullMQ → Worker(실행 직전 동의·기준 폐기·정의 재검증) → FastAPI → 계약 검증 → 시계열 업로드 → 트랜잭션 저장(실패 시 업로드 정리). 출처는 CLIENT_MODEL 유지(SERVER_MODEL 변경 응답은 저장 거부).

## 16. 프론트엔드

- 페이지: `/patient/analysis/exercise`, `/therapist/patients/[id]/analysis/exercise` (기존 `PoseCaptureReal`에 `mode="exercise"` — 동의·카메라·기록 재사용)
- `exercise-setup`(카탈로그 기반 선택), `exercise-live-angle`(임시·저장 안 함), Skeleton 강조(`highlight` 옵션), `exercise-analysis-request`(폴링), `exercise-results-panel` + `exercise-charts`(그래프 A~F, 기존 ChartFrame·팔레트·표로 보기 재사용)
- 화면: [assets/step10/step10-00-exercise-live-angle-patient.png](assets/step10/step10-00-exercise-live-angle-patient.png) (로컬 Playwright, 실제 모델 + 공식 테스트 이미지 가짜 카메라 — 측정 관절 주황 강조, 임시 각도 98°)

## 17. 권한·동의

치료사만 분석 요청·검토·공개, 환자는 공개 결과만. 비담당·다른 기관 404, 역할 403. 카메라·AI 처리·좌표 저장 동의 필요, 대기·분석 중 철회 시 결과 저장 안 함. 원본 영상 미전송(동의 D 비활성 유지).

## 18. 검토·공개·비교

검토 이력 추가(결과 불변), REVIEWED 후 공개(아니면 409), 비교는 delta = 현재 − 이전 + COMPARABLE/LIMITED/NOT_COMPARABLE 사유, 의료적 해석 없음.

## 19. 생성·수정 파일

- 커밋 `1d9ebcc`(다른 PC): AI 엔진·스키마·백엔드 모듈·Migration·Seed·shared-types·pose-spec 04
- 이번 작업
  - AI 서버: `scripts/export_angle_parity_fixture.py`, `scripts/evaluate_smoothing.py`, `scripts/benchmark_exercise.py`, `tests/unit/test_exercise_angle_parity.py`, `tests/unit/test_exercise_prompt_scenarios.py`, `tests/integration/test_exercise_real_static_landmarks.py`, (문서 참조 수정) `tests/exercise_fixtures.py`, `tests/unit/test_exercise_repetitions.py`
  - shared: `contracts/fixtures/exercise-angle-parity.json`
  - 백엔드: `test/pipeline/05-exercise-pipeline.pipeline-spec.ts`
  - 프론트엔드: `api/exercise.api.ts`, `constants/exercise-labels.ts`, `utils/joint-angle.ts`, `components/exercise-{setup,live-angle,analysis-request,results-panel,charts}.tsx`, 페이지 2개, (수정) `pose-capture-real`·`pose-recording-panel`·`pose-routes`·`pose-workbench`·`use-pose-estimation`·`skeleton-renderer`·`nav-config`·`patient-detail-real`, `tests/exercise.test.tsx`, `e2e/pose.spec.ts`(09·09a)
  - CI: `exercise-pipeline-timings` 아티팩트 업로드
  - 문서 64~73, `docs/assets/step10/*`, README

## 20. 테스트 결과(로컬, 2026-12-30)

| 대상 | 결과 |
|---|---|
| AI 서버 pytest | **399 passed** (STEP 10 시작 시 383) · ruff check/format 통과 · 계약 Schema·Fixture 최신 |
| 백엔드 unit | 242 passed / 3 skipped · test:pose 82 · test:pipeline-db 44 · typecheck · oxlint 통과 |
| shared-types | 155 passed |
| 프론트엔드 | vitest **126 passed**(+10 STEP 10) · typecheck · eslint(--max-warnings=0) · build 통과 |
| Pose E2E(로컬 Edge, 실제 모델) | 7 passed / 4 skipped(05·06 저장소 필요, 08·09 파이프라인 필요 — CI 전용) |
| 파이프라인 E2E 05 · 브라우저 09 | **로컬 미실행**(Redis·RustFS 없음) — CI에서 실행 |

기존 테스트를 삭제하거나 단언을 약화하지 않았다.

## 21. 요구 시나리오 01~14

모두 자동 테스트로 매핑. 표는 [71](71-exercise-algorithm-evaluation.md#요구-시나리오-0114).

## 22. 실제 MediaPipe 검증

- ✅ 공식 테스트 이미지(정지 1장) 좌표 → 엔진: 각도 = 직접 계산(왼 97.60°, 오른 103.15°), 반복 0회
- ✅ 브라우저 실제 모델 → 임시 각도 98° 표시(서버 값과 반올림 일치)
- ❌ UNVERIFIED: 실제 반복 동작 영상(라이선스·동의 확보 영상 없음). 정지 이미지를 복제해 움직임처럼 꾸미지 않음
- ❌ UNVERIFIED: Ground truth 대비 각도 MAE·반복 Precision/Recall/F1(라벨 데이터 없음)

## 23. 성능 벤치마크

엔진 전체 100/300/1000/6000프레임: 5.3 / 7.2 / 16.6 / 77.7 ms(중앙값). 각도 벡터화 4.5~19.6×. DTW 600×540: 29 ms(루프 108 ms), **50×45에서는 벡터화가 더 느림(1.28 vs 0.79 ms)**. 병목은 gzip+JSON 파싱(6000프레임 833 ms). → [72](72-exercise-performance-benchmark.md)

## 24. 실제 발견한 문제 및 해결

| 문제 | 해결 |
|---|---|
| STEP 10 커밋(1d9ebcc)에는 화면·parity·실제 인프라 E2E·벤치마크·문서가 없었음 | 이번 작업으로 구현 |
| 백엔드 STEP 10 테스트는 AI 서버를 스텁으로 대체 — 실제 BullMQ→FastAPI 경로 미검증 | 파이프라인 E2E 05 추가(CI) |
| 테스트 docstring이 존재하지 않는 `test_real_pose_motion`을 참조 | 실제 정지 좌표 테스트를 만들고 참조 수정 |
| DTW 정규화 거리를 처음에 °로 표시 | 거리는 featureScale로 나눈 단위 없는 값 → 화면·문서 수정 |
| 로컬 E2E가 오래된 빌드(STEP 10 이전)로 실행되어 카탈로그 404 | 백엔드·프론트엔드 재빌드 후 재실행(7 passed) |
| 반복 판정 사유 코드(REP_TOO_SHORT 등)가 화면 문구에 없음 | 라벨 추가(모르는 코드는 숨기지 않고 원문 표시) |

## 25. 사용자 직접 확인 방법

1. `yarn db:seed`(데모 운동 분석 정의·합성 기준 포함) 후 백엔드·Worker·FastAPI·프론트 실행
2. 환자 로그인 → 「운동 동작 분석」 → 동의 A·B(·C) → 운동·측정 쪽 선택 → 카메라 시작 → 주황 관절·임시 각도 확인 → 기록
3. 담당 치료사 → 환자 상세 「운동 동작 분석」 → 기록 목록 「동작 분석 요청」 → 완료 후 그래프·반복 목록·DTW 확인 → 검토 완료 → 공개
4. 환자 화면에서 공개 결과 확인

## 26. 알려진 제한사항

- 2D 투영 각도(원근·카메라 각도·가림 영향), 각도계 값 아님, 촬영 방향 완전 검증 불가
- 반복 인식 기준은 데모 엔지니어링 설정(임상 근거 없음)
- 실제 동작 영상·Ground truth 검증 없음(22절)
- 합성 기준 동작은 기술 시연용(정상·목표 동작 아님)
- DTW 벡터화는 짧은 시퀀스에서 이득 없음, 좌표 파싱이 병목
- 브라우저 임시 각도는 초당 4회 갱신, 저장·반복 계수에 사용하지 않음

## 27. 포트폴리오 기술 어필 포인트

- 동일 식을 Python(서버)·TypeScript(브라우저)로 구현하고 90사례 교차 언어 Fixture로 1e-9 일치 검증
- Hysteresis + 실제 시간 Dwell 상태 머신, 구간 분리·제한적 보간으로 불규칙 FPS·공백·촬영 변경에 강건
- DTW를 라이브러리 없이 NumPy 반대각선 벡터화로 구현하고, 루프 대비 측정 결과(짧은 길이에서 느린 경우 포함)를 그대로 공개
- 개선되지 않는 평활 결과까지 기록한 재현 가능한 평가
- 결과 불변·검토/공개 이력 분리·정의/기준 버전·체크섬으로 재현성과 감사 가능성 확보

## 28. STEP 10 완료 상태

**COMPLETED_PARTIALLY_VERIFIED**

- 구현: 완료(엔진·백엔드·DB·프론트·테스트·문서)
- 로컬 검증: 완료(20절)
- CI 실제 인프라 E2E(파이프라인 05·브라우저 09): 푸시 후 확인 필요
- 실제 동작 영상·Ground truth: UNVERIFIED(데이터 없음)
- STEP 11은 진행하지 않음
