# 92. 보행 분석 평가

> **실제 사람 보행 정확도는 평가하지 않았다(UNVERIFIED).**
> 이 문서의 정량 수치는 Synthetic Landmark Sequence(수학 모델)에서 나온 알고리즘 일관성 값이며, 실제 사람에서의 정확도가 아니다.

## 검증 유형 구분

| 유형 | 수행 | 근거 |
|---|---|---|
| 1. Synthetic Signal(해석적 Fixture) | 예 | `analytical_signal` — 주기 검출·Harmonic 보정·필터 지연 단위 테스트 |
| 2. Synthetic Landmark(하체 운동학 모델) | 예 | `synthetic.py` — 엔진 시나리오 테스트, 평가 세트 40·스트레스 30·개발 20 |
| 3. Actual MediaPipe Video Inference | **부분** | 공식 테스트 이미지 반복 영상 → 실제 MediaPipe(VIDEO 모드) → 보행 엔진: **품질 차단**만 확인. 정지 이미지 복제 영상은 보행 테스트가 아니다 |
| 4. Actual Human Motion Evaluation | **아니오** | 사용 권한을 확인한 실제 보행 영상·동의한 참여자 데이터 없음 |
| 5. Actual Infrastructure E2E | CI | 파이프라인 E2E 07(Synthetic 좌표가 실제 엔진에서 이벤트 검출까지), 브라우저 E2E 11(UI·품질 차단) — 문서 94 |

## 수학 Fixture(정확한 기대값 — `tests/unit/test_gait_math_fixtures.py`)

| Fixture | 입력 | 확인 |
|---|---|---|
| A 교대 Contact | L 0 · R 500 · L 1000 · R 1500 · L 2000 ms | Contact 5, Step Interval 4, Step Time 500 ms, Stride 1000/1000 ms, Cadence 120 |
| B Stance/Swing | L IC 1000 · FO 1600 · IC 2000 | Stride 1000, Stance 600 (60%), Swing 400 (40%) |
| C Symmetry | L 0.55 s · R 0.45 s | 차이 0.10 s, SI 20% |

모든 숫자는 산술 검증용이며 임상 기준이 아니다.

## 필수 시나리오 01~20(자동화)

| # | 시나리오 | 테스트 |
|---|---|---|
| 01 | 알려진 주기 검출 | `test_known_period_detected_by_autocorr_and_fft` |
| 02 | 정지 → 이벤트 0, 걸음 수 null | `test_stationary_produces_no_events_and_null_step_count` |
| 03 | 일정 교대 Step Time | `test_constant_alternation_step_time` |
| 04 | 같은 발 연속 Contact 제외 | `test_same_side_consecutive_contact_is_not_a_step_interval` |
| 05 | 완전 Stride | Fixture A·B |
| 06 | FO 누락 시 Stance/Swing 미계산 | `test_missing_foot_off_prevents_stance_swing` |
| 07·08 | 시작·끝 부분 주기 | `test_partial_first_and_last_cycles` |
| 09 | 중복 Peak 제거 | `test_duplicate_peaks_keep_higher_prominence` |
| 10 | 잘못된 순서 감지(채우지 않음) | `test_wrong_event_order_is_flagged_not_filled` |
| 11 | 긴 공백 구간 분리 | `test_long_frame_gap_splits_segments` |
| 12 | 좌우 반전 후 해부학적 Side 유지 | `test_mirrored_image_keeps_anatomical_sides` |
| 13 | 방향 전환 구간 분리 | `test_turn_splits_walking_and_limits_result` |
| 14 | 좌우 비교 분모 0 | `test_symmetry_zero_denominator_and_signed_metric` |
| 15 | cm 반환 금지 | `test_no_centimeter_metrics_returned` |
| 16 | 저 FPS를 보간해도 통과 금지 | `test_low_observation_rate_not_rescued_by_resampling` |
| 17 | 정규화 길이 101 | `test_temporal_normalization_101_points_and_gap_preserved` |
| 18 | 결측 Waveform 공백 유지 | 같은 테스트 |
| 19 | 동일 입력 재현 | `test_identical_input_reproduces_identical_numbers` |
| 20 | 데이터 부족 시 null | `test_insufficient_data_returns_null_not_zero` |

## Synthetic 생성기(`app/analysis/gait/synthetic.py`)

- **모델:** 측면에서 본 2D 하체 운동학 모델이다. 단순 sin 파형이 아니다.
  - Stance에서는 발이 지면에 고정되고 Heel-off가 있다. Swing은 Min-jerk 궤적이다.
  - 무릎은 2-link 역기구학(대퇴·하퇴 각각 몸통 길이 1배)으로 계산한다.
- **조건:** 일정·불규칙 주기, 좌우 Step 비율, 15/24/30 FPS(지터·누락), 노이즈, Spike, 짧은·긴 미검출, 한쪽 발 가림, 방향 전환, 정지, 잘린 첫·마지막 주기, 영상 좌우 반전, 종횡비 변화.
- **정답:** 위상 경계(접지 φ=0, 발끝 이탈 φ=s) 통과 시각이다(`SYNTHETIC_GENERATOR_TRUTH`). 사람이 영상을 보고 작성한 Ground Truth가 아니다.
- seed와 설정을 결과에 기록한다.

## 방법 비교(`scripts/gait_evaluate.py`)

사전에 고정한 규칙(결과를 보고 바꾸지 않음):
- 엔진 설정은 `algorithmConfigHash 7f1829c0…`로 고정했다. 평가 세트로 임계값을 조정하지 않았다.
- 개발 세트(seed 1000~1019)와 평가 세트(2000~2039)를 분리했다.
- 매칭은 같은 발·같은 종류에서 150 ms 이내 일대일로 했다. 녹화 앞뒤 500 ms는 정답·예측 모두 제외했다.

평가 스크립트 버그를 하나 고쳤다. 처음에는 앞뒤 500 ms 제외를 정답에만 적용해, 경계의 예측이 FP로 잘못 집계됐다(Precision 0.889). 규칙대로 예측에도 같은 범위를 적용하도록 수정했다. 엔진 설정은 바꾸지 않았다.

### 평가 세트(40개, 15/24/30 FPS, 노이즈 0.5~3 px, 20% 가림·20% 결측)

| 방법 | TP | FP | FN | Precision | Recall | F1 | IC \|오차\| 중앙(ms) | 걸음 수 MAE | Cadence MAE | 거부 후보 |
|---|---|---|---|---|---|---|---|---|---|---|
| A Raw Peak | 973 | 43 | 25 | 0.958 | 0.975 | 0.966 | 56.5 | 0.50 | 1.05 | 0 |
| B Smoothed Peak | 967 | 8 | 31 | 0.992 | 0.969 | 0.980 | 52.8 | 0.40 | 0.59 | 0 |
| C + Velocity | 967 | 8 | 31 | 0.992 | 0.969 | 0.980 | 52.8 | 0.40 | 0.59 | 0 |
| D Full(엔진) | 967 | 8 | 31 | 0.992 | 0.969 | 0.980 | 52.8 | 0.40 | 0.59 | 1 |

- 분석 가능 세션: 40/40.
- 이벤트 시간 오차: IC Signed Bias −52.8 ms, FO +51.8 ms. Proxy 정의 차이다(문서 88).
- 처리 시간 중앙: 약 46 ms/녹화(Windows 로컬).

### 스트레스 세트(30개, 12.5/15 FPS, 노이즈 3~6 px, 60% Spike, 50% 가림, 60% 결측)

| 방법 | TP | FP | FN | Precision | Recall | F1 | 걸음 수 MAE | Cadence MAE | 거부 후보 |
|---|---|---|---|---|---|---|---|---|---|
| A | 654 | 113 | 94 | 0.853 | 0.874 | 0.863 | 1.47 | 4.96 | 0 |
| B | 653 | 25 | 95 | 0.963 | 0.873 | 0.916 | 1.30 | 1.97 | 0 |
| C | 653 | 25 | 95 | 0.963 | 0.873 | 0.916 | 1.30 | 1.97 | 0 |
| D | 639 | 22 | 109 | 0.967 | 0.854 | 0.907 | 1.63 | 1.74 | 23 |

**해석(있는 그대로):**
- Smoothing(A → B)이 False Peak를 크게 줄였다. 효과가 가장 큰 단계다.
- 속도 부호 검증(C)은 두 세트 모두에서 측정 가능한 효과가 없었다. `find_peaks`의 극값은 정의상 속도 부호 변화를 이미 만족하기 때문이다.
- Quality Gate(D)는 스트레스 세트에서 Precision을 조금 올렸다(0.963 → 0.967). 대신 관측 근거·경계 거부로 Recall이 떨어져(0.873 → 0.854) F1이 B보다 낮았다(0.907 < 0.916).
  - 엔진이 D를 쓰는 이유는 F1이 아니라 **보간만으로 만든 Peak·필터 경계 Peak·보행 구간 밖 Peak를 확정하지 않는 안전 규칙** 때문이다. 이 득실을 그대로 보고한다.
- 개발 세트(20개, D): Precision 0.994 · Recall 0.951 · F1 0.972.

그림: `docs/assets/step12/method-comparison.png`(SYNTHETIC FIXTURE 표시)

## 실제 MediaPipe 시도

- `app/analysis/gait/video.py` + `tests/integration/test_gait_real_mediapipe.py`를 로컬과 CI에서 실행했다.
- 입력: STEP 08 FULL 모델(SHA-256 확인)로, MediaPipe 공식 테스트 이미지(Apache-2.0)를 반복한 영상을 실제 추론했다.
  - 2 FPS 12프레임 → `INSUFFICIENT_DATA`(`LOW_OBSERVATION_RATE`), 이벤트 0
  - 30 FPS 90프레임 → 움직임 없음 → 이벤트 0, 걸음 수 null
- 이는 실제 추론 경로와 품질 차단만 확인한 것이다. **실제 보행 테스트가 아니다.**

## Ground Truth Annotation 형식(`evaluation.py`, `remove-gait-annotation/1`)

```json
{ "format": "remove-gait-annotation/1", "recordingId": "DEV-R0001", "annotationVersion": "1",
  "annotatorId": "ANN-01", "reviewerId": "ANN-02", "source": "MANUAL_VIDEO_ANNOTATION", "videoSha256": "…",
  "events": [ { "frameIndex": 63, "timestampMs": 2100, "eventType": "INITIAL_CONTACT", "side": "LEFT",
                "annotationConfidence": "HIGH", "uncertaintyMs": 33, "comment": "" } ] }
```

- `source`: `MANUAL_VIDEO_ANNOTATION`(사람이 영상을 독립적으로 보고 작성) 또는 `SYNTHETIC_GENERATOR_TRUTH`.
- 알고리즘 Peak 결과를 복사해 정답으로 쓰지 않는다.
- 영상 Annotation은 시각적 기준이며, Force Plate·Foot Switch 기준과 다를 수 있다. 별도 검토자(`reviewerId`) 확인을 권장한다.
- **평가 지표(구현):**
  - 이벤트 검출: Precision·Recall·F1, FP·FN
  - 시간 오차: \|Δt\| 평균·중앙, Signed Bias, RMSE
  - 걸음 수 절대 오차, Step·Stride Time 차이, Cadence 절대 오차
  - Analyzable Coverage, 거부 세션 수, 유효 주기 수, 검출 실패율
- 쉬운 세션만 골라 정확도를 주장하지 않는다. 분석 불가 세션도 평가 수에 포함한다.

**실제 사람 Ground Truth는 0건이다.** Annotation 형식과 평가 도구만 있으며, 실제 Accuracy를 주장하지 않는다.
