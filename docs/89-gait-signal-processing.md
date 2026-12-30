# 89. 보행 Signal 전처리·Smoothing·주기 분석

## 데이터 구분(섞지 않음)

| 종류 | 설명 |
|---|---|
| Raw Observations | 실제 기록 프레임의 관측값(원본 Timestamp) |
| Interpolated Samples | 같은 구간 안 120 ms 이하 결측만 선형 보간(관측으로 세지 않음) |
| Resampled Signal | 필터·Peak 검출용 10 ms 균일 격자. 관측 정보가 늘어나지 않는다 |
| Smoothed Signal | STEP 10 `smooth_segment`(기본 Savitzky-Golay 150 ms·2차, 짧으면 Median) |
| Invalid Samples | 긴 결측·측정 불가 — NaN 유지, 잇지 않음 |

격자 지점마다 `support`(±60 ms 안에 실제 관측 존재)와 `interpolated`(보간 프레임 사이)를 기록한다. 시계열 Artifact에도 이 정보를 저장한다.

## Timestamp·구간

- **Timestamp 검증:** STEP 10 `validate_timestamps`를 쓴다(중복·역전·비유한 제외, 원본 보존). 실제 Timestamp만 사용하고 입력 FPS를 고정값으로 가정하지 않는다.
- **구간 분리:** STEP 10 `segment_series`를 골반 중심 x에 적용한다. 다음 경우 구간을 나누고 잇지 않는다.
  - 기록 간격 > 500 ms(FRAME_GAP)
  - 촬영 설정 변경, 프레임 크기 변경
  - 측정 불가 > 120 ms(OBSERVATION_GAP)
- **관측률 게이트:** 실제 관측 Timestamp의 중앙 간격으로 FPS를 계산한다. 12 미만이면 이벤트 검출을 중단한다(`LOW_OBSERVATION_RATE`). 재표본화로 FPS를 올려도 새 관측 정보가 생기지 않기 때문이다.
  - STEP 11 브라우저 CI의 실효 기록 FPS(약 1.9)는 이 게이트에 걸린다.
  - 테스트: `test_low_observation_rate_not_rescued_by_resampling`.

## 생성 Signal

| Signal | 정의 |
|---|---|
| Left/Right Heel Relative | sign × (heelX − hipX) / torso |
| Left/Right Foot Index Relative | sign × (toeX − hipX) / torso |
| Left/Right Ankle Relative | 같은 방식(시계열 저장) |
| Foot Vertical | (heelY − hipY) / torso, 위쪽 + |
| Knee Flexion Proxy | 180° − 내부각(Hip-Knee-Ankle) |
| 좌우 발 상대 거리 | \|leftHeel − rightHeel\| (Initial Contact 시점 `NORMALIZED_FOOT_SEPARATION`) |
| 신체 상대 속도 | Δ위치 / Δt(초) |

## Smoothing 비교(필터가 이벤트 시각·Peak에 주는 영향)

조건: Synthetic 평가 세트 앞 20개 녹화의 뒤꿈치 Signal에 같은 Peak 검출(최소 간격 250 ms, Prominence 0.12)을 적용했다.
- 정답: 생성기 실제 접지 시각
- 매칭 허용 150 ms, 녹화 앞뒤 500 ms 제외
- 출처: `docs/assets/step12/evaluation/synthetic-evaluation.json` → `filterComparison`

| 필터 | 매칭 | False Peak | 누락 | 평균 시각 이동(ms) | 평균 \|오차\|(ms) |
|---|---|---|---|---|---|
| RAW | 239 | 10 | 6 | −54.2 | 55.8 |
| MEDIAN | 239 | 5 | 6 | −53.2 | 54.3 |
| EMA(인과) | 238 | 1 | 7 | **+52.5** | 52.6 |
| SAVITZKY_GOLAY | 239 | 4 | 6 | −52.9 | 53.8 |
| BUTTERWORTH(zero-phase, 6 Hz·4차) | 239 | 3 | 6 | −53.2 | 53.9 |

- 시각 이동의 대부분(약 −53 ms)은 Proxy 정의 차이다(문서 88). 필터 간 차이는 1~2 ms다.
- **EMA는 인과 필터라 Peak가 약 105 ms 늦어진다**(−53 → +52). 그래서 오프라인 이벤트 검출에는 쓰지 않는다. 브라우저 실시간 표시 전용이다(STEP 10과 같은 결론).
- 엔진 기본은 SG다. Butterworth는 zero-phase이고 False Peak가 가장 적지만, padlen(3 × max(len(a), len(b)))보다 짧은 run에는 적용할 수 없다(`None` → Median 대체). 엔진 기본 경로에서는 쓰지 않는다.
- 경계 인공 Peak는 D 방식의 `SEGMENT_EDGE` 거부로 막는다. 단위 테스트 `test_filters_do_not_shift_peak_and_butterworth_checks_padlen`이 SG·Median·Butterworth의 Peak 이동이 40 ms 이내이고 EMA가 지연됨을 확인한다.

## 주기 분석(`periodicity.py`)

한 발 Signal의 반복은 **Stride 주기**다. Step 주기는 교대 보행을 가정할 때 Stride/2이며, `stepPeriodAssumingAlternationMs`라는 별도 이름으로 표시한다.

**Autocorrelation**
```
x' = x − mean(x);  r[k] = Σ x'_i x'_{i+k} / Σ x'_i²
탐색 lag = [1/2.5 Hz, 1/0.4 Hz] → 첫 Local Maximum 중 r ≥ 0.3인 최대값
```

**FFT**
- 처리: DC 제거 → Hann window → rfft.
- 해상도: Δf = fs/N, Nyquist = fs/2(10 ms 격자 → 50 Hz).
- 범위: 0.4~2.5 Hz에서 최대 Power인 f*를 고른다.
- **Harmonic 보정:** f*/2 성분의 Power가 f* 성분의 50% 이상이면 f*를 2차 Harmonic으로 보고 f*/2를 기본 주파수로 선택한다. 단위 테스트에서 2차 성분이 기본보다 1.3배 강한 Signal로 확인했다.
- bin이 2개 미만이면 `INSUFFICIENT_FREQUENCY_RESOLUTION`으로 null을 낸다.

주기 결과는 **보조** 용도다. Peak 최소 간격과 `POSSIBLE_MISSED_EVENT`(Stride > 1.6 × 추정 주기) 판단에만 쓰며, FFT 주파수로 걸음 수를 정하지 않는다.
- 예: 기본 Synthetic(Stride 1.1 s)에서 Autocorrelation 1100 ms, FFT 1090/1084 ms.
