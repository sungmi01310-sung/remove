# 77. Feature Engineering

학습과 추론이 **같은 코드**(`app/ml/exercise_classification/features.py`·`sequences.py`·`normalization.py`)를 쓴다. Feature Builder는 Label을 받지 않는다(함수 인자에 없음 — 테스트로 검증, 라벨을 바꿔도 Feature 동일).

## 좌표 정규화

```
X = x_n · W ,  Y = −y_n · H                          (종횡비 보정 Cartesian 픽셀, STEP 09 변환 재사용)
hipCenter      = (L_HIP + R_HIP)/2                   (한쪽만 보이면 그 점 — 측면 촬영)
shoulderCenter = (L_SHOULDER + R_SHOULDER)/2
torsoScale     = ‖shoulderCenter − hipCenter‖         (< 0.05·min(W,H)이면 기준 불안정 → 프레임 좌표 무효)
p̂_j = (p_j − hipCenter) / torsoScale
```

유효 Landmark: 좌표 유한·화면 안(0~1)·visibility·presence ≥ 0.5(값이 null이면 미적용)·사람 검출. 무효 값은 NaN + Mask(0으로 채우는 것은 정규화 이후).
2D 영상 좌표만 사용한다(MediaPipe World Landmark와 섞지 않음).

## 관절 각도(STEP 10과 같은 식, 클래스와 무관하게 6개 모두)

θ = atan2(|u×v|, u·v). 팔꿈치·무릎 굽힘 추정 = 180 − θ, 어깨 들기 = θ(엉덩이–어깨–팔꿈치). 벡터 길이 < 0.02·min(W,H)이면 무효.

## 시간 격자·Window

- 10 FPS 균일 격자(실제 타임스탬프). 앞뒤 유효 관측 간격 ≤ 250ms일 때만 선형 보간. 격자 시점 ±50ms에 실제 기준 유효 프레임이 있으면 observed
- 구간 분리: segmentIndex 변경·프레임 간격 > 500ms·프레임 크기 변경, 중복·역순 시각 제외. Window는 구간 경계를 넘지 않음
- Window 40(4초)·Stride 20(2초). observed 비율·기준 유효 비율 < 0.7이면 모델에 넣지 않음(사유 기록)
- 속도: 같은 구간 격자에서 Δ/0.1초, 두 시점 모두 유효할 때만

## Feature Schema(featureVersion 1.0.0)

| Set | 구성 | 차원 |
|---|---|---|
| COORDS | 12관절 × (X, Y) | 24 |
| ANGLES | 6 각도 | 6 |
| COORDS_ANGLES | 위 둘 | 30 |
| **FULL**(서빙 모델) | 좌표 24 · 각도 6 · 좌표 속도 24 · 각속도 6 · 관절 유효 Mask 12 · 각도 유효 Mask 6 | **78** |

순서(FULL): `L_SHOULDER_X, L_SHOULDER_Y, R_SHOULDER_X, …, R_ANKLE_Y`(관절 순서 L/R 어깨·팔꿈치·손목·엉덩이·무릎·발목) → `L_ELBOW_FLEXION_PROXY, R_…, L_KNEE_…, R_…, L_SHOULDER_ELEVATION_PROXY, R_…` → 좌표 `_VEL` 24 → 각도 `_VEL` 6 → `<관절>_VALID` 12 → `<각도>_VALID` 6.
정확한 이름·차원·단위·Sequence 설정과 `schemaHash`는 `feature_schema(featureSet)`가 만들고 모델 패키지 `feature-schema.json`에 저장된다. 서빙 시 런타임 스키마 해시와 다르면 `FEATURE_SCHEMA_MISMATCH`(자동 적용 없음).

## 정규화(Normalizer)

Train Window의 유효 값으로만 평균·표준편차(fit_on="TRAIN" 외 거부). Mask Feature는 그대로(평균 0·표준편차 1). 적용 후 무효 값 = 0. 통계·해시는 `normalization-statistics.json`.

## Ablation(실제 결과, Test Macro F1 · LSTM 동일 구조)

| Feature | Val Macro F1 | Test Macro F1 |
|---|---|---|
| COORDS | 0.768 | 0.711 |
| ANGLES | 0.842 | 0.770 |
| COORDS_ANGLES | 0.873 | 0.661 |
| FULL | 0.906 | 0.800 |

속도·Mask를 더한 FULL이 Validation·Test 모두 가장 좋았다. COORDS_ANGLES는 Validation은 높았지만 Test는 가장 낮아(0.661) Test 참여자 6명에서의 변동이 크다는 점을 보여 준다 — 작은 차이를 일반화된 결론으로 보지 않는다.
