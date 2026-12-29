# 57. 측정 품질과 강건 통계 (품질 설정 1.0.0)

> 품질 판정은 '계산에 사용할 만한 데이터인가'에 대한 **기술적 기준**이다. 의료적 정상 범위·심각도가 아니며, 모델 visibility를 진단 정확도로 해석하지 않는다. 100점 만점 자세 점수 같은 종합 점수를 만들지 않는다.

## 1. 세션 대표값 집계 (`app/utils/statistics.py`)

분석 구간의 유효 프레임 값 x₁…xₙ(측정 불가 NaN 제외)에 대해:

| 통계 | 정의 |
|---|---|
| 대표값 | **중앙값(median)** — 일시적 추정 이상값에 덜 민감 |
| 평균·표준편차 | 평균, 표본 표준편차(ddof=1, n=1이면 없음) |
| Q1·Q3 | `numpy.percentile(..., method="linear")` (Hyndman–Fan type 7) |
| IQR | Q3 − Q1 |
| MAD | `median(|xᵢ − median(x)|)` (scale=1, `scipy.stats.median_abs_deviation`) |
| 평균−중앙값 | 참고 지표(이상값 영향 확인) |
| 유효/무효 표본, Coverage | 유효 n, 분석 구간 프레임 중 무효 수, n / 분석 구간 프레임 수 |

예시(테스트): [5.1, 5.2, 5.2, 5.3, 18.0] → 중앙값 5.2, 평균 7.76, Q1 5.2, Q3 5.3, IQR 0.1, MAD 0.1. 이상값 하나가 평균만 크게 움직인다.

## 2. 이상치 표시(MAD)

수정 z = |xᵢ − median| / (1.4826 × MAD), 기준 3.5(수치 검증용 초기값). 표본 10개 미만이거나 MAD = 0이면 판정하지 않는다(0으로 나누지 않음).
- 원본 값을 보존하고, 대표값(중앙값)은 **전체 유효 값** 기준이다. 이상치 제외 중앙값·평균은 참고값으로 따로 제공한다.
- 품질 기반 제외(관절 가림 등 → 측정 불가 사유)와 통계적 이상치 표시를 구분한다.
- 실제로 움직인 구간을 오류로 제거하지 않는다. 변동이 크면 `UNSTABLE_MEASUREMENT`로 표시한다(테스트: 사인파로 크게 흔들리는 어깨 → 51개 표본 유지 + UNSTABLE).

## 3. 시간 처리

- 실제 프레임 시간 사용. 역행·중복 시간은 첫 프레임만 쓰고 `DUPLICATE_OR_REVERSED_TIMESTAMP`.
- 간격 > 중앙 간격 × 3 → `FRAME_GAP`(건수·최대 간격 기록). **공백을 가로질러 프레임을 보간·생성하지 않는다.**
- 정적 자세 분석 구간: 시작 후 준비 2초 제외 → 5초. 기록이 5초(2+3) 미만이면 준비 구간을 적용하지 않고 `WARMUP_NOT_APPLIED`, 분석 구간이 3초 미만이면 `SHORT_ANALYSIS_WINDOW`.
- 카메라 변경 구간 `CAPTURE_SEGMENT_CHANGED`, 프레임 크기 변경 `FRAME_SIZE_CHANGED`.
- 동적 운동용 재표본화(resampling)는 STEP 10 범위.

## 4. 품질 상태

| Metric 상태 | 조건 |
|---|---|
| AVAILABLE | 유효 ≥ 20, Coverage ≥ 0.7, IQR ≤ 5°(각도)·0.05(비율) |
| LIMITED | 유효 ≥ 5이지만 위 조건 미충족(값은 제공, 사유 표시) |
| UNAVAILABLE | 유효 < 5 → 값 null(`INSUFFICIENT_SAMPLES` 또는 관절 사유) |

| 세션 상태 | 조건 |
|---|---|
| SUFFICIENT_DATA | 해당 촬영 방향의 모든 Metric이 AVAILABLE |
| PARTIAL_DATA | 하나 이상 AVAILABLE/LIMITED |
| INSUFFICIENT_DATA | 모두 UNAVAILABLE(또는 촬영 방향 미지정) |

세션 공통 플래그: `CAMERA_ROLL_UNVERIFIED`(항상), `CAPTURE_VIEW_UNKNOWN`, `CAPTURE_DIRECTION_UNKNOWN`, `CAPTURE_PROTOCOL_MISMATCH`(정면 선택인데 어깨 너비/몸통 길이 중앙값 < 0.3 — 측면 의심, 측면 선택인데 코–귀 방향이 선택한 바라보는 방향과 60% 이상 반대).

모든 기준은 `PostureConfig` 한 곳에 있고 `qualityConfigVersion`과 설정 해시(`configurationHash`, SHA-256)를 결과에 저장한다.

## 5. 대표 프레임

분석 구간에서 유효 Metric 수가 가장 많고, 각 Metric 값이 세션 중앙값에 가장 가까운(MAD로 정규화한 편차 합 최소) **실제 프레임**. 화면은 그 프레임의 실제 값과 세션 중앙값을 구분해 표시한다(중앙값을 특정 프레임에서 잰 값처럼 보이지 않게).
