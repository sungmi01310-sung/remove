# RE:MOVE STEP 09 개발 결과

STEP 08 좌표를 입력으로, 직접 설계한 자세 측정 알고리즘·비동기 분석 파이프라인·결과 관리를 구현했다. 세부는 문서 54~62.

## 1. 실제 구현 완료 기능

- **Python 자세 분석 엔진** `PostureAnalysisEngine`(STEP 07 Engine Registry, kind=GEOMETRY_ALGORITHM)
  - 좌표 chunk 읽기(gzip 해제 상한), 좌표계 변환·종횡비 보정, 관절·Metric별 유효성 검사, 시간 품질(중복·Gap·준비/분석 구간)
  - 정면 7개·측면 4개 Metric: NumPy 벡터화로 계산하고, Python 루프 참조 구현과 결과가 같음을 검증
  - 강건 통계(median·IQR·MAD·MAD 이상치 표시, SciPy), 품질 판정, 대표 프레임, 프레임별 시계열
- **비동기 연동**: 담당 치료사 분석 요청(202)부터 결과 저장까지 연결
  - 흐름: 요청 → AIJob + Outbox → BullMQ → Worker → FastAPI(RustFS chunk SHA-256 검증) → 결과 저장
  - 중복 방지·재분석, 실행 직전 재검증, 저장 직전 동의 `FOR SHARE` 재검증
- **결과 관리**: 불변 결과 + 알고리즘·지표 정의·품질 설정 버전과 입력·설정 해시(재현성)
  - 치료사 검토(이력 추가), 환자 공개, 이전 결과 비교(비교 조건·사유 포함)
- **화면**(기존 STEP 08 페이지 확장)
  - 촬영 방향·바라보는 방향 선택, 분석 요청·상태 폴링
  - 결과(Metric 표·품질·근거 시각화·프레임별 그래프·품질 그래프·이력 그래프·비교 표·검토/공개)
- **운영 지표(Prometheus)**, 실측 벤치마크, 문서 54~63

## 2. 직접 개발한 AI 분석 알고리즘

공통 규칙:
- 좌표계는 IMAGE_CARTESIAN 픽셀이다. `x_px = x_n·W`, `y_px = y_n·H`, `Y = −y_px`
- 각도 단위는 °이고 `atan2` 범위는 (−180°, 180]이다.
- 정면 기준 길이는 `ref = ‖S − H‖`(어깨 중심 S, 엉덩이 중심 H)이고, 측면은 같은 쪽 어깨–엉덩이 길이다.
- 기준 길이가 짧은 변의 5%보다 짧으면 측정 불가다.

| 알고리즘 | 공식 | Landmark | 단위 | 부호 | 측정 가능 조건 |
|---|---|---|---|---|---|
| 어깨선 기울기 SHOULDER_TILT_DEG | atan2(L.y−R.y, \|L.x−R.x\|) | 11,12 | ° | + 왼쪽 어깨가 영상상 높음 | 정면, visibility·presence ≥ 0.5, 화면 안, 수평 거리 ≥ 너비 2% |
| 어깨 상대 높이 SHOULDER_HEIGHT_OFFSET_RATIO | (L.y−R.y)/ref | 11,12,23,24 | 비율 | + 왼쪽 높음 | 정면, 기준 길이 충분 |
| 엉덩이 Landmark 선 기울기 HIP_LINE_TILT_DEG | atan2(Lh.y−Rh.y, \|Lh.x−Rh.x\|) | 23,24 | ° | + 왼쪽 높음 | 정면 |
| 엉덩이 상대 높이 HIP_HEIGHT_OFFSET_RATIO | (Lh.y−Rh.y)/ref | 11,12,23,24 | 비율 | + 왼쪽 높음 | 정면 |
| 정면 몸통 기울기 FRONT_TRUNK_LEAN_DEG | V=S−H, atan2(V.x, V.y) | 11,12,23,24 | ° | + 원본 영상 오른쪽 | 정면 |
| 몸통 중심점 상대 이동 TRUNK_LATERAL_OFFSET_RATIO | (S.x−H.x)/ref | 11,12,23,24 | 비율 | + 영상 오른쪽 | 정면 |
| 정면 머리 기울기 HEAD_TILT_2D_DEG | atan2(Le.y−Re.y, \|Le.x−Re.x\|) | 7,8 | ° | + 왼쪽 귀가 높음 | 정면, 두 귀 수평 거리 ≥ 너비 2% |
| 측면 귀–어깨 상대 위치 SIDE_HEAD_SHOULDER_OFFSET_RATIO | sign·(E.x−S.x)/ref | 같은 쪽 7/8·11/12·23/24 | 비율 | + 전방 | 측면 + 바라보는 방향 선택 |
| 측면 귀–어깨 영상 기준 위치 SIDE_HEAD_SHOULDER_IMAGE_OFFSET_RATIO | (E.x−S.x)/ref | 같은 쪽 | 비율 | + 영상 오른쪽 | 측면(방향 불필요) |
| 귀–어깨 선 각도 EAR_SHOULDER_LINE_ANGLE_DEG | V=E−S, atan2(V.y, sign·V.x) | 같은 쪽 7/8·11/12 | ° | 전방 수평 0°, 위 90° | 측면 + 방향 |
| 측면 몸통 기울기 SIDE_TRUNK_LEAN_DEG | V=S−H, atan2(sign·V.x, V.y) | 같은 쪽 | ° | + 전방 | 측면 + 방향 |

- 프레임별 측정값을 계산한 뒤, 분석 구간 유효 프레임의 **중앙값**을 세션 대표값으로 쓴다.
- 엉덩이 Landmark는 골반 뼈가 아니다. 귀–어깨 선은 Craniovertebral Angle이 아니다(C7이 없음). 진단·정상 판정은 하지 않는다.

## 3. 좌표 전처리 구현

- **Normalized → Pixel → Cartesian**(문서 55): 정규화 좌표로 바로 계산하면 각도가 달라진다는 것을 수학 Fixture(45° vs 29.357753°)와 실제 MediaPipe 좌표 양쪽에서 확인했다.
- **Aspect Ratio**: 16:9·4:3·9:16·해상도 변경·Resize·평행 이동·화면 밖 좌표를 테스트했다. 실제 데이터로도 레터박스(브라우저 1280×720)와 원본(1000×667) 측정값 차이가 3° 미만이었다.
- **Body Normalization**: 어깨중심–엉덩이중심(정면) 또는 같은 쪽 어깨–엉덩이(측면) 길이로 나눈다. 백분율은 기준 길이 대비 상대 거리이며 정상률이 아니다.
- **Capture Protocol**: FRONT·LEFT_SIDE·RIGHT_SIDE·UNKNOWN 중 사용자가 선택하고, 측면은 바라보는 방향도 선택한다.
  - 서버는 방향을 가정하지 않는다. UNKNOWN이면 분석하지 않는다.
  - 좌표로 확인할 수 있는 범위에서만 `CAPTURE_PROTOCOL_MISMATCH`를 표시한다.
  - 거울 표시는 측정에 쓰지 않는다(원본 영상 기준). 카메라 Roll은 측정하지 않아 `CAMERA_ROLL_UNVERIFIED`를 표시한다.

## 4. 통계 및 데이터 품질

- **Median·IQR·MAD**: 분위수는 numpy linear(type 7)로 계산한다. MAD는 scale=1이다.
  - Fixture [5.1,5.2,5.2,5.3,18.0] → 중앙값 5.2, 평균 7.76, IQR 0.1, MAD 0.1
- **이상치 관리**: 수정 z(1.4826·MAD) > 3.5인 값을 표시한다. 표본이 10개 미만이거나 MAD=0이면 판정하지 않는다. 원본 값을 보존하고 대표값은 전체 유효 값의 중앙값을 쓴다. 실제 움직임은 제거하지 않고 UNSTABLE로 표시한다.
- **Frame Coverage**: 분석 구간 프레임 중 유효 비율이다. 준비 2초를 제외한 5초 구간을 분석하고, 기록 공백은 보간하지 않는다.
- **Validity**: Metric 상태(AVAILABLE·LIMITED·UNAVAILABLE)와 세션 상태(SUFFICIENT·PARTIAL·INSUFFICIENT_DATA)로 나눈다. 측정 불가는 null이며 0이 아니다.
- **Quality Flags**:
  - Metric: LOW_VISIBILITY, NO_POSE, OUT_OF_FRAME, ZERO_REFERENCE_LENGTH, NARROW_BASELINE, CAPTURE_DIRECTION_UNKNOWN, INSUFFICIENT_SAMPLES, UNSTABLE_MEASUREMENT
  - 세션: CAMERA_ROLL_UNVERIFIED, FRAME_GAP, CAPTURE_PROTOCOL_MISMATCH, WARMUP_NOT_APPLIED 등
  - 모두 기술 기준이며 의료 판정이 아니다.

## 5. FastAPI PostureAnalysisEngine

- **Engine Registry**: `POSTURE_ANALYSIS` → `PostureAnalysisEngine`. 기본 활성(`AI_POSTURE_ANALYSIS_ENABLED`)이고 capabilities에서 available로 보고된다.
- **입력 Schema `PostureAnalysisInput`**: 세션 ID, 촬영 메타데이터, 알고리즘 버전, 좌표 출처, Pose 모델 정보, chunk 참조(bucket·서버 발급 키 패턴·크기·SHA-256·순번)
- **결과 Schema `PostureAnalysisOutput`**: 버전 3종, 해시 2종, provenance(landmarkSource 원본 유지 / analysisSource SERVER_GEOMETRY), quality, metrics(통계), frameSeries, representativeFrame
  - Pydantic → JSON Schema ↔ TS 키 일치(drift 테스트), fixture(유효 2·무효 4)
- **실행 흐름**:
  1. 지원 버전 확인
  2. chunk 다운로드: 기관·세션 키, 크기, SHA-256 검증
  3. gzip 해제(chunk 4 MiB·합계 64 MiB·프레임 6000 상한)
  4. 관절 유효성 → 시간 품질 → 프로토콜 확인 → Metric 계산 → 통계 → 품질 → 대표 프레임
  5. 결과 스키마 검증

## 6. 생성 및 수정 파일

- **신규**
  - AI 서버: `apps/ai-server/app/analysis/posture/{config,registry,frame_analyzer,analyzer}.py`, `app/preprocessing/*`, `app/utils/statistics.py`, `app/schemas/posture.py`, `app/engines/posture_analysis.py`
  - AI 서버 스크립트: `scripts/{benchmark_posture,generate_real_landmark_fixture}.py`
  - AI 서버 테스트: `tests/{posture_fixtures.py, unit/*, integration/*, fixtures/real_pose_landmarks_full.json}`
  - 백엔드: `apps/backend/src/posture-results/*`, migration 2개, `test/pose/03-posture-analysis.pose-spec.ts`, `test/pipeline/04-posture-pipeline.pipeline-spec.ts`
  - 프론트엔드 화면: `apps/frontend/src/features/pose-estimation/{api/posture.api.ts, constants/posture-labels.ts}`, `components/{posture-results-panel,posture-evidence,posture-analysis-request}.tsx`
  - 프론트엔드 테스트: `tests/posture.test.tsx`
  - 공유 계약: `packages/shared-types/src/posture.ts`, fixture 6개
  - 문서: 54~63, `docs/assets/step09/*`
- **수정**
  - AI 서버: geometry(STEP 07 함수 유지 + 확장), config·metrics·inference·storage·base·registry·internal 계약, requirements(scipy 추가 — 기존 pin 유지)
  - 백엔드: schema.prisma, ai-jobs(POSTURE_ANALYSIS), worker(입력·재검증·저장), 응답 검증, pose-sessions(촬영 프로토콜·chunk SHA-256), 예외 메시지, app.module·setup-app
  - 프론트엔드: 기록 패널(촬영 방향), 기록 화면(분석 요청·결과 패널)
  - 공유·문서·설정: enums·api-response·analysis-contract·pose, CI, README, `.env.example`
  - 기존 테스트 기대값 갱신(삭제·완화 없음): STEP 07 "미구현 유형" 테스트를 GAIT_ANALYSIS로, DB 테이블 수·최신 migration, capabilities·registry 기대값

## 7. DB 및 Migration 결과

- **`20261231020000_step09_enum_values`**: audit_action에 POSTURE_RESULT_REVIEWED·PUBLISHED 추가
- **`20261231020100_step09_posture_analysis`**:
  - `motion_sessions`: capture_view·facing_direction·capture_protocol_version·camera_mirrored + CHECK
  - `analysis_results`: motion_session_id(FK)·버전 3종·capture_view·quality_status·input_manifest_hash·configuration_hash·details + posture CHECK
  - engine_kind에 GEOMETRY_ALGORITHM 추가(모델명 금지 CHECK 확장)
  - 신규 `analysis_result_reviews`·`analysis_result_publications`(수정·삭제 차단 트리거)
  - ai_jobs: POSTURE_ANALYSIS 대상 = assessment 또는 motion_session
- dev·test DB 모두 `migrate deploy`로 적용했고 drift는 없다. 기존 데이터·적용된 migration은 바꾸지 않았다. 결과 불변 트리거(STEP 07)도 유지된다.

## 8. 실제 분석 API

- `POST /analysis/jobs`(POSTURE_ANALYSIS)
- `GET /analysis/jobs/:id`
- `GET /patients/:patientId/posture-results`
- `GET /patients/me/posture-results`
- `GET /posture-results/:id`
- `POST /posture-results/:id/review`
- `POST /posture-results/:id/publish`
- `GET /posture-results/compare`
- `POST /pose-sessions` 확장(captureView·facingDirection)

모두 `/api/v1`이며 상세는 문서 59에 있다.

## 9. 분석 세션 및 Worker 연동

- **작업 생성**: 세션 COMPLETED·chunk 있음·촬영 방향 지정을 확인한다. 같은 버전의 작업이 이미 있으면 그 작업을 반환하고, `reanalyze`면 새 작업을 만든다. 진행 중 작업이 있으면 409를 반환한다.
- **Worker**:
  1. 실행 직전 재검증(동의·담당·세션·chunk)
  2. `postureInput` 생성(서버가 결정, gzip SHA-256)
  3. 응답 계약 검증
  4. 저장 트랜잭션에서 동의 `FOR SHARE` 재확인, 결과 세션·출처 일치 확인
  5. 결과 저장
- **CI 실측**(실제 PostgreSQL·Redis·FastAPI·RustFS, `15-inference-pipeline-e2e-timings.json`): 80프레임 작업의 대기 143~201 ms, 생성→완료 176~350 ms, AI 서버 실행 20~103 ms(첫 작업은 워밍업 포함)

## 10. 환자 권한 및 동의 관리

- 분석에는 CAMERA·AI_PROCESSING·LANDMARK_DATA_STORAGE 동의가 필요하다. 생성·실행 직전·저장 직전 세 시점에 검증한다.
- 환자 ID는 서버가 세션에서 결정한다. 요청의 patientId가 세션과 다르면 404다.
- 담당 치료사만 요청·검토·공개할 수 있다. 비담당·다른 기관은 404, 환자·관리자 역할은 403이다.
- 관리자는 측정 결과를 볼 수 없다. 결과 API는 403, 작업 결과 API는 404이며 작업 상태만 볼 수 있다.
- 동의가 철회되면 대기 작업은 실행 전에 차단된다(CI 실제 E2E Scenario 04). 실행 중 철회는 저장 직전 차단된다(통합 테스트).
- 이미 저장된 좌표의 보존·삭제는 별도 정책이다(제한사항).

## 11. 치료사 검토 및 환자 공개

- 검토(REVIEWED/REJECTED, 메모)는 이력으로 추가만 된다. 알고리즘 출력은 바뀌지 않으며 임상적 유효성 인증이 아니다.
- 공개는 최근 검토가 REVIEWED일 때만 가능하고(그 외 409), 멱등이다.
- 환자는 공개된 본인 결과만 볼 수 있다. 감사 로그(POSTURE_RESULT_REVIEWED/PUBLISHED, AI_RESULT_VIEWED)를 남긴다.
- CI 브라우저 E2E Scenario 08에서 치료사 검토 → 공개 → 환자 조회를 실제로 확인했다.

## 12. 실제 분석 결과 예시

| 구분 | 입력 | 결과 |
|---|---|---|
| 합성 좌표(수학 Fixture) | 왼쪽 어깨 +20 px, 수평 거리 200 px, 80프레임(10 FPS) | 어깨 기울기 5.710593137° = atan2(20,200), AVAILABLE, 유효 51/51, 세션 SUFFICIENT_DATA(CI 실제 파이프라인 Scenario 01) |
| 실제 MediaPipe 좌표(Python, 정지 이미지) | 공식 테스트 이미지 pose.jpg 1000×667 | 어깨 2.1646°, 엉덩이 −5.9394°, 몸통 1.5125°, 어깨 상대 높이 2.46%, 머리 기울기 측정 불가(고개를 돌려 두 귀 간격 < 2%) |
| 실제 브라우저 추론 → 실제 Python 분석(CI Scenario 08) | 같은 이미지를 가짜 카메라로, headless Chromium(GPU 없음)에서 실시간 추론 | 기록 12프레임(실제 기록 1.4 FPS) → 분석 구간 유효 8프레임 → 각 Metric LIMITED(유효 표본 부족). 어깨 2.8°, 엉덩이 −6.6°, 몸통 1.4°, 머리 측정 불가(`10-posture-analysis-result.png`) |

정지 이미지에서 나온 값이며 시간에 따른 독립 측정이 아니다. 실제 사람의 자세 상태를 뜻하지 않는다.

## 13. 수학적 알고리즘 검증

| 항목 | 예상 | 실제 계산 | 절대 오차 | 허용 오차 | 결과 |
|---|---|---|---|---|---|
| 어깨 기울기 | 5.710593° | 5.710593137° | < 1e−9 | 1e−9 | 통과 |
| 정면 몸통 기울기 | 5.710593° | 5.710593° | < 1e−5 | 1e−5 | 통과 |
| 엉덩이 기울기 | atan2(10,100)=5.710593° | 일치 | < 1e−9 | 1e−9 | 통과 |
| 측면 귀–어깨 선 | atan2(90,30)=71.565051° | 일치 | < 1e−9 | 1e−9 | 통과 |
| 측면 몸통 | atan2(20,250)=4.573921° | 일치 | < 1e−9 | 1e−9 | 통과 |
| 영상 4° 회전 | +4.0° | 4.0° | < 1e−6 | 1e−6 | 통과 |
| 종횡비(1280×720) | 29.357753° | 일치 | < 1e−6 | 1e−6 | 통과 |
| 실제 좌표 → 손계산 | 좌표로 계산한 값 | 일치 | < 1e−9 | 1e−9 | 통과 |

의료적 측정 정확도가 아니라 공식 구현의 정확성 검증이다(문서 61).

## 14. 성능 Benchmark

로컬 측정(Ryzen 5 5600, 중앙값, 문서 62):

| 프레임 | 해제+파싱 | 전처리 | Metric(벡터화) | Metric(루프) | 통계 집계 | 엔진 전체 |
|---|---|---|---|---|---|---|
| 30 | 3.46 ms | 0.13 ms | 0.34 ms | 4.66 ms | 4.51 ms | 9.13 ms |
| 50 | 5.78 | 0.16 | 0.47 | 7.81 | 4.31 | 11.87 |
| 100 | 11.76 | 0.25 | 0.79 | 16.17 | 4.39 | 18.76 |
| 300 | 35.65 | 0.60 | 2.07 | 47.74 | 4.34 | 46.24 |

- **벡터화 비교(실측)**: Metric 단계에서 루프 대비 13.5~23배 빨랐고 결과는 같다. 엔진 전체 병목은 JSON 파싱과 SciPy 통계 호출이다.
- **Queue 대기·End-to-End**(CI 실제 인프라, 80프레임): 대기 143~201 ms, 생성→완료 176~350 ms, Python 분석 20~21 ms(워밍업 이후), Worker 전체 처리 28~31 ms
- **MediaPipe 추론**(STEP 08)과 STEP 09 계산은 별개다. 저장 좌표 분석은 모델을 다시 실행하지 않는다.

## 15. 테스트 결과

| 구분 | Pass | Fail | Skip | Blocked |
|---|---|---|---|---|
| Unit: Python 자세 70 + 기존, 백엔드 단위 212(+응답 검증 10), 프론트엔드 116, 공유 81 | 전부 | 0 | 백엔드 3(기존) | — |
| Integration: Python 엔진 9(Fake S3), 백엔드 test:pose 60(자세 19 포함), pipeline-db 44, rehab 76, auth 94, database 48, backend e2e 15 | 전부 | 0 | 0 | — |
| Actual AI Model Integration: 실제 MediaPipe 좌표 5(로컬 실제 실행 포함), CI AI Server 실제 모델 | 전부 | 0 | 0 | — |
| E2E: 실제 파이프라인 7(Scenario 01·01b·02~06), 브라우저 pose 9(08 포함) + nopose | CI 통과 | 0 | 로컬 3 | 로컬(Docker·저장소 없음) → CI |
| Regression: typecheck·lint·prisma validate/format·drift·production build·STEP 05~08 suites | 통과 | 0 | — | 백엔드 type-aware lint는 로컬 실행 차단 → CI |

- Mock(테스트 더블)은 실제 AI·인프라 검증으로 세지 않았다.
- CI 첫 실행(52515058763)에서 Backend 잡이 prisma format 검사로 실패했고, 포맷을 수정한 뒤 다시 실행했다. 실제 인프라 잡(pipeline-e2e·pose-e2e)은 첫 실행에서 통과했다.

## 16. 실제 발견한 문제 및 해결

- **재분석 요청이 500**: 세션당 진행 중 작업을 하나로 제한하는 기존 DB 부분 유니크 인덱스와 충돌했다. 사전 확인 후 409(ANALYSIS_IN_PROGRESS)를 반환하도록 했다.
- **평가 기반 POSTURE_ANALYSIS가 막힘**: 좌표 저장 동의 요구와 posture 블록 필수 규칙이 STEP 07의 평가 기반 경로까지 막았다. 둘 다 좌표 세션 기반 작업에만 적용하도록 바꿨다.
- **실제 이미지의 머리 기울기 측정 불가**: 인물이 고개를 돌려 두 귀가 거의 겹쳤다. 0이 아니라 측정 불가로 판정하는 것이 맞아, 테스트 가정을 고쳤다.
- **chunk 체크섬 의미**: 기존에는 정규화 JSON 해시를 저장했다. AI 서버가 내려받은 바이트를 검증할 수 있도록 gzip 바이트 SHA-256으로 바꿨다(STEP 08 이전 기록은 분석 불가 — 촬영 방향도 없음).
- **ADMIN 결과 조회 응답 정리**: 역할 거부는 403, 관계 없음은 404로 STEP 05~08 규칙과 일관되게 문서화했다.
- **CI Prisma format 검사 실패**: 스키마를 수정한 뒤 `prisma format`을 다시 실행해 해결했다.
- **STEP 08 잠재 버그(CI에서 발견)**: CI의 느린 headless 추론에서 2초 간격으로 확정된 **프레임 1개 배치**의 샘플링 주기를 0으로 저장했다. 이 값이 기존 DB CHECK(sample_rate > 0)에 걸려 배치 저장이 500으로 실패했다(실행에 따라 간헐적).
  - 수정: 단일 프레임이면 세션의 목표 기록 FPS(명목값)를 기록하고, 실측 값은 하한 0.01 Hz를 둔다.
  - 회귀 테스트를 추가했다(test:pose 60개).
- **CI headless 추론 FPS**: 1.4 FPS로 낮아 유효 프레임이 부족했고, 결과가 LIMITED로 표시됐다. 품질 판정이 정상적으로 작동한 실측 사례다.

## 17. 사용자 직접 확인 방법

1. **설치·실행**: `corepack yarn install` → `yarn build:shared` → `.env` 준비 → `yarn db:migrate:deploy` → `yarn setup:pose-models`
2. **필요 서비스 실행**: backend·worker·frontend, Redis·RustFS·FastAPI(Docker compose 또는 직접 실행)
3. **환자 동의**: 데모 환자로 로그인 → 실시간 자세 인식 → A·B·C 동의
4. **기록**: 담당 치료사로 로그인 → 환자 상세 → 실시간 자세 인식
   - 촬영 방향 선택(정면 등) → 카메라 시작 → 기록 시작 → 8초 이상 → 기록 완료
5. **분석**: 최근 좌표 기록에서 '자세 분석 요청' → 상태가 '완료'로 바뀜 → 자세 측정 결과에서 표·그래프·근거 시각화 확인
6. **검토·공개**: '검토 완료' → '환자에게 공개' → 환자 계정에서 결과 확인
7. **알고리즘 단독 확인**: `cd apps/ai-server; python -m pytest tests/unit tests/integration`, `python scripts/benchmark_posture.py`

## 18. 알려진 제한사항

- **측정 자체**: 영상 2D 투영 기반이다. 카메라 높이·거리·Roll·렌즈 원근에 영향을 받으며 Roll은 보정하지 않는다(`CAMERA_ROLL_UNVERIFIED`). 의료기기 측정이나 임상 지표와 같지 않다.
- **검증 범위**: 반복 측정 변동성(측정 오차)과 실제 웹캠 시계열 안정성은 검증하지 않았다. 실제 모델 좌표는 정지 이미지뿐이다. 작은 변화는 의미 있는 변화로 해석하지 않는다.
- **촬영 방향**: 사용자 선택을 완전히 검증할 수 없다(일부 불일치만 표시). 기존 STEP 08 기록은 촬영 방향이 없어 분석 대상이 아니다.
- **공개·보존**: 공개 취소는 없다. 동의 철회 후 이미 저장된 좌표·결과의 보존·삭제 정책은 후속 작업이다.
- **입력 크기**: 프레임당 프레임 시계열은 최대 600점으로 줄여 저장한다(`downsampled` 표시). JSON 파싱이 순수 Python이라 큰 입력에서 병목이다.
- **CI 화면 캡처 조건**: CI headless 환경(GPU 없음)이라 추론 FPS가 낮아 해당 결과가 LIMITED다.
- **문서용 자료**: `docs/assets/step09`에는 실제로 만든 자료만 있다. 01·10·11·12 화면(측정 근거·프레임 그래프·품질 그래프 포함), 14 테스트 출력, 15 파이프라인 시간, 16 벤치마크다.
  - 측면 촬영 화면(02)은 허가된 측면 테스트 영상이 없어 만들지 않았다.
  - 개별 지표 화면(03~09)은 결과 화면(10) 안에 포함돼 있다.
  - 이력 비교 화면(13)은 비교 대상이 2개 이상 필요해 CI 캡처에 없다. 비교 기능 자체는 API·통합 테스트로 검증했다.
- **법적 요건**: 실제 의료 서비스 운영에 필요한 법적 요건을 충족한다고 주장하지 않는다.

## 19. 포트폴리오 기술 어필 포인트

- **Computer Vision 기반 실제 자세 분석**: MediaPipe 좌표를 입력으로 측정 Metric 11종을 직접 설계·구현했다.
- **Geometry·Vector Mathematics**: atan2·부호 있는 각도·사영·기준 길이 정규화를 구현하고, 해부학적 좌우와 영상 좌우를 분리했다.
- **Coordinate Normalization**: 종횡비 보정의 필요성을 실제 데이터로 입증했고, 레터박스 불변성을 교차 검증했다(브라우저 GPU vs Python CPU).
- **Robust Statistics**: median·IQR·MAD·MAD 이상치 표시를 쓰되, 실제 움직임은 보존했다.
- **Time-Series Processing**: 중복·역행·Gap 처리를 하고 보간은 하지 않았다. 준비·분석 구간을 나눴다.
- **NumPy Vectorization**: 루프 참조 구현과 동일함을 검증했고, Metric 단계에서 13.5~23배 빨랐다(실측). 병목이 JSON 파싱과 통계 호출이라는 것도 측정했다.
- **AI Result Quality Validation**: Metric·세션 품질 상태와 사유를 붙였고, 측정 불가는 null로 둔다. 서버 응답 계약 검증과 점수 필드 거부를 넣었다.
- **Model / Algorithm Versioning**: 알고리즘·지표 정의·품질 설정 버전과 입력 manifest·설정 해시를 저장하고, 재분석 시 이전 결과를 보존한다.
- **Asynchronous Analysis Pipeline**: Outbox·BullMQ·Worker·FastAPI·RustFS로 구성했다. 실행 직전·저장 직전 재검증으로 경쟁 조건(동의 철회)을 막는다.
- **Reproducible Measurement**: 같은 입력과 버전이면 같은 결과가 나온다(CI 재분석에서 Metric 완전 일치).
- **실제 데이터 기반 검증**: 실제 인프라 E2E와 실제 브라우저→실제 Python E2E를 통과했고, 실측 벤치마크를 기록했다.

## 20. STEP 09 완료 상태

**COMPLETED_PARTIALLY_VERIFIED**

- **구현·검증한 것**: 알고리즘·파이프라인·검토·공개·비교 구현 완료. 수학 검증, 실제 MediaPipe 좌표 검증, 실제 인프라 E2E(Scenario 01~06), 브라우저 E2E는 CI에서 통과했다.
- **검증하지 못한 것**
  - 측면 촬영의 실제 영상 검증(허가된 측면 테스트 자료 없음 — 측면 Metric은 수학 Fixture·통합 테스트로만 검증)
  - 실제 웹캠 시계열의 측정 안정성
  - 이력 비교 화면 캡처
  - 로컬 Docker 기반 인프라 실행(CI로 대체)

STEP 10(운동 반복 횟수·동작 구간·관절 가동 범위)은 요청 시 진행한다.
