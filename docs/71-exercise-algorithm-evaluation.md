# 71. 운동 동작 분석 알고리즘 검증

모든 입력은 **합성 좌표 또는 수학 신호**(고정 seed)이며, 실제 MediaPipe 좌표는 공식 테스트 **정지 이미지 1장**뿐이다. 실제 운동 동작 영상 검증은 수행하지 못했다(아래 「미검증」).

## 요구 시나리오 01~14

| # | 시나리오 | 검증 위치 | 결과 |
|---|---|---|---|
| 01 | 5회 반복 | `test_exercise_repetitions::test_01` · 파이프라인 E2E 05 S01 | 5회, 모두 COMPLETED |
| 02 | 10회 반복 | `test_exercise_prompt_scenarios::test_ten_repetitions` | 10회, 번호 1..10 |
| 03 | 정지 = 0회 | `test_static_pose_counts_zero_not_null` · E2E 05 S02 | DETERMINED 0회(판정 불가 아님) |
| 04 | 잡음만 = 0회 | `test_noise_only_static_pose_counts_zero`(σ 1·3px) · `test_static_at_mid_angle_counts_zero` | 0회 |
| 05 | 부분 동작 | `test_02_partial_range…` · `test_10_recording_ending…` | 횟수 제외, PARTIAL |
| 06 | 중간 시작 | `test_09_recording_starting_mid_repetition…` | 세지 않음 |
| 07 | 경계 잡음 | `test_03_jitter_around_start_threshold…` · `test_11_landmark_noise…` | Hysteresis로 오검출 없음 |
| 08 | 긴 공백 = 중단 | `test_08_long_gap_mid_repetition…` | INTERRUPTED |
| 09 | 다른 FPS | `test_12_variable_frame_rate` · 벤치마크(10 FPS) | 같은 횟수 |
| 10 | 불규칙 타임스탬프 | `test_12`, `test_13_duplicate_and_reversed…` | 제외·사유 기록 |
| 11 | 짧은 결측 | `test_07_short_dropouts_are_interpolated…` | 보간 후 계수 |
| 12 | 촬영 설정 변경 | `test_capture_setting_change_splits_segments…` | 구간 2개, 경계 반복 INTERRUPTED, 6회 중 5회(변경 없으면 6회) |
| 13 | 동시 요청 | backend `04-exercise-motion.pose-spec` 「동시 요청」 | 500 없이 202/409, 작업 1개 |
| 14 | 동의 철회 | pose-spec(요청 403·분석 중 철회 시 저장 안 함·조회 404) · E2E 05 S05 | 결과 없음 |

## 평활 방법 비교(`scripts/evaluate_smoothing.py`, seed 20270110)

참값: 10°→120° 코사인 반복 5회. 값은 MAE / RMSE(°). 결과 JSON: [assets/step10/smoothing-evaluation.json](assets/step10/smoothing-evaluation.json)

| 시간축 | 잡음 | 원본 | Median(5) | EMA(τ120) | SG(300ms, 2차) |
|---|---|---|---|---|---|
| 30fps 균일 | 없음 | 0.00/0.00 | 0.00/0.00 | 6.88/9.40 | 0.06/0.10 |
| 30fps 균일 | 가우시안 2° | 1.56/1.94 | 1.14/1.44 | 7.19/9.61 | **0.78/0.96** |
| 30fps 균일 | 가우시안 5° | 3.68/4.57 | 2.31/2.90 | 7.43/9.71 | **1.70/2.14** |
| 30fps 균일 | 스파이크 5% ±25° | 1.21/5.51 | **0.33/1.25** | 7.47/9.92 | 1.48/2.81 |
| 15fps 균일 | 가우시안 2° | 1.57/1.93 | 1.28/1.59 | 6.17/8.23 | **1.02/1.26** |
| 15fps 균일 | 가우시안 5° | 3.88/4.88 | 2.89/3.74 | 6.77/8.91 | **2.48/3.16** |
| 15fps 균일 | 스파이크 | 1.21/5.51 | **0.61/2.27** | 6.15/8.37 | 1.36/3.43 |
| 30fps 불규칙 | 가우시안 2° | 1.48/1.83 | 1.07/1.38 | 6.94/9.35 | **0.67/0.86** |
| 30fps 불규칙 | 가우시안 5° | 3.92/5.02 | 2.30/3.11 | 7.19/9.41 | **1.88/2.39** |
| 30fps 불규칙 | 스파이크 | 1.21/5.51 | **0.28/1.26** | 7.40/9.63 | 1.27/2.55 |

**개선되지 않은 경우(숨기지 않음, 12건)**

- EMA(τ=120ms): 잡음 조건 9개 모두 원본보다 MAE·RMSE가 크다. 1차 지연 필터라 빠른 동작(상승 1초)에서 위상 지연(lag)이 잡음 감소보다 크다. → 기본값으로 쓰지 않는다
- Savitzky-Golay: 스파이크 조건 3개에서 MAE가 원본보다 크다(RMSE는 감소). 스파이크가 주변 표본으로 퍼지기 때문. → 스파이크에는 Median이 가장 강하다(테스트로 고정)

기본값 SG는 가우시안 잡음에서 오차가 가장 작고 깨끗한 신호 모양을 거의 보존(RMSE ≤ 0.21°)하므로 유지한다. 실제 MediaPipe 잡음 분포에서의 비교는 미검증이다.

## 관절 각도·DTW

- 손계산 Fixture·회전 불변·atan2 vs arccos·퇴화 입력·종횡비·벡터화=루프(1e-9): `test_exercise_joint_angles`
- TS/Python parity 90사례: [66](66-joint-angle-algorithm.md)
- DTW 손계산 Fixture·동일 곡선 0·띠 안 단조 경로·시간 늘림·벡터화=루프·입력 오류·체크섬 변조: `test_exercise_dtw_reference`

## 실제 MediaPipe 좌표

| 항목 | 상태 |
|---|---|
| 공식 테스트 이미지(정지 1장, Python MediaPipe FULL) → 엔진: 각도 = 직접 계산값(1e-6), 반복 0회 | ✅ `test_exercise_real_static_landmarks` (왼쪽 97.60°, 오른쪽 103.15°) |
| 브라우저 실제 모델 + 가짜 카메라(같은 이미지) → 임시 각도 표시 | ✅ 로컬 Playwright 09a(98° 표시) |
| 브라우저 → 기록 → 실제 파이프라인 분석 → 검토·공개 | CI pose-e2e 09(정지 입력이므로 0회 또는 판정 불가를 기대) |
| **실제 반복 동작 영상**(라이선스·동의 확보)으로 반복 수·각도 비교 | ❌ **UNVERIFIED** — 사용 가능한 영상 없음. 정지 이미지를 복제해 움직임처럼 꾸미지 않았다 |
| Ground truth(각도계·수동 라벨) 대비 MAE·Precision·Recall·F1 | ❌ **UNVERIFIED** — 라벨 데이터 없음. 합성 시나리오에서는 기대 횟수와 정확히 일치 |
