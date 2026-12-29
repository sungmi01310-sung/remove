# 56. 자세 측정 알고리즘(Metric 정의 1.0.0)

공통: 모든 좌표는 IMAGE_CARTESIAN 픽셀(문서 55). 각도는 도(°), `atan2` 범위 (−180°, 180]. 길이가 ε(1e−9) 이하인 벡터, 비유한 결과는 계산하지 않고 측정 불가(null + 사유)로 둔다. 표시 반올림은 화면에서만 한다.

관절 인덱스: 0 NOSE · 7 LEFT_EAR · 8 RIGHT_EAR · 11 LEFT_SHOULDER · 12 RIGHT_SHOULDER · 23 LEFT_HIP · 24 RIGHT_HIP

기준 길이: 정면 `ref = ‖S − H‖`(S = 어깨 중심 (L11+R12)/2, H = 엉덩이 중심 (L23+R24)/2), 측면 `ref = ‖S_side − H_side‖`(선택한 측면의 어깨–엉덩이). `ref < 0.05 × min(width, height)`이면 `ZERO_REFERENCE_LENGTH`.

| 코드 | 촬영 | 관절 | 공식 | 단위 | 부호 |
|---|---|---|---|---|---|
| SHOULDER_TILT_DEG | 정면 | 11, 12 | `atan2(L.y − R.y, |L.x − R.x|)` | ° | + 왼쪽 어깨 Landmark가 영상상 높음 |
| SHOULDER_HEIGHT_OFFSET_RATIO | 정면 | 11, 12, 23, 24 | `(L.y − R.y) / ref` | 비율 | + 왼쪽이 높음 |
| HIP_LINE_TILT_DEG | 정면 | 23, 24 | `atan2(Lh.y − Rh.y, |Lh.x − Rh.x|)` | ° | + 왼쪽 엉덩이 Landmark가 높음 |
| HIP_HEIGHT_OFFSET_RATIO | 정면 | 11, 12, 23, 24 | `(Lh.y − Rh.y) / ref` | 비율 | + 왼쪽이 높음 |
| FRONT_TRUNK_LEAN_DEG | 정면 | 11, 12, 23, 24 | `V = S − H`, `atan2(V.x, V.y)` | ° | + 원본 영상 오른쪽 |
| TRUNK_LATERAL_OFFSET_RATIO | 정면 | 11, 12, 23, 24 | `(S.x − H.x) / ref` | 비율 | + 어깨 중심이 영상 오른쪽 |
| HEAD_TILT_2D_DEG | 정면 | 7, 8 | `atan2(Le.y − Re.y, |Le.x − Re.x|)` | ° | + 왼쪽 귀 Landmark가 높음 |
| SIDE_HEAD_SHOULDER_OFFSET_RATIO | 측면 | 같은 쪽 귀·어깨·엉덩이 | `sign × (E.x − S.x) / ref_side` | 비율 | + 귀가 어깨보다 전방 |
| SIDE_HEAD_SHOULDER_IMAGE_OFFSET_RATIO | 측면 | 같은 쪽 귀·어깨·엉덩이 | `(E.x − S.x) / ref_side` | 비율 | + 영상 오른쪽(전후 해석 없음) |
| EAR_SHOULDER_LINE_ANGLE_DEG | 측면 | 같은 쪽 귀·어깨 | `V = E − S`, `atan2(V.y, sign × V.x)` | ° | 전방 수평 0°, 수직 위 90° |
| SIDE_TRUNK_LEAN_DEG | 측면 | 같은 쪽 어깨·엉덩이 | `V = S − H`, `atan2(sign × V.x, V.y)` | ° | + 어깨가 엉덩이보다 전방 |

`sign`(대상자가 바라보는 방향): IMAGE_RIGHT = +1, IMAGE_LEFT = −1. 사용자가 선택하지 않으면(UNKNOWN) 전후 방향이 필요한 Metric은 `CAPTURE_DIRECTION_UNKNOWN`으로 측정 불가이고, 영상 기준 값(`SIDE_HEAD_SHOULDER_IMAGE_OFFSET_RATIO`)만 계산한다.

## 측정 불가 조건(값 null + 사유)

| 사유 | 조건 |
|---|---|
| NO_POSE | 사람 미검출·프레임 크기/시간 오류 |
| INVALID_COORDINATE | 비유한 좌표·결과 |
| LOW_VISIBILITY | 필수 관절 visibility 또는 presence < 0.5(값이 제공된 경우만 — 미제공을 임의 값으로 가정하지 않음) |
| OUT_OF_FRAME | 필수 관절이 화면 밖(0~1 밖) |
| ZERO_REFERENCE_LENGTH | 기준 길이 < 짧은 변의 5% |
| NARROW_BASELINE | 정면 좌우 점 수평 거리 < 너비의 2%(정면이 아니거나 고개를 돌린 경우 등) |
| CAPTURE_DIRECTION_UNKNOWN | 측면 전후 Metric인데 바라보는 방향 미지정 |

한 Metric이 불가해도 다른 Metric은 계산한다. 측정 불가를 0으로 저장하거나 이전 프레임 값을 복제하지 않는다.

## 명칭·범위 제한

- 엉덩이 Landmark는 MediaPipe 추정점이며 실제 골반 뼈 위치가 아니다(`HIP_*` 명칭 사용, PELVIS 명칭 미사용). STEP 03 설계 카탈로그의 `SHOULDER_TILT`·`PELVIS_TILT` 코드는 정의(골반 의미)가 달라 재사용하지 않았다.
- 귀–어깨 Metric은 C7 척추 Landmark가 없으므로 Craniovertebral Angle이 아니다. C7을 임의로 만들지 않는다.
- 몸통 중심점 이동은 무게 중심·체중 분포 추정이 아니다.
- 머리 기울기는 2D 투영이라 머리 회전과 기울기가 섞일 수 있다. 귀 대신 눈 좌표로 자동 대체하지 않는다(다른 정의는 다른 Metric·버전으로만).
- 거북목·척추측만증·골반 틀어짐·디스크·부상 위험·회복률·정상 여부를 판정하지 않는다.

## Metric Registry

`app/analysis/posture/registry.py`의 `MetricDefinition`(코드·표시 이름·단위·허용 촬영 방향·방향별 필수 관절·부호 정의·기준 길이 필요 여부·전후 방향 필요 여부·좌표계·버전). TS 계약(`POSTURE_METRIC_DEFINITIONS`)과 같은지 Python 테스트가 확인한다. 지원하지 않는 Metric은 계산하지 않는다.

## 구현 두 가지

- `compute_frame_metrics`(NumPy 벡터화, 서비스 경로)와 `compute_frame_metrics_loop`(스칼라 geometry 함수 루프, 참조)는 같은 정의다. 무작위 흔들림·가림·미검출이 섞인 입력에서 값(상대 오차 1e−12)과 사유가 같음을 테스트한다.
