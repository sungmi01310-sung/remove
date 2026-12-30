# 88. 보행 이벤트 검출 알고리즘

## 참고 연구와 RE:MOVE 적용의 차이

참고: Zeni JA Jr., Richards JG, Higginson JS. *Two simple methods for determining gait events during treadmill and overground walking using kinematic data.* Gait & Posture 27(4):710–714, 2008. doi:10.1016/j.gaitpost.2007.07.007

| 항목 | 원 연구 | RE:MOVE |
|---|---|---|
| 측정 | 마커 기반 3D 운동학(실험실) | 단일 웹캠 + MediaPipe 2D 추정 좌표 |
| 기준점 | 골반 마커(천골 등) | MediaPipe `hipCenter`(대체 Proxy) |
| 검증 | Force Plate 기준 | **실제 사람 데이터로 검증하지 않음** — Synthetic·수학 Fixture로 알고리즘 일관성만 확인 |
| 결과 이름 | Heel Strike·Toe Off | `INITIAL_CONTACT_PROXY`·`FOOT_OFF_PROXY`(추정 이벤트) |

원 연구와 같은 검증 수준이라고 주장하지 않는다. 뒤꿈치로 먼저 닿지 않는 보행도 있으므로 Heel Strike를 모든 사람의 Initial Contact와 같은 뜻으로 쓰지 않는다.

```mermaid
flowchart LR
  H[heelSignal = sign×(heelX−hipX)/torso] --> P1[Local Maximum] --> IC[INITIAL_CONTACT_PROXY 후보]
  T[toeSignal = sign×(toeX−hipX)/torso] --> P2[Local Minimum<br/>= −toeSignal의 Peak] --> FO[FOOT_OFF_PROXY 후보]
  IC --> V[검증: 속도 부호·관측 근거·경계·보행 구간]
  FO --> V --> SM[발별 상태 머신] --> E[확정 이벤트]
```

## 후보 검출(`event_detection.py`)

- `scipy.signal.find_peaks`를 유한값이 이어진 run마다 적용한다.
- 최소 간격은 ms로 설정해 격자 간격으로 환산한다(고정 FPS 가정 없음): max(250 ms, 추정 Stride 주기 × 0.5).
- Prominence ≥ 0.12 몸통 비율, Peak width를 기록한다.

### 비교 방식(같은 후보 함수에 단계만 추가)

| 방법 | 단계 |
|---|---|
| A `A_RAW_PEAK` | 재표본화 Raw Signal, 최소 간격만 |
| B `B_SMOOTHED_PEAK` | Smoothed Signal + 최소 간격 + Prominence |
| C `C_SMOOTHED_PEAK_VELOCITY` | B + 신체 상대 속도 부호 확인(IC: 앞 + → 뒤 −, FO: 앞 − → 뒤 +, ±80 ms) |
| D `D_FULL`(엔진 기본) | C + Quality Gate + 상태 머신 |

D의 Quality Gate:
- **관측 근거:** ±60 ms 안에 실제 관측 프레임이 있어야 한다. 보간만으로 생긴 Peak는 `NO_OBSERVATION_SUPPORT`로 거부한다.
- **필터 경계:** run 끝에서 smoothing 반창(75 ms) 이내면 `SEGMENT_EDGE`로 거부한다.
- **보행 구간:** 유효 보행 구간 밖이면 `OUTSIDE_VALID_WALKING_SEGMENT`로 거부한다.

### 신체 상대 속도(보조 Feature)

```
footRelativeVelocity = (position_i − position_{i−1}) / Δt_seconds
```

신체 기준 속도이며 지면 기준 발 속도가 아니다. OVERGROUND와 TREADMILL에서 의미가 다를 수 있다.

## 발별 상태 머신(`state_machine.py`)

```mermaid
stateDiagram-v2
  [*] --> UNKNOWN
  UNKNOWN --> CONTACT_CANDIDATE: IC 후보
  UNKNOWN --> OFF_CANDIDATE: FO 후보(녹화 전 접촉은 추정 안 함)
  CONTACT_CANDIDATE --> CONTACT_ESTIMATED: 확정
  CONTACT_CANDIDATE --> CONTACT_ESTIMATED: 중복(더 높은 Prominence로 교체)
  CONTACT_ESTIMATED --> OFF_CANDIDATE: FO 후보
  OFF_CANDIDATE --> SWING_ESTIMATED: 확정
  SWING_ESTIMATED --> CONTACT_CANDIDATE: IC 후보
  CONTACT_ESTIMATED --> CONTACT_CANDIDATE: IC 후보(MISSING_FOOT_OFF 플래그 — FO를 만들지 않음)
  SWING_ESTIMATED --> OFF_CANDIDATE: FO 후보(MISSING_INITIAL_CONTACT 플래그)
  CONTACT_ESTIMATED --> INTERRUPTED: 관측 구간 끊김
  SWING_ESTIMATED --> INTERRUPTED: 관측 구간 끊김
  INTERRUPTED --> UNKNOWN: 새 구간
```

- **중복:** 같은 종류의 후보가 250 ms 안에 연속되고 그 사이에 다른 종류가 없으면 중복으로 본다. Prominence가 큰 후보를 남기고(동률이면 먼저 나온 것) 나머지는 `DUPLICATE_PEAK`로 거부한다. 선택 근거는 플래그에 기록한다.
- **누락:** 누락된 이벤트를 만들지 않는다(FO·반대쪽 발 자동 생성 금지). 순서 불일치는 플래그와 `EVENT_SEQUENCE_MISMATCH`로 표시한다.
- **한쪽 발 가림:** 한쪽 발이 전혀 관측되지 않으면 순서 불일치가 아니라 `FOOT_OCCLUSION`이다.

## 이벤트 구조

```json
{ "eventId": "L-IC-003", "eventType": "INITIAL_CONTACT_PROXY", "bodySide": "LEFT", "walkingSegmentId": 0,
  "timestampMs": 2140.0, "supportingFrameIndices": [63, 64, 65], "candidatePeakValue": 0.61, "prominence": 1.2,
  "peakWidthMs": 410.0, "detectionMethod": "D_FULL", "qualityStatus": "ACCEPTED_PROXY", "qualityFlags": [],
  "accepted": true, "rejectionReason": null, "unit": "BODY_SCALE_RATIO" }
```

거부 후보도 사유와 함께 결과에 남긴다. 실제로 존재하지 않는 접촉 센서·Force Plate 데이터는 만들지 않는다.

## Synthetic에서 관찰한 Proxy 시간 차이

Synthetic 생성기는 접지·이탈 시각을 실제 정의(발 고정 시작·발끝 이탈)로 만든다.
- 평가 세트(40개)에서 IC Proxy는 실제 접지보다 **중앙 −52.8 ms**(이르게), FO Proxy는 실제 이탈보다 **+51.8 ms**(늦게) 나왔다.
- 원인: 발이 신체 기준 가장 앞에 오는 시점은 접지 직전이고, 발끝이 가장 뒤에 오는 시점은 이탈 직후이기 때문이다.

이 차이는 Synthetic 모델 기준값이며, 실제 사람에서의 크기는 모른다(미검증). 이 영향으로 Synthetic Stance Proxy 비율은 실제 설정값(58~64%)보다 크게 나온다(약 71%). 수치는 문서 92에 있다.
