# RE:MOVE STEP 12 개발 결과

> 보행 분석 결과는 단일 카메라 영상 좌표로 추정한 관찰값이다. 진단·낙상 위험·정상 판정·점수·처방을 하지 않는다.
> 정량 평가 수치는 모두 **Synthetic** 데이터(수학 모델)에서 나온 값이며, 실제 사람 보행 정확도가 아니다(미검증).

## 1. 실제 구현 완료 기능

- **보행 분석 엔진:** FastAPI `GAIT_ANALYSIS`(`gait-analysis`, GEOMETRY_ALGORITHM, 학습 모델 아님). STEP 08 저장 좌표만 쓰고 MediaPipe를 다시 실행하지 않는다.
- **좌표 처리:** 촬영 프로토콜 확인, 하체 좌표 변환(신체 상대·진행 방향 부호·torsoScale), Timestamp 검증, 관측률 게이트(실제 관측 FPS ≥ 12).
- **구간·방향:** 관측 구간 분리, 진행 방향 검증(Theil–Sen·창 속도 일관성·방향 전환), 보행 구간 검출.
- **Signal:** 제한 보간·10 ms 격자·Savitzky-Golay, 필터 비교(Median·EMA·SG·Butterworth zero-phase), Autocorrelation·FFT(Harmonic 보정).
- **이벤트:** IC/FO Proxy 후보(find_peaks, 방법 A~D), 후보 검증(속도 부호·관측 근거·경계·보행 구간), 발별 상태 머신.
- **보행 Metric:** Step Count·Step Time·Stride Time·Gait Cycle(COMPLETE·PARTIAL·INTERRUPTED·LIMITED)·Cadence·Stance/Swing Proxy.
- **각도·Waveform·비교:** 관절 각도 주기 통계, 101점 시간 정규화, 좌우 DTW, Symmetry Index, 변동성(CV), Metric Registry, Metric별 품질 관리.
- **평가 도구:** Synthetic 보행 생성기, Ground Truth Annotation 형식·평가 지표, 방법 비교 실험, 성능 벤치마크, 로컬 영상 실제 MediaPipe 추출 도구.
- **서비스:**
  - NestJS: 보행 프로토콜 세션, GAIT_ANALYSIS 작업, Worker 검증·저장, 결과 API(이벤트·주기·Waveform·시계열·검토·공개·비교).
  - 저장: Migration 3개, RustFS 시계열.
- **Frontend:**
  - 보행 촬영: 프로토콜·발 추적 상태·30 FPS 기록.
  - 결과: 그래프 8종·이벤트 Timeline·주기 표·비교·제한사항·검토·공개.
  - 기존 `/patient/gait`·`/therapist/gait`의 실제 모드를 연결했다. 시연 모드 디자인은 바꾸지 않았다.

## 2. STEP 11 Branch 및 main 상태

| 항목 | 결과 |
|---|---|
| STEP 10 main CI 실패 원인 | Pose E2E 09·Pipeline E2E 05(Worker StorageService DI null), AI Server(parity Fixture Linux 부동소수점) |
| 수정 위치 | `step11` 브랜치(`cda4e3d` 등) |
| STEP 11 최종 CI | run 52675527034, 7개 job 성공 |
| main 통합 | 사용자 승인 후 `step11` → main **fast-forward**(`2fccc8e`). 충돌 없음, 강제 push·커밋 삭제 없음 |
| 통합 main CI | run 52676638605, 7개 job 성공 |
| STEP 12 기준 | 통합 main에서 `step12` 브랜치 생성. 작업 커밋은 `step12`에만 있다(main 통합은 사용자 승인 대기) |
| STEP 11 상태 | `COMPLETED_PARTIALLY_VERIFIED` 유지(변경하지 않음) |

## 3. 지원 보행 촬영 프로토콜

- **MVP 분석 지원:** 고정 카메라, 측면(LEFT_SIDE·RIGHT_SIDE), 영상 좌우 진행(IMAGE_LEFT_TO_RIGHT·IMAGE_RIGHT_TO_LEFT), OVERGROUND.
- **분석 미지원:** FRONT·BACK·TOWARDS/AWAY_FROM_CAMERA·TREADMILL·UNKNOWN. 기록은 되지만 결과는 `UNSUPPORTED_PROTOCOL`이고 Metric이 없다.
- **세션 필드:** `walkingDirection`·`walkingMode`(DB 함께-또는-없음 CHECK), BACK은 보행 기록에서만 허용. 운동 지정과 배타다.
- **기록:** 보행 기록은 30 FPS다(기존 10 FPS). 원본 영상은 전송·저장하지 않는다(동의 D 비활성 유지). 상세: 문서 87.

## 4. Coordinate Transformation

STEP 09·10 `normalized_to_cartesian`을 재사용한다.

```
xPixel = x·W, yPixel = −y·H
hipCenter = (leftHip + rightHip)/2(한쪽만 보이면 그 점)
torsoScale = ‖shoulderCenter − hipCenter‖
heelRelative = directionSign·(heelX − hipX)/representativeTorsoScale
```

- `representativeTorsoScale`은 세션 중앙값이다(`SESSION_MEDIAN_TORSO_SCALE`). (Q3−Q1)/median > 0.25이면 `TORSO_SCALE_UNSTABLE`.
- 해부학적 좌우는 Landmark 인덱스로만 정한다. 거울 표시는 측정에 쓰지 않는다.
- 테스트 `test_mirrored_image_keeps_anatomical_sides`: 영상을 x 반전하고 진행 방향을 바꿔도 이벤트(종류·발·시각)가 같다.

## 5. Walking Direction Detection

- **방법:** Theil–Sen 기울기(긴 세션은 균등 500점), 순수 이동량, 500 ms 창 속도 부호 일관성, 선택 방향과 반대로 300 ms 이상 이동하면 전환으로 판단.
- **상태:** DIRECTION_CONFIRMED / UNCERTAIN / MISMATCH / TURN_DETECTED / STATIONARY.
  - UNCERTAIN·MISMATCH·STATIONARY면 방향 종속 Metric을 계산하지 않는다(INSUFFICIENT_DATA).
- 카메라 움직임은 확인할 수 없어 `CAMERA_MOTION_NOT_VERIFIABLE`을 항상 기록한다.

## 6. Walking Segment Detection

- **격자 상태:** LOST_TRACKING / STOPPED / TURNING / WALKING_CANDIDATE. 첫 보행 이전 정지는 PREPARATION.
- **VALID_WALKING_SEGMENT 조건:** 길이 ≥ 2 s + 발 교대 근거(좌우 차이 부호 변화 ≥ 2, 또는 한 발 Peak ≥ 2).
- **조건 미달:** INSUFFICIENT_DATA(SHORT_WALKING_SEGMENT·NO_ALTERNATING_FOOT_MOTION).
- **테스트:**
  - 정지 → 이벤트 0, 걸음 수 null
  - 2초 정지 후 보행 → PREPARATION + VALID
  - 왕복 보행 → VALID + STOPPED + TURNING(전환 뒤 이벤트 거부 15개)

## 7. Signal Processing

- **데이터 구분:** Raw·Interpolated(≤ 120 ms)·Resampled(10 ms)·Smoothed(SG 150 ms·2차, 짧으면 Median)·Invalid(NaN 유지).
- **Signal:** 뒤꿈치·발끝·발목 상대 위치, 발 수직 위치, 무릎 굴곡, 신체 상대 속도, 좌우 발 거리.
- **필터 비교(Synthetic 20개):** Peak 시각 차이는 SG·Median·Butterworth 사이 1~2 ms. **EMA(인과)는 약 105 ms 지연**되어 오프라인 검출에서 제외했다. False Peak는 RAW 10 > Median 5 > SG 4 > Butterworth 3 > EMA 1.
- 관측률이 12 FPS 미만이면 이벤트 검출을 중단한다(보간으로 FPS를 올려도 통과하지 않음).

## 8. Autocorrelation 및 FFT

- **Autocorrelation:** 평균 제거, 편향 정규화, lag 0.4~2.5 s의 첫 Local Max가 r ≥ 0.3인 것.
- **FFT:** DC 제거·Hann·rfft, Δf = fs/N, Nyquist 50 Hz. f*/2 Power ≥ 50%·f*이면 Harmonic 보정.
- 한 발 Signal의 주기는 **Stride 주기**이고, Step은 별도 이름(`stepPeriodAssumingAlternationMs`)이다.
- **테스트:** 0.9 Hz Signal → Autocorrelation 3% 이내·FFT 해상도 이내. 2차 성분이 1.3배 강한 Signal → 0.8 Hz 선택.
- Synthetic 보행(Stride 1.1 s): Autocorrelation 1100 ms, FFT 1090/1084 ms.
- 주기는 Peak 최소 간격·누락 의심 판단에만 쓰고, 걸음 수를 정하지 않는다.

## 9. Peak Detection

- `scipy.signal.find_peaks`를 유한 run마다 적용한다.
  - 최소 간격 = max(250 ms, 0.5 × Stride 주기)를 격자 샘플로 환산한다(고정 FPS 가정 없음).
  - Prominence ≥ 0.12 몸통 비율, width 기록.
- FO는 −toeSignal의 Peak로 찾는다.

## 10. Gait Event Detection

- **정의:** IC Proxy = 뒤꿈치 상대 위치 극대, FO Proxy = 발끝 상대 위치 극소(Zeni 2008 방식을 MediaPipe hipCenter로 변형 — 원 연구와 같은 검증 수준 아님).
- **D 방식 거부 규칙:** 관측 근거 없음(±60 ms 실제 프레임 없음), 필터 경계(75 ms), 보행 구간 밖.
- 이벤트에는 근거 프레임·Prominence·width·방법·품질·거부 사유를 기록한다.
- **Synthetic 시간 차이:** IC가 실제 접지보다 중앙 −52.8 ms, FO가 실제 이탈보다 +51.8 ms(정의상 차이 — 문서 88).

## 11. State Machine

- **상태:** UNKNOWN → CONTACT_CANDIDATE → CONTACT_ESTIMATED → OFF_CANDIDATE → SWING_ESTIMATED, 구간 끊김 시 INTERRUPTED → UNKNOWN.
- **중복 후보(250 ms 이내):** Prominence가 큰 후보를 남기고 나머지는 DUPLICATE_PEAK(근거 플래그).
- **순서 누락:** MISSING_FOOT_OFF_BEFORE·MISSING_INITIAL_CONTACT_BEFORE 플래그만 남긴다(이벤트 생성 금지).
- 한쪽 발이 전혀 관측되지 않으면 순서 불일치가 아니라 FOOT_OCCLUSION이다.
- 상태 전이 목록을 결과에 저장한다(최대 4000).

## 12. Step Counting

- `estimatedStepCount` = 확정 IC Proxy 수(관측 구간). 함께 표시: observed·좌·우·incomplete·rejected.
- 품질이 부족하면 null이다(0 아님). Backend 검증기가 걸음 수 = 확정 IC 수와, 품질 부족 시 null을 확인한다.

## 13. Step Time 및 Stride Time

- **Step Time:** LEFT_STEP_TIME(이전 R → 현재 L)·RIGHT_STEP_TIME. 다음은 계산하지 않는다: 같은 발 연속·다른 구간·250~1500 ms 밖.
- **Stride Time:** 같은 발 연속 IC 사이. 범위 밖·누락 의심(1.6 × 중앙값 또는 추정 주기)·반대쪽 IC가 여러 개면 무효다.
- **Fixture A:** Step 500 ms ×4, Stride 1000 ms.

## 14. Cadence

- 계산식: 60 × 유효 Step Interval 수 / 유효 Interval 총 시간(초). 구간 사이 공백은 분모에서 제외하고, 유효 Interval < 3이면 null.
- **Fixture:** Contact 5개(Interval 4개, 2 s) → 120 steps/min.
- **Synthetic:** Stride 1.1 s → 108.8~109.2(이론 109.1). 평가 세트 Cadence MAE 0.59 steps/min(엔진 D).

## 15. Stance / Swing Proxy

- COMPLETE 주기(IC1 < FO < IC2, FO 1개, 같은 구간)에서만 계산한다. Fixture B: 60%/40%.
- 이름은 STANCE_PROXY·SWING_PROXY다(체중 지지 측정 아님). FO가 없으면 계산하지 않는다(채우지 않음).
- **Synthetic:** 설정 Stance 60%인데 결과는 약 71%. IC가 이르고 FO가 늦은 Proxy 정의 영향이며, 그대로 보고한다.

## 16. Joint Angle Analysis

- **각도(STEP 10 `v_interior_angle`):** KNEE_FLEXION_PROXY(180−Hip-Knee-Ankle), ANKLE_INCLUDED(≠ Dorsiflexion), TRUNK_THIGH_INCLUDED(≠ Hip Flexion), SIDE_TRUNK_LEAN.
- **주기 통계:** Min·Max·Range·Median·IQR·MAD·Coverage. 실제 관측 프레임만 쓴다.
- Metric Registry에 좌표계·Landmark·정의·지원 촬영 방향·제한사항을 둔다.

## 17. Temporal Normalization

- 0~100% 101점, 실제 관측 사이 보간이며 간격 > 120 ms면 NaN(공백 유지).
- 지점별 유효 Cycle 수·중앙값·Q1·Q3를 기록하고 원래 주기 시간을 보존한다.
- 좌우 Waveform DTW(STEP 10 재사용)는 점수가 아니다. 테스트: 길이 101, 결측 300 ms 구간 공백.

## 18. Symmetry Analysis

- 계산: Signed·Absolute Difference, SI = 100(L−R)/((L+R)/2), |SI|. 양수 비율 척도에만 적용하고, 분모 ≈ 0이나 부호 있는 각도는 제외한다.
- 좌우 유효 관측이 각각 2개 미만이면 NOT_COMPARED다.
- **Fixture C:** 0.10 s, 20%. Synthetic 좌우 Step 비율 0.55 → SI −18.2%(이론 −20%, 10 ms 격자).

## 19. Quality Assessment

- **전체 상태:** UNSUPPORTED_PROTOCOL > NOT_ANALYZABLE > INSUFFICIENT_DATA > LIMITED > VALID(문서 90).
- **플래그:** LOW_VISIBILITY·FOOT_OCCLUSION·LOW_OBSERVATION_RATE·EXCESSIVE_FRAME_GAP·SHORT_WALKING_SEGMENT·INSUFFICIENT_GAIT_CYCLES·DIRECTION_*·TURN_DETECTED·MULTIPLE_PERSON_SUSPECTED·EVENT_SEQUENCE_MISMATCH·CAMERA_ROLL_UNVERIFIED·PERSPECTIVE_UNVERIFIED·UNCALIBRATED_DISTANCE·UNVALIDATED_EVENT_ESTIMATION 등.
- Metric별 상태(Cadence `unavailableReason`, 비교 `NOT_COMPARED` 등)를 따로 둔다.

## 20. 실제 수학 검증 결과

| 항목 | 결과 |
|---|---|
| Fixture A·B·C | 통과(기대값 일치) |
| 시간 Metric 규칙 | 통과: 같은 발 연속 제외, 구간 사이 Interval 없음, Cadence 분모 공백 제외, Interval 부족 → null, 부분 주기, 누락 의심, 분모 0, 부호 각도, CV 표본 조건, 101점·공백 유지 |
| 테스트 파일 | `tests/unit/test_gait_math_fixtures.py` 12개 — 모두 통과(로컬·CI) |

## 21. Synthetic Gait Test

- **생성기:** 2D 하체 운동학(발 고정 Stance·Heel-off·Min-jerk Swing·2-link IK). seed·설정을 기록한다.
- **조건:** 주기·좌우 차이·불규칙·저 FPS·노이즈·Spike·짧은/긴 결측·한쪽 가림·전환·정지·잘린 주기·좌우 반전·종횡비.
- **엔진 시나리오 테스트:** `tests/integration/test_gait_engine.py` 21개(파라미터 포함) 통과.
- **평가 세트(40개, D):** Precision 0.992 · Recall 0.969 · F1 0.980, 걸음 수 MAE 0.40, Cadence MAE 0.59, 분석 가능 40/40.
- 실제 사람 보행 정확도가 아니다.

## 22. 실제 MediaPipe 보행 테스트

- **수행 범위:** 실제 추론 경로만 확인했다. 실제 보행 영상은 없다.
  - `app/analysis/gait/video.py`: OpenCV 디코딩, 실제 프레임 시각, STEP 08 FULL 모델 SHA-256 확인, VIDEO 모드 추론.
  - `tests/integration/test_gait_real_mediapipe.py`: MediaPipe 공식 테스트 이미지 반복 영상(2 FPS·30 FPS)에서 실제로 사람을 검출한 뒤, 보행 엔진이 INSUFFICIENT_DATA(LOW_OBSERVATION_RATE) 또는 이벤트 0·걸음 수 null을 반환한다(로컬·CI 통과).
- **결론:** 정지 이미지를 복제한 영상이므로 **실제 보행 테스트가 아니다**. 사용 권한을 확인한 실제 보행 영상이 없어 실제 사람 보행 분석은 **미검증**이다.

## 23. Ground Truth 평가

- **형식:** `remove-gait-annotation/1`(annotatorId·reviewerId·source·uncertaintyMs). 알고리즘 결과 복사를 금지한다.
- **평가 도구(`evaluation.py`):** 일대일 매칭, P·R·F1·FP·FN, 시간 오차(MAE·중앙·Bias·RMSE), 걸음 수·Step·Stride·Cadence 오차, Coverage·실패율.
- **실제 사람 Ground Truth: 0건.** 실제 Accuracy는 주장하지 않는다. 참여자 0명, 녹화 0건.

## 24. 알고리즘 비교 결과

| 세트 | A Raw | B Smoothed | C +Velocity | D Full(엔진) |
|---|---|---|---|---|
| 평가 40개 F1 | 0.966 | 0.980 | 0.980 | 0.980 |
| 평가 40개 Precision / Recall | 0.958 / 0.975 | 0.992 / 0.969 | 0.992 / 0.969 | 0.992 / 0.969 |
| 스트레스 30개 F1 | 0.863 | 0.916 | 0.916 | 0.907 |
| 스트레스 30개 Precision / Recall | 0.853 / 0.874 | 0.963 / 0.873 | 0.963 / 0.873 | 0.967 / 0.854 |
| 스트레스 Cadence MAE | 4.96 | 1.97 | 1.97 | 1.74 |

- Smoothing의 효과가 가장 컸다.
- Velocity 검증은 측정 가능한 효과가 없었다.
- D는 스트레스 세트에서 Precision이 조금 높지만 Recall 감소로 F1이 B보다 낮다. 엔진이 D를 쓰는 이유는 안전 규칙(보간·경계·구간 밖 Peak 미확정)이며, 득실을 그대로 보고한다.
- 평가 규칙과 설정은 실행 전에 고정했다. 평가 스크립트 버그 하나를 고쳤다(앞뒤 500 ms 제외가 정답에만 적용되던 문제 — 엔진 설정 변경 없음).

## 25. FastAPI Engine

- `app/engines/gait_analysis.py`(GaitJob): 알고리즘 버전·chunk 수 검증 → gzip 해제 상한·JSON 파싱 → `analyze_gait` → `EngineOutput.gait`.
- 계약: `app/schemas/gait.py`(Input, Output, 하위 모델 15개)를 shared-types와 동기화했다.
  - 이벤트 이름은 Proxy만 허용, Stance 0~100, 알 수 없는 필드 거부, NaN 금지.
- 엔진 비활성 설정: `AI_GAIT_ANALYSIS_ENABLED`.
- 결과에는 algorithmVersion·`algorithmConfigHash`·inputArtifactHash·Pose 모델 provenance·`inputSource`(CLIENT_MODEL 유지)·`analysisSource`(SERVER_GEOMETRY)를 담는다.
- 같은 입력이면 같은 수치다(실행 시간 필드 제외 — 테스트).

## 26. 데이터베이스 변경

새 테이블은 없다. Migration 3개(문서 91):
1. `audit_action` 3개
2. `walking_direction`·`walking_mode` 컬럼과 CHECK 재정의(BACK, GAIT 작업 대상, GAIT 결과 필수 필드, 보행 컬럼 GAIT 전용)
3. STEP 10 시계열 컬럼 제약 재정의(GAIT 허용 — 적용된 Migration은 수정하지 않음)

- 개발·테스트 DB에 적용했고 Drift는 없다.
- 결과 불변 트리거는 그대로이며, update 거부를 테스트했다.

## 27. Backend API

- **작업:** `POST /analysis/jobs`(GAIT_ANALYSIS). 담당 치료사·동의·프로토콜·중복·409.
- **결과:** `/patients/me/gait-results`·`/patients/:id/gait-results`(페이지, limit ≤ 50)·`/gait-results/compare`·`/gait-results/:id`(+`/events`·`/cycles`·`/waveforms`·`/time-series`)·`POST …/reviews`·`POST …/publications`.
- DTO 검증·오류 Envelope·Swagger(`Gait Analysis`)·감사 로그를 적용했다. 시계열은 SHA-256·크기·작업 ID를 확인한다(불일치 503).

## 28. Frontend 구현

- **촬영 화면(`mode="gait"`):** 프로토콜 선택(미지원 경고), 하체 Landmark 강조, 실시간 발 추적 상태(좌·우 발목·뒤꿈치·발끝), 추론 FPS 경고(< 12), 30 FPS 기록, 보행 분석 요청·상태 폴링.
- **결과 화면:**
  - 요약: 걸음 수(미확정 표시), Step·Stride·Cadence·SI, 품질·사유·플래그.
  - 시각화: 이벤트 Timeline(SVG — LEFT/RIGHT 행, Stance/Swing 막대, 측정 제외 빗금, 이벤트 클릭 상세), 그래프 8종(Recharts — 단위·출처·기간·표로 보기).
  - 목록·관리: 주기 표, 이전 결과 비교, 제한사항, 치료사 검토·공개.
- **경로:** 환자 `/patient/gait`, 치료사 `/therapist/gait`(담당 환자 선택) → `/therapist/patients/[id]/analysis/gait`, 환자 상세 링크.
- 시연 모드(STEP 04) 화면은 그대로 두었다. 데이터가 없으면 그래프 대신 빈 상태를 보여 준다(가짜 숫자 없음).

![결과](assets/step12/screenshots/step12-02-gait-result-quality-blocked.png)

## 29. 권한 및 개인정보

- **역할:**
  - PATIENT: 공개된 본인 결과만 본다.
  - THERAPIST: 담당 환자만 분석·검토·공개한다.
  - ADMIN: 결과·좌표 API 403(운영 작업 상태만).
- **동의 재확인 시점:** 작업 생성, Worker 사전 확인, 저장 직전(FOR SHARE), 조회, 시계열, 검토, 공개. 철회되면 404·빈 목록이다(테스트).
- **데이터 범위:** 원본 영상 미저장 정책을 유지했다. AI 서버 계약에 환자 정보 필드가 없다(추가 필드 400). 감사 로그에 검토 메모 원문을 남기지 않는다.

## 30. 성능 벤치마크(Windows 로컬, CPU — 문서 93)

| 프레임 | 전체 median / p95 | 엔진 합계 | Python 할당 peak |
|---|---|---|---|
| 100 | 37.3 / 49.1 ms | 31.2 ms | 0.44 MiB |
| 300 | 64.8 / 77.1 ms | 47.2 ms | 2.19 MiB |
| 1000 | 176.6 / 187.4 ms | 114.9 ms | 7.04 MiB |
| 6000(최대) | 996 / 1042 ms | 608 ms | 14.99 MiB |

- **개선:** Theil–Sen 메모리 O(n²)를 균등 500점으로 줄였다(827 → 15 MiB). 주기 통계 MAD·정규화를 NumPy로 바꿨다(1.30 → 1.00 s, 결과 동일).
- **CI 파이프라인 E2E 07(실제 PostgreSQL·Redis·FastAPI·RustFS):**
  - 181프레임 VALID: 작업 생성 → 완료 314 ms(AI 서버 189 ms, 엔진 38.6 ms) — 최종 run 52685728428(이전 run 329 ms)
  - 13프레임 2 FPS INSUFFICIENT_DATA: 151 ms

## 31. 단위 및 통합 테스트

CI run 52685728428(commit `8604cc5`, `step12` 브랜치) — **7개 job 모두 성공**:

| 영역 | 결과 |
|---|---|
| AI 서버 pytest | **524 passed**(보행 52개, 실제 MediaPipe 포함 skip 없음, STEP 11 PyTorch Smoke 포함) · ruff · 계약 스키마·보행 Fixture `--check` |
| shared-types | 197 passed(보행 계약 키·Fixture 포함) |
| Backend unit | 245 passed |
| Backend DB / 인증 / 재활 / 파이프라인 DB | 48 / 94 / 76 / 44 passed |
| Backend Pose 통합 | 107 passed(보행 07 spec 11개 — 프로토콜·작업·Worker 검증·저장·동의 철회·저장소 장애·결과 API·검토·공개·비교) |
| Frontend | 138 passed(보행 7개), lint·typecheck·production build |
| 파이프라인 E2E | 35 passed(보행 07 spec 3개) |
| 브라우저 E2E | 13 passed(보행 시나리오 11 포함) |
| Docker | compose config · image build |

로컬(Windows): Python 511 passed + 1 skipped(PyTorch — Smart App Control), Backend 위 항목 동일 통과, Frontend 138·build 통과.

## 32. 실제 인프라 E2E

| 단계 | 실제 실행 여부 | 근거 |
|---|---|---|
| Scenario A·B: 보행 기록 → GAIT_ANALYSIS → BullMQ → FastAPI → PostgreSQL → 결과·시계열 → 검토·공개 → 환자 조회 | **실제 인프라(PostgreSQL·Redis·FastAPI·RustFS)에서 실제 엔진이 보행 이벤트까지 검출** | 파이프라인 E2E 07: Synthetic 181프레임 30 FPS → VALID, 확정 이벤트 > 8, IC Proxy가 생성기 정답과 150 ms 이내, 시계열 SHA-256 확인. 작업 생성 → 완료 314 ms(AI 서버 189 ms, 엔진 38.6 ms) — `docs/assets/step12/gait-pipeline-timings-ci.json` |
| Scenario D: 저 FPS | **품질 차단 확인** | 같은 좌표를 2 FPS로 솎음(13프레임) → INSUFFICIENT_DATA(LOW_OBSERVATION_RATE), 이벤트 0, 시계열 없음(151 ms) |
| 브라우저 E2E 11(Chromium 가짜 카메라 · 실제 Pose 모델 · Worker · FastAPI · RustFS) | **UI 전체 흐름 + 품질 차단까지** — 보행 이벤트 검출은 아님 | 프로토콜 선택 → 30 FPS 요청 기록 → 분석 요청 → 결과(정지 이미지·실효 약 1.5 FPS로 저장 9프레임 → **NOT_ANALYZABLE**, 걸음 수 「미확정」, 그래프 빈 상태) → 검토·공개 → 환자 조회 |
| Scenario C: 허가된 실제 보행 영상 → 실제 MediaPipe → 보행 분석 | **미수행** | 사용 권한을 확인한 실제 보행 영상 없음(정지 이미지 반복 영상만 — 품질 차단 테스트) |

화면: `docs/assets/step12/screenshots/step12-01~04`.

![촬영](assets/step12/screenshots/step12-01-gait-capture.png)

## 33. GitHub Actions

- `ci.yml`: `step12` 브랜치 push 트리거를 추가했다.
  - AI Server job: `export_gait_fixtures.py --check`(실수 허용 오차, 압축 바이트에서 나온 해시는 제외).
  - Pipeline E2E job: `gait-pipeline-timings` 아티팩트.
  - 기존 STEP 11 PyTorch Smoke·Synthetic 모델 검증·Promotion Policy 테스트는 그대로 실행된다.
- 결과(최종 run 52685728428): 7개 job 성공. 직전 run 52684654858은 브라우저 E2E 11만 실패(test id 전달 문제 — §34) 후 수정.

## 34. 실제 발견한 문제 및 해결 과정

| 문제 | 해결 |
|---|---|
| Synthetic 보행자가 화면 밖으로 나가 유효 구간이 짧음 | 생성기 기본값 조정(몸통 70 px·8 s) |
| 왕복 보행이 STATIONARY로 판정(순수 이동량 ≈ 0) | 방향 전환을 선택 방향 기준으로 먼저 판단 |
| 정지 데이터의 격자 미분 잡음이 TURNING으로 분류 | 진행축 속도를 500 ms 창 중심 차분으로 |
| 한쪽 발이 전혀 안 보일 때 EVENT_SEQUENCE_MISMATCH | 양쪽 발 IC가 있을 때만 순서 불일치, 그 외는 FOOT_OCCLUSION |
| Synthetic 무릎이 항상 40° 이상 굽음 | 골반 높이를 2.05 × 몸통으로 |
| 평가에서 경계 예측을 FP로 집계 | 앞뒤 500 ms 제외를 예측에도 적용(평가 스크립트 버그, 엔진 무변경) |
| 평가의 예측 걸음 수가 제외 범위를 반영하지 않음(lint가 미사용 변수로 발견) | 범위 안 확정 IC 수 사용 |
| 6000프레임 메모리 827 MiB | Theil–Sen 표본 상한 |
| 관절 각도 단계 오버헤드 | NumPy MAD·벡터화 |
| GAIT 결과 저장이 STEP 10 CHECK에 막힘(`analysis_results_exercise_fields_type_chk`) | 새 Migration으로 제약 재정의 |
| `REQUIRED_CONSENTS`에 GAIT 중복 키(초기 설계 잔재) | 좌표 저장 동의를 포함한 정의 하나로 |
| 기존 테스트가 GAIT_ANALYSIS를 '미구현' 예시로 사용 | 아직 미구현인 유형(KNOWLEDGE_INDEXING·REPORT_GENERATION)으로 바꾸고 GAIT 구현 단언 추가 |
| DB 테스트가 최신 Migration을 step11로 고정 | step12로 갱신 |
| 브라우저 E2E 11에서 `gait-quality` 미발견 | 공용 Badge·Alert가 `data-testid`를 전달하지 않음 → 바깥 요소에 test id |
| 계약 Fixture `--check`가 Linux와 다를 위험(STEP 10 parity 사례) | 실수 허용 오차 비교, zlib에서 나온 해시 제외 |

## 35. 생성 및 수정 파일

- **AI 서버:**
  - 엔진·평가 도구: `app/analysis/gait/`(19개 모듈), `app/engines/gait_analysis.py`, `app/schemas/gait.py`
  - 연결부: config·base·registry·internal·inference
  - 스크립트: `scripts/export_gait_fixtures.py`·`gait_evaluate.py`·`gait_plots.py`·`gait_benchmark.py`
  - 테스트: `tests/gait_fixtures.py`, `tests/unit/test_gait_*`(2), `tests/integration/test_gait_*`(3), 기존 레지스트리·capabilities 테스트 갱신
- **shared-types:** `src/gait.ts`, analysis-contract·pose·enums·api-response·index, 계약 스키마, Fixture(valid 2·invalid 8·`gait-synthetic-frames.json`)
- **Backend:**
  - DB: Migration 3개, `schema.prisma`
  - 서비스: `src/gait-analysis/`(controller·service·module), ai-jobs·worker·validator·pose-sessions·exceptions
  - 테스트: `test/pose/07-gait-analysis.pose-spec.ts`, `test/pipeline/07-gait-pipeline.pipeline-spec.ts`, DB·pipeline-db 테스트 갱신
- **Frontend:**
  - 기능: `src/features/gait-analysis/`(api·labels·setup·request·charts·results·patient-picker)
  - 기존 파일 수정: pose-capture-real·recording-panel·routes·posture-labels·patient-detail, gait 페이지 2개 수정·1개 추가
  - 테스트: `tests/gait.test.tsx`, `e2e/pose.spec.ts`(시나리오 11)
- **CI:** `ci.yml`
- **문서:** 85~94, `docs/assets/step12/`(그림 7종·평가 JSON·벤치마크 JSON·화면)

## 36. 알려진 제한사항

- **실제 사람 보행 데이터로 검증하지 않았다:** 이벤트 시각·걸음 수·Cadence의 실제 정확도를 모른다.
- **실제 보행 영상 MediaPipe 테스트가 없다:** 정지 이미지 품질 차단만 확인했다.
- **IC/FO Proxy는 정의상 실제 접촉·이탈과 차이가 있다:** Synthetic −53/+52 ms. Stance Proxy 비율은 과대(약 71%).
- **지원 범위 밖:** 정면·후면·트레드밀은 분석하지 않는다. 카메라 움직임·기울기·원근은 확인하지 않는다. 실제 거리·속도는 비활성.
- **관측 FPS 하한:** 12 미만이면 분석하지 않는다. 브라우저 성능이 낮은 기기에서는 결과가 「데이터 부족」이 된다.
- **Quality Gate(D) 득실:** 어려운 입력에서 Recall을 낮춘다(F1 0.907 vs B 0.916).
- **Synthetic 생성기 한계:** 2D 단순 모델이며 실제 보행 다양성(보조기·질환별 패턴 등)을 반영하지 않는다.
- **품질 사유 표시:** 저장 프레임이 10개 미만이면 사유가 `NO_BODY_REFERENCE`로 표시된다(실제로는 프레임 부족 — 브라우저 E2E에서 확인). 판정(분석 불가)은 맞지만 사유 문구가 부정확하다(다음 단계 개선 후보).
- **main 통합 대기:** STEP 12 커밋은 `step12` 브랜치에 있고, main 통합은 승인 대기다.

## 37. 사용자 직접 확인 방법

1. **AI 서버:** `cd apps/ai-server && python -m pytest tests/unit/test_gait_math_fixtures.py tests/unit/test_gait_signals.py tests/integration/test_gait_engine.py tests/integration/test_gait_api.py`
2. **평가·그림·벤치마크:** `python scripts/gait_evaluate.py --out ../../docs/assets/step12/evaluation`, `python scripts/gait_plots.py --out ../../docs/assets/step12 --evaluation ../../docs/assets/step12/evaluation/synthetic-evaluation.json`, `python scripts/gait_benchmark.py --out ../../docs/assets/step12/benchmark-gait.json`
3. **Backend:** `yarn workspace @remove/backend prisma migrate deploy` 후 `yarn workspace @remove/backend test:pose test/pose/07-gait-analysis.pose-spec.ts`
4. **화면:**
   1. 백엔드·Worker·FastAPI·프론트를 실행하고 치료사로 로그인한다.
   2. `/therapist/gait` → 환자 선택 → 측면·진행 방향·바닥 보행 선택 → 카메라 → 기록(6초 이상, 화면을 가로질러 걷기) → 기록 완료 → 「보행 분석 요청」을 누른다.
   3. 결과 Timeline·그래프를 확인하고 검토 → 공개한다.
   4. 환자 `/patient/gait`에서 공개 결과를 확인한다.
5. **실제 영상 평가(동의·라이선스 확인한 영상만):**
   - 좌표 추출: `app.analysis.gait.video.extract_video_frames(video, models/pose)` → `analyze_gait`
   - 정답 작성: `remove-gait-annotation/1` 형식으로 사람이 직접 작성
   - 평가: `evaluation.evaluate_recording`

## 38. 포트폴리오 기술 어필 포인트

1. **Markerless 보행 분석:** 브라우저 MediaPipe 좌표만으로 보행 이벤트·주기를 추정한다(서버 재추론 없음).
2. **Signal Processing 직접 구현:** 제한 보간·균일 격자·SG/Butterworth/EMA 비교(지연 정량화)·Autocorrelation·FFT(Harmonic 보정)·find_peaks.
3. **연구 방법의 정직한 적용:** Zeni 2008 방법을 MediaPipe 골반 중심 Proxy로 변형하고, 원 연구와의 차이·Proxy 시간 차이(−53/+52 ms)를 정량 보고했다.
4. **상태 머신과 데이터 무결성:** 누락 이벤트를 만들지 않고, 중복은 근거를 기록해 제거하고, 순서 불일치는 플래그로만 남긴다.
5. **측정 규율:** 실제 관측 FPS 게이트(보간으로 우회 불가), 관측 근거 없는 Peak 거부, 공백을 잇지 않는 Waveform, cm·m/s 비활성, Metric별 품질.
6. **평가 설계:** 사전 고정 규칙·개발/평가/스트레스 세트 분리·일대일 매칭. 방법 A~D 비교에서 불리한 결과(D의 Recall 감소, Velocity 무효과)도 그대로 보고했다.
7. **성능 최적화:** 실제 측정으로 O(n²) 메모리(827 MiB → 15 MiB)와 호출 오버헤드(1.30 → 1.00 s)를 찾아 결과를 바꾸지 않고 개선했다.
8. **풀스택 통합:** 계약(Pydantic ↔ TS) · BullMQ Worker 응답 검증·저장 직전 동의 FOR SHARE · RustFS 시계열 SHA-256 · 불변 결과 + 검토·공개 이력 · 실제 인프라 E2E.
9. **React 데이터 시각화:** 이벤트 Timeline(SVG·키보드 접근)과 그래프 8종(단위·출처·기간·표로 보기, 좌우 색 + 선 스타일).
10. **의료 데이터 책임:** 진단·점수·낙상 위험 없음, 동의 다중 재확인, 원본 영상 미저장, 개인정보 없는 AI 계약.

## 39. STEP 12 완료 상태

**COMPLETED_PARTIALLY_VERIFIED**

- 검증됨: 보행 엔진 전 단계(수학 Fixture·Synthetic 시나리오·방법 비교), 실제 인프라 파이프라인에서 실제 엔진의 이벤트 검출, 저 FPS·정지 입력 품질 차단(실제 MediaPipe 추론 경로 포함), Backend·권한·동의·불변성·검토·공개·비교, Frontend·브라우저 E2E, CI 7개 job.
- 미검증: 실제 사람 보행 영상·Ground Truth 기반 정확도, 실제 보행 영상의 MediaPipe 추론 → 이벤트 검출(Scenario C), 정면·후면·트레드밀 프로토콜.
- main 통합: 미수행(승인 대기). STEP 13은 진행하지 않았다.
