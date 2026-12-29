# 58. 촬영 프로토콜 (capture protocol 1.0)

## 1. 촬영 방향

| 값 | 의미 | 계산 Metric |
|---|---|---|
| FRONT | 정면(대상자가 카메라를 봄) | 정면 7개 |
| LEFT_SIDE | 왼쪽 몸이 카메라 쪽 | 왼쪽 관절로 측면 4개 |
| RIGHT_SIDE | 오른쪽 몸이 카메라 쪽 | 오른쪽 관절로 측면 4개 |
| UNKNOWN | 선택 안 함 | 없음 — 분석 요청 시 422 `POSTURE_SESSION_NOT_ANALYZABLE(CAPTURE_VIEW_UNKNOWN)` |

- **사용자가 기록 전에 선택**한다(기본값 미지정). 서버가 FRONT/SIDE를 가정하지 않는다. 기존(STEP 08) 기록은 촬영 방향이 없으므로 UNKNOWN으로 보고 분석하지 않는다(새로 촬영).
- 측면은 '대상자가 바라보는 방향'(원본 영상 기준 IMAGE_LEFT/IMAGE_RIGHT/UNKNOWN)을 추가로 선택한다. 정면에서 바라보는 방향을 지정하면 400.
- 선택값이 실제 촬영과 맞는지 완전히 확인할 수 없으므로 결과에 '사용자 선택'임을 표시하고, 좌표로 가능한 범위만 확인해 `CAPTURE_PROTOCOL_MISMATCH`를 표시한다(문서 57 §4).
- 한 세션은 한 촬영 방향만 가진다. 서로 다른 방향의 프레임을 하나의 대표값으로 합치지 않는다.

## 2. 저장되는 메타데이터

`motion_sessions`: `capture_view`, `facing_direction`, `capture_protocol_version`, `camera_mirrored`(+ STEP 08의 모델 변형·버전·체크섬·실제 해상도·기록 FPS). 분석 결과에는 촬영 방향·프로토콜 버전·바라보는 방향·거울 표시·실제 기록 FPS·기록 시간이 함께 저장된다. 카메라 Roll 보정(`cameraRollCalibration`)은 구현하지 않았고 `CAMERA_ROLL_UNVERIFIED`로 표시한다.

## 3. 촬영 안내(화면)

카메라를 고정 · 촬영 중 방향 유지 · 측정 부위가 모두 보이게 · 한 사람만 · 같은 거리·높이 · 비교 측정은 이전과 같은 환경. 카메라 회전·원근 왜곡이 측정값에 영향을 줄 수 있으며, 화면 거울 표시는 측정에 영향을 주지 않는다.

## 4. 측정 시간

준비 2초 + 분석 5초(10 FPS 목표 → 분석 구간 약 51프레임). 실제 기록 FPS·간격은 결과 품질에 기록한다.
