# 90. Step·Stride·Cadence·Stance/Swing·관절 각도·시간 정규화·좌우 비교

모든 계산은 확정 이벤트 목록(ms)만 쓴다(`temporal_metrics.py`). 수학 Fixture로 직접 검증한다(문서 92).

## Step Count

- `estimatedStepCount` = 관측 구간에서 확정한 `INITIAL_CONTACT_PROXY` 수다.
- 녹화 전이나 첫 프레임에 이미 바닥에 있던 발은 세지 않는다.
- 품질이 부족하면 **null**이다(0이 아님).
- 함께 표시: `observedContactCount`, 좌·우 접촉 수, `incompleteEventCount`, `rejectedEventCount`.

## Step Time · Stride Time

```
LEFT_STEP_TIME  = 이전 RIGHT Contact → 현재 LEFT Contact
RIGHT_STEP_TIME = 이전 LEFT Contact → 현재 RIGHT Contact
Stride Time     = 같은 발 연속 Contact 사이
```

다음 경우 계산하지 않는다(사유 기록): 같은 발 연속(`SAME_SIDE_CONSECUTIVE_CONTACT`), 다른 보행 구간, 범위 밖(250~1500 ms, 누락 의심).

## Gait Cycle

| 상태 | 조건 |
|---|---|
| COMPLETE | 같은 발 IC1 < FO < IC2(FO 정확히 1개), Stride 유효(500~3000 ms, 누락 의심 아님, 반대쪽 IC ≤ 1) |
| LIMITED | IC 두 개는 있으나 FO 없음·여러 개, 또는 Stride가 범위 밖·누락 의심(Stride > 1.6 × 같은 발 중앙값 또는 추정 주기) |
| PARTIAL | 구간 시작~첫 IC, 마지막 IC~구간 끝(시간 Metric 없음) |
| INTERRUPTED | 기록 공백 뒤 시작한 구간의 앞부분 |

## Cadence

```
cadence(steps/min) = 60 × 유효 Step Interval 수 / 유효 Step Interval 총 시간(초)
```

- 이벤트 수가 아니라 **Interval 수**를 쓴다. 다른 구간 사이의 관측 공백은 분모에 넣지 않는다.
- 유효 Interval이 3개 미만이면 null이다.
- 수학 예: Contact 0, 0.5, 1.0, 1.5, 2.0초 → Interval 4개, 2초 → 120 steps/min. **정상 보행 기준이 아니다.**

## Stance / Swing Proxy(COMPLETE 주기만)

```
stance = FO − IC1     swing = IC2 − FO     stride = IC2 − IC1
Stance Proxy % = 100 × stance / stride     Swing Proxy % = 100 × swing / stride
```

임상적 체중 지지 측정이 아니다. 일반 보행 비율을 강제로 적용하거나 누락 구간을 채우지 않는다. Double Support는 이번 MVP에서 계산하지 않았다.

## 거리 Metric 제한

| Metric | 단위 | 상태 |
|---|---|---|
| NORMALIZED_FOOT_SEPARATION | BODY_SCALE_RATIO | Initial Contact 시점 좌우 뒤꿈치 투영 차이(해부학적 Step Length 아님) |
| IMAGE_PLANE_DISPLACEMENT_PX | PIXEL | 유효 보행 구간 골반 중심 이동량 |
| STEP_LENGTH_CM · STRIDE_LENGTH_CM · WALKING_SPEED_MPS | cm · m/s | **비활성**(공간 보정 필요). Backend 검증기가 `_CM`·`_M`·`_MPS` Metric 응답을 거부한다 |

## 관절 각도(`joint_kinematics.py`, 각도 계산은 STEP 10 `v_interior_angle`)

| Metric | 정의 | 주의 |
|---|---|---|
| KNEE_FLEXION_PROXY_DEG | 180° − 내부각(Hip-Knee-Ankle) | 2D 투영, 각도계 측정 아님 |
| ANKLE_INCLUDED_ANGLE_DEG | 내부각(Knee-Ankle-FootIndex) | 실제 Dorsiflexion과 다름 |
| TRUNK_THIGH_INCLUDED_ANGLE_DEG | 내부각(Shoulder-Hip-Knee) | 해부학적 Hip Flexion이 아님 |
| SIDE_TRUNK_LEAN_DEG | 골반중심→어깨중심과 수직축의 부호 각도(진행 방향 +) | 카메라 기울기 미확인 |

- 주기별 통계: Min·Max·Observed Range·Median·IQR·MAD(`median(|x−median|)`)·Valid Coverage.
- 통계는 **실제 관측 프레임만** 쓴다(보간 제외).

## 시간 정규화(`temporal_normalization.py`)

```
progress(%) = 100 × (t − cycleStart) / (cycleEnd − cycleStart),  0~100% 101점
```

- 각 점은 감싸는 두 실제 관측 사이를 선형 보간해 구한다. 두 관측 간격이 120 ms를 넘으면 NaN이다(Mask False).
- 긴 결측을 선으로 잇지 않는다.
- 여러 주기를 합칠 때 지점별 유효 Cycle 수·중앙값·Q1·Q3를 기록한다. 원래 주기 시간(`cycleDurationsMs`)도 보존한다.
- 그래프용 재표본화이며 관측 분해능이 늘어난 것이 아니다.
- **좌우 Waveform DTW:** STEP 10 `dtw`를 재사용한다(feature scale 10°, window 0.1). `SHAPE_DIFFERENCE_ON_NORMALIZED_TIME_NOT_A_SCORE`이며 점수로 바꾸지 않는다. 실제 소요 시간 차이는 Stride Time 비교에서 따로 본다.

## 좌우 비교(`symmetry.py`)

```
signedDifference = left − right       absoluteDifference = |left − right|
SI = 100 × (left − right) / ((left + right)/2)      absolute SI = |SI|
```

- 비교 대상(좌우 각각의 중앙값): Step Time, Stride Time, Stance·Swing Proxy Duration, 무릎 굴곡 범위.
- SI는 **양수 비율 척도**에만 적용한다. 부호 있는 각도는 `SYMMETRY_INDEX_NOT_APPLICABLE_SIGNED_METRIC`이다.
- 분모 ≤ 1e-6이거나 한쪽이 없으면 null이다.
- 좌우 각각 유효 관측이 2개 미만이면 `NOT_COMPARED`다(한쪽 가림).
- 예: L 0.55 s, R 0.45 s → 차이 0.10 s, SI 20%. **판정 기준이 아니다.**

## 변동성

- Step Time, 좌·우·전체 Stride Time 각각에 대해 Median·IQR·MAD·표본 SD·평균을 구한다(STEP 09 `robust_summary`).
- CV = 100 × SD / mean. 표본 ≥ 4이고 mean > 0일 때만 계산하고, 아니면 null이다.
- `MEASUREMENT_VARIABILITY_ONLY_NOT_STABILITY_OR_FALL_RISK`이며, 보행 안정성·낙상 위험을 판단하지 않는다.

## 품질(Metric별)

| 전체 상태 | 조건 |
|---|---|
| UNSUPPORTED_PROTOCOL | 프로토콜 미지원 |
| NOT_ANALYZABLE | 골반·몸통 기준점 없음 |
| INSUFFICIENT_DATA | 관측 FPS < 12, STATIONARY·DIRECTION_UNCERTAIN·DIRECTION_MISMATCH, 유효 보행 구간 없음 |
| LIMITED | 제한 플래그(FOOT_OCCLUSION·EVENT_SEQUENCE_MISMATCH·TURN_DETECTED·MULTIPLE_PERSON_SUSPECTED·TORSO_SCALE_UNSTABLE·EXCESSIVE_FRAME_GAP·POSSIBLE_MISSED_EVENT·SHORT_WALKING_SEGMENT) 또는 COMPLETE 주기 < 2 |
| VALID | 그 외 |

한쪽 발이 가려 좌우 비교가 불가능해도 다른 유효 Metric(예: 반대쪽 Stride Time)은 제공한다. 품질이 낮은 값을 임의 숫자로 채우지 않는다.
