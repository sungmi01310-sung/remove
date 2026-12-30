# 68. 반복 인식 상태 머신

단순히 경계값을 넘을 때마다 세지 않는다. **Hysteresis + Dwell Time(실제 시간) + 최소 진폭 + 최소/최대 반복 시간 + 관찰 비율**을 모두 통과한 반복만 COMPLETED로 센다.

```mermaid
stateDiagram-v2
  [*] --> UNINITIALIZED
  UNINITIALIZED --> READY: 시작 구간 s ≤ startEnter\nminDwellMs 유지
  READY --> MOVING_UP: s > startExit
  MOVING_UP --> TOP_REACHED: s ≥ targetEnter\nminDwellMs 유지
  MOVING_UP --> READY: 목표 없이 복귀\n(PARTIAL: TARGET_ZONE_NOT_CONFIRMED)
  TOP_REACHED --> MOVING_DOWN: s < targetExit
  MOVING_DOWN --> TOP_REACHED: 목표 구간 재진입
  MOVING_DOWN --> COMPLETED: s ≤ startEnter\nminDwellMs 유지
  COMPLETED --> READY: 진폭·시간·관찰 조건 통과 시 1회\n(실패 시 REJECTED_BY_ANALYSIS_RULE)
  READY --> INTERRUPTED: 구간 끊김
  MOVING_UP --> INTERRUPTED: 구간 끊김
  TOP_REACHED --> INTERRUPTED: 구간 끊김
  MOVING_DOWN --> INTERRUPTED: 구간 끊김
  INTERRUPTED --> READY: 새 구간에서 시작 구간 확인
```

## s 공간

`s = sign · 각도`(INCREASING = +1, DECREASING = −1, 예: 무릎 펴기는 굽힘 추정값이 줄어드는 방향). 경계는 항상 `startEnter < startExit < targetExit < targetEnter`이므로 한 상태 머신으로 두 방향을 처리한다.

## 데모 엔지니어링 설정(임상 기준 아님)

| 운동 | 방향 | lowerEnter / lowerExit / upperExit / upperEnter | 최소 진폭 |
|---|---|---|---|
| 팔꿈치 | INCREASING | 30 / 40 / 80 / 90° | 45° |
| 무릎 | DECREASING | 25 / 35 / 60 / 70° | 35° |
| 팔 옆으로 들기 | INCREASING | 30 / 40 / 70 / 80° | 35° |

공통: minDwellMs 200, 반복 시간 800~15000ms, maxFrameGapMs 500, minObservationCoverage 0.7.

## 반복 상태

| 상태 | 의미 | 횟수 |
|---|---|---|
| COMPLETED | 모든 조건 통과 | 포함(countedNumber 1..n) |
| PARTIAL | 목표 구간 미확인 복귀, 기록이 반복 중 종료 | 제외 |
| INTERRUPTED | 반복 중 구간 끊김(긴 공백·촬영 설정 변경) | 제외 |
| REJECTED_BY_ANALYSIS_RULE | 진폭 부족·너무 짧음·너무 김 | 제외 |

- 영상이 반복 중간에서 시작하면 UNINITIALIZED에서 시작 구간을 먼저 확인해야 하므로 세지 않는다
- 반복 구간은 시간 순서이고 겹치지 않는다(위반 시 불변식 오류)
- 횟수 판정 불가(관찰 부족 등)는 `repetitionCount = null`, 관찰은 충분하지만 반복이 없으면 `0` — 둘을 구분한다

## 템포·일관성

완료 반복의 시간(평균·중앙값·IQR·최소·최대, 상승/유지/하강) · 반복 간 최대/최소/범위/시간/관찰 비율의 강건 통계(STEP 09 `robust_summary` 재사용: median·IQR·MAD·표준편차). 점수·안정성 등급을 만들지 않는다.
