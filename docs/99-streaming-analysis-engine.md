# 99. 스트리밍 분석 엔진

구현: `packages/shared-types/src/live-engine.ts`(`LIVE_ENGINE_VERSION = 1.0.0`). 서버 Gateway, 재생 도구, 단위 테스트가 같은 코드를 쓴다.
세션당 상태 하나로 **새 프레임만** 처리한다(이전 기록을 다시 계산하지 않음). 미래 프레임을 보지 않는 Causal 처리다. 같은 접두 입력에는 같은 출력을 낸다(테스트).

## 1. 관절 각도 — STEP 10 정의 그대로

- 정규화 좌표를 픽셀 공간으로 바꾼다: `x·W`, `−y·H`. 가로세로 비율 왜곡을 막는다.
- 내각 = `atan2(|u×v|, u·v)`이다. 결과는 0~180°이고 좌우 반전에 영향을 받지 않는다.
- 사유 우선순위(STEP 10과 같음): NO_POSE → MISSING_LANDMARKS → INVALID_COORDINATE → LOW_VISIBILITY(visibility·presence < 0.5) → OUT_OF_FRAME → SHORT_VECTOR(벡터 < 0.02·min(W,H)).
- 굴곡 Proxy = 180 − 내각(`FLEXION_PROXY_180_MINUS_INTERIOR`). 옆으로 팔 들기는 내각을 그대로 쓴다.
- **Parity**: STEP 10 Python `compute_joint_angles` Fixture 90건(3운동 × 좌우 × 15)과 값(허용 1e-9)·사유가 같다.

## 2. Causal EMA·각속도

- 가변 프레임 간격에 맞게 `α = 1 − exp(−Δt/τ)`, `τ = smoothing.emaTauMs`(정의 값 120 ms)를 쓴다.
- 첫 값과 구간 초기화 직후에는 입력값을 그대로 쓴다.
- 원본 각속도는 `(θ − θ_prev)/Δt`(°/s)다. 평활 각속도는 평활 각도의 차분이다.
- 단일 Spike 제거: 원본 각속도가 1500 °/s(`maxAngularVelocityDegPerSec`, 기술 초기값)를 넘으면 그 프레임을 관측에서 뺀다(`SPIKE_REJECTED`). EMA와 상태 머신에도 반영하지 않는다.
- 같은 Timestamp나 역전된 Timestamp는 처리하지 않는다.
- `maxFrameGapMs`(500 ms)를 넘는 공백이 있으면 구간을 끊는다(`FRAME_GAP` → 새 segmentId, EMA 초기화).

## 3. 온라인 반복 상태 머신

STEP 10 Python FSM(`state_machine.py`)을 이식했다. 임계값은 s 공간에서 쓴다.
- INCREASING: `s = 각도`
- DECREASING: `s = −각도`, 임계값은 `(−upperEnter, −upperExit, −lowerExit, −lowerEnter)`

```
UNINITIALIZED ─(시작 구간 dwell ≥ 200 ms)→ READY ─(startExit 통과)→ MOVING_UP
MOVING_UP ─(목표 구간 dwell)→ TOP_REACHED ─(targetExit 아래)→ MOVING_DOWN
MOVING_DOWN ─(시작 구간 복귀 dwell)→ 검증 → COMPLETED(세기) 또는 REJECTED_BY_ANALYSIS_RULE → READY
MOVING_UP ─(목표 미도달로 복귀)→ PARTIAL(진폭 ≥ 최소일 때만 기록)
구간 경계(공백·Sequence 누락·Writer 교체·일시정지) → 진행 중 반복 INTERRUPTED → 시작 구간부터 다시
```

- 검증 조건: 진폭 ≥ minAmplitude, 800 ms ≤ 길이 ≤ 15000 ms, 관측 비율 ≥ 0.7, 목표 구간 관측.
- 진폭은 마지막 휴지 위치(시작 구간 출구 직전)부터 계산한다. Python과 같다.
- 세대가 바뀌면 상태 머신은 새로 시작한다. 표시 반복 수는 `이전 세대까지의 잠정 수 + 새 엔진 수`다. 이어서 보여 주되 반복을 이어 세지 않으므로 중복 계산이 없다(테스트 27: 2회 → 재연결 → 1회 → 합계 3회).

## 4. 측정 품질(최근 3초 창)

- `validRatio` = 유효 각도 프레임 비율, `observedFps` = 창 안의 프레임 수로 계산한 실제 FPS, 지배 사유.
- GOOD: validRatio ≥ 0.7이고 FPS ≥ 8
- LIMITED: GOOD도 INSUFFICIENT도 아닌 경우
- INSUFFICIENT: ratio < 0.5 또는 FPS < 4
- 모두 기술 초기값이며 의료 기준이 아니다.

## 5. 피드백

| 유형 | 종류 | 근거 |
|---|---|---|
| TRACKING_LOST·OUT_OF_FRAME·LOW_VISIBILITY·INSUFFICIENT_OBSERVATION | 상태형 | 각도 사유·품질 창 |
| CONFIGURED_RANGE_REACHED·REPETITION_OBSERVED·MEASUREMENT_PAUSED | 순간형 | 상태 머신·일시정지 |
| MEASUREMENT_RESUMED | 상태형 해제 | 표시했던 조건이 모두 해제됨 |

- 상태형은 조건이 1초(`feedbackPersistMs`) 이상 이어져야 표시한다. 같은 유형은 5초(`feedbackCooldownMs`) 안에 다시 표시하지 않는다. 표시 시간(TTL)은 4초다.
- 0.5초 간격으로 깜빡이는 조건은 표시하지 않는다(테스트).
- 문구는 `messageCode`로 보내고 화면이 한국어로 바꾼다. 진단·처방·정확도·강도 조절 표현은 없다(프런트엔드 테스트에서 금지어 검사).

## 검증(단위 테스트 24개, `packages/shared-types/tests/live-engine.test.ts`)

각도 90/0/180·비율 3종·좌우 반전·Python parity 90건 / EMA 공식·가변 Δt·각속도 / Causal 접두 일치 / 합성 5회 → 5 / 가변 FPS 혼합 5회 / DECREASING 무릎 5회 / 정지 0 / 경계 ±3° 잡음 0 / 목표 미도달 PARTIAL 2 / 1초 공백 → INTERRUPTED·이후 재시작 / 중복·역전 무시 / 미검출·NaN 사유 / Spike 제외 / 세대 리셋 후 이어 세지 않음 / 일시정지·재개 / Debounce·Cooldown·깜빡임 / TRACKING_LOST 1회·RESUMED.

## 재생 도구

`yarn workspace @remove/backend live:replay --synthetic 5`와 `live:replay <stream.json> [--drop i,j] [--duplicate k]`가 있다.
- 서버와 같은 런타임 클래스(`LiveStreamRuntime`)로 저장된 스트림을 다시 넣어 결과를 재현한다.
- 결과 예(`docs/assets/step13/replay/`):

| 입력 | 결과 |
|---|---|
| 합성 5회, 26 Batch | 잠정 반복 5회 |
| Batch 20~22 누락 + 5·6 중복 | ACCEPTED 23·DUPLICATE 2, 누락 Sequence 3, 잠정 반복 4회(누락 구간 반복은 INTERRUPTED — 추정해 세지 않음) |

- 스트림 파일에는 합성 좌표만 둔다. 환자 좌표는 저장소에 커밋하지 않는다.
