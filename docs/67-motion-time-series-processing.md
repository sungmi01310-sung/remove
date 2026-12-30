# 67. 동작 시계열 처리

고정 FPS를 가정하지 않는다. 모든 시간 계산은 기록된 `relativeTimeMs`(브라우저 단조 시계)를 쓴다.

```mermaid
flowchart TD
  A[프레임별 각도 + 사유] --> B{타임스탬프 검증}
  B -->|비유한·중복·역전| X[분석 제외\n사유 DUPLICATE_OR_REVERSED_TIMESTAMP]
  B --> C[구간 분리]
  C -->|FRAME_GAP > maxFrameGapMs 500| S[새 구간]
  C -->|CAPTURE_SEGMENT_CHANGED segmentIndex 변경| S
  C -->|FRAME_SIZE_CHANGED| S
  C -->|OBSERVATION_GAP 유효 관측 간격 > 250ms| S
  C --> D[제한적 선형 보간\n같은 구간·간격 ≤ 250ms만]
  D --> E[앞뒤 무효 구간 잘라냄\n외삽 금지]
  E --> F{구간 ≥ minSegmentDurationMs 1000?}
  F -->|아니오| G[SHORT_SEGMENT: 반복 분석 제외, 경계로 취급]
  F -->|예| H[평활 SG / fallback Median]
  H --> I[각속도 deg/s]
```

## 보간

- 같은 구간 안, 양 끝에 실제 관측이 있고 그 간격이 `maxInterpolationGapMs`(250ms) 이하인 결측만 선형 보간
- 보간 값은 `interpolated=true`로 표시하고 관찰 비율에 넣지 않으며, 상태 머신 Dwell을 시작·확정하지 않는다
- 새 타임스탬프를 만들지 않는다(기록된 추론 실패 프레임 자리만 채움)

## 평활(Smoothing)

| 방법 | 정의 | 비고 |
|---|---|---|
| Median | 창 5(홀수, 가장자리 nearest) | 스파이크에 강함 |
| EMA | α = 1 − exp(−Δt/τ), τ = 120ms | 불규칙 간격 대응, **지연(lag) 발생** |
| Savitzky-Golay(기본) | 33ms 균일 재표본 → 창 = 2⌊300/(2·33)⌋+1 = 9, 2차 → 원래 시각으로 선형 복원 | 구간이 짧으면 fallback(Median) + `SEGMENT_TOO_SHORT_FOR_FILTER` |

상수·1차 함수를 보존하는지 단위 테스트로 확인한다. 방법 비교(MAE/RMSE)는 [71](71-exercise-algorithm-evaluation.md).

## 각속도

```
ω_i = (θ_i − θ_{i−1}) / ((t_i − t_{i−1}) / 1000)    [°/s]
```

구간 경계를 넘지 않고(각 구간 첫 프레임 NaN), Δt ≤ 0은 계산하지 않는다. Raw 각속도는 두 프레임 모두 실제 관측일 때만, Smoothed 각속도는 평활 결과로 계산해 따로 저장한다.

## 움직임 범위

`observedAngleRange = max − min`, `robustAngleRange = p95 − p05`(NumPy linear). Smoothed·Raw(실제 관측만) 둘 다 보고하며, 정상 가동 범위와 비교하지 않는다. 유효 표본이 없으면 모든 값 null + 사유.
