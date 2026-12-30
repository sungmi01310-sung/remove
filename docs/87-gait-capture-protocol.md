# 87. 보행 촬영 프로토콜·좌표 변환·진행 방향·보행 구간

## 촬영 프로토콜(기록 세션에 저장 — 사용자 선택)

| 필드 | 값 | 비고 |
|---|---|---|
| `captureView` | FRONT · BACK · LEFT_SIDE · RIGHT_SIDE · UNKNOWN | BACK은 보행 기록에서만 허용(서버 검증) |
| `walkingDirection` | IMAGE_LEFT_TO_RIGHT · IMAGE_RIGHT_TO_LEFT · TOWARDS_CAMERA · AWAY_FROM_CAMERA · UNKNOWN | `walkingMode`와 함께(DB CHECK) |
| `walkingMode` | OVERGROUND · TREADMILL · UNKNOWN | 운동 지정(exerciseTemplateId)과 배타 |
| `cameraMirrored` | 화면 거울 표시 여부 | 측정 좌표는 원본 추론 입력 기준(뒤집지 않음) |
| 좌표계·모델 | `IMAGE_CARTESIAN_PX`, STEP 08 Pose 모델 정보(이름·변형·체크섬) | 결과 provenance에 보존 |
| `calibrationStatus` | `UNCALIBRATED` | 공간 보정 없음 |
| 기록 FPS | 30(보행 모드) | 자세·운동 기록은 10. 엔진 최소 관측 FPS가 12이기 때문 |

**MVP 분석 지원**: 고정 카메라에서 측면(LEFT_SIDE·RIGHT_SIDE)으로 촬영한 직선 보행. 진행 방향은 영상 좌우, 보행 모드는 OVERGROUND.
- 정면·후면·카메라 쪽/반대쪽 진행·트레드밀은 별도 검증 프로토콜이 없다. 기록은 저장되지만 결과는 `UNSUPPORTED_PROTOCOL`이고 Metric을 만들지 않는다.

촬영 화면 안내 항목:
- 한 사람만 촬영
- 발목·뒤꿈치·발끝이 보이는지 실시간 표시
- 선택한 촬영·진행 방향, 카메라·Landmark 상태
- 추론 FPS(12 미만 경고), 기록 경과 시간, 시작·종료

걸음 수·시간은 지정하지 않는다.

## 동의(STEP 08 정책 재사용)

| 동의 | 사용 시점 |
|---|---|
| A 카메라 · B AI 처리 · C 좌표 저장 | 작업 생성, Worker 실행 전, 저장 직전(FOR SHARE), 조회·시계열·검토·공개 시점 |
| D 원본 영상 저장 | 계속 비활성 — 영상은 서버로 보내지 않는다 |

## Landmark

MediaPipe 33점 중 다음을 쓴다(STEP 08 계약 인덱스):
- 11·12 어깨
- 23·24 엉덩이, 25·26 무릎, 27·28 발목, 29·30 뒤꿈치, 31·32 발끝

해부학적 LEFT/RIGHT는 **Landmark 인덱스로만** 정한다. 화면에서 어느 쪽에 있는지로 정하지 않는다.
사용 조건은 STEP 08과 같다: visibility·presence ≥ 0.5, 좌표가 화면 안.

## 좌표 변환(STEP 09·10 공통 변환 재사용)

```
xPixel = normalizedX × imageWidth            yPixel = −normalizedY × imageHeight
hipCenter = (leftHip + rightHip) / 2          (한쪽만 보이면 그 점 — 사용 횟수 singleHipFallbackFrames 기록)
shoulderCenter = (leftShoulder + rightShoulder) / 2
torsoScale = ‖shoulderCenter − hipCenter‖     (픽셀, 프레임별)
directionSign = +1 (영상 왼쪽→오른쪽) / −1 (오른쪽→왼쪽)
heelRelativeX = directionSign × (heelX − hipCenterX)
heelRelativeNormalized = heelRelativeX / representativeTorsoScale
```

- `representativeTorsoScale`은 유효 프레임 torsoScale의 중앙값이다(정책 `SESSION_MEDIAN_TORSO_SCALE`).
- (Q3−Q1)/median이 0.25를 넘으면 `TORSO_SCALE_UNSTABLE`로 표시한다(원근 변화·추정 불안정).
- torsoScale은 영상 추정 기준 길이일 뿐이며 cm·m가 아니다.

## 진행 방향 검증(`direction.py`)

첫 프레임과 마지막 프레임만 비교하지 않는다.
1. **Theil–Sen 강건 회귀:** hipCenterX ~ 시간의 기울기(몸통 길이/초)를 구한다. 메모리가 O(n²)이므로 세션이 길면 균등 간격으로 뽑은 최대 500점을 쓴다(결정적).
2. **순수 이동량:** 기울기 × 관측 시간 / torsoScale.
3. **부호 일관성:** 500 ms 창 단위로 속도를 구해, 이동 창 중 전체 방향과 부호가 같은 비율을 본다.
4. **방향 전환:** 선택 방향과 반대 부호인 이동이 300 ms 이상 이어지면 방향 전환으로 본다.

| 상태 | 조건 | 처리 |
|---|---|---|
| STATIONARY | 이동 창 < 20% 또는 순수 이동량 < 몸통 1배 | 방향 종속 Metric 계산 안 함(INSUFFICIENT_DATA) |
| TURN_DETECTED | 반대 방향 이동 ≥ 300 ms | 유효 보행 구간만 분석, LIMITED |
| DIRECTION_UNCERTAIN | 일관성 < 0.8 | 계산 안 함 |
| DIRECTION_MISMATCH | 관측 방향 ≠ 선택 방향 | 계산 안 함 |
| DIRECTION_CONFIRMED | 그 외 | 분석 |

카메라 자체가 움직이면 신체 중심 이동이 실제 진행 방향이라는 보장이 없다. 이 엔진은 카메라 움직임을 확인할 수 없으므로 항상 `CAMERA_MOTION_NOT_VERIFIABLE`을 기록한다.

## 보행 구간(`walking_segments.py`)

관측 구간 안의 10 ms 격자마다 상태를 붙인다.
- `LOST_TRACKING`: 골반 중심이 없음
- `STOPPED`: |진행축 속도| < 0.25 몸통/초
- `TURNING`: 선택 방향과 반대로 이동
- `WALKING_CANDIDATE`: 그 외 이동

`WALKING_CANDIDATE` 구간은 다음을 모두 만족해야 `VALID_WALKING_SEGMENT`가 된다.
- 길이 ≥ 2 s
- 발 교대 근거: 좌우 뒤꿈치 차이의 부호 변화 ≥ 2. 차이 Signal 관측이 50% 미만이면 한 발 뒤꿈치 Peak ≥ 2로 대체한다.

첫 보행 이전의 `STOPPED`는 `PREPARATION`으로 표시한다. 다리 한 번 움직임이나 제자리 다리 흔들기(골반 정지)는 보행으로 확정하지 않는다.

모든 임계값은 기술 검증용 엔지니어링 설정이다. 의료 기준이 아니며, `algorithmConfigHash`로 버전을 관리한다.
