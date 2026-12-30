# 85. STEP 12 개요 — AI 보행 분석(Gait Analysis Engine)

## 목적

STEP 08에서 저장한 브라우저 MediaPipe 좌표로 **보행 동작을 분석하는 Geometry·Signal Processing 엔진**을 직접 구현한다.
걸음 수만 세지 않고 다음을 한다.
- 시계열 전처리, 보행 구간·진행 방향 검증
- 보행 주기 추정(Autocorrelation·FFT), 이벤트 후보 검출(Peak)·검증, 발별 상태 머신
- Step/Stride/Cadence, Stance/Swing Proxy
- 관절 각도 주기 통계, 시간 정규화 Waveform
- 좌우 비교, 측정 변동성, Metric별 품질 관리

학습 모델이 아니다(`GEOMETRY_ALGORITHM`). STEP 11 운동 분류 모델(Synthetic 전용·EXPERIMENTAL)은 연결하지 않았다. 보행은 그 모델의 지원 클래스가 아니다.

## 의료 안전 범위

- 결과는 단일 카메라 영상 좌표로 추정한 관찰값이다.
  - 보행 장애 진단, 파킨슨병·뇌졸중 판단, 낙상 위험 평가, 정상/비정상 판정, 보행 점수, 처방은 **구현하지 않았다**.
- 발 접촉·이탈은 `INITIAL_CONTACT_PROXY`·`FOOT_OFF_PROXY`다. 영상 운동학 Signal로 추정한 값이며 지면 반력·체중 부하·센서 측정값이 아니다.
- 거리 단위는 `PIXEL`·`BODY_SCALE_RATIO`만 쓴다. 공간 보정이 없으므로 `STEP_LENGTH_CM`·`STRIDE_LENGTH_CM`·`WALKING_SPEED_MPS`는 비활성이다(Metric Registry에 `enabled=false`로 등록).

## Branch·CI 정리(STEP 12 시작 전)

| 항목 | 결과 |
|---|---|
| STEP 10 main CI 실패(`dc96048`, run 52655791721) | 원인 3가지(Pose E2E 09, Pipeline E2E 05, AI Server parity fixture)를 `step11` 브랜치에서 수정 |
| `step11` 최종 CI | run 52675527034 — 7개 job 성공 |
| main 통합 | 사용자 승인("어 올려") 후 `step11` → main **fast-forward**(`2fccc8e`, 충돌 없음, 강제 push 없음) |
| 통합 기준 main CI | run 52676638605 — 7개 job 성공 |
| Migration 충돌 | 없음(main = step11) |
| `step12` 브랜치 | 통합된 main(`2fccc8e`)에서 생성 |

STEP 11 상태는 그대로 `COMPLETED_PARTIALLY_VERIFIED`다(Synthetic 전용 모델, 실제 사람 미검증).

## 문서

| 번호 | 내용 |
|---|---|
| 86 | 아키텍처·처리 흐름(Mermaid) |
| 87 | 촬영 프로토콜·좌표 변환·진행 방향·보행 구간 |
| 88 | 보행 이벤트 검출 알고리즘·상태 머신(참고 연구와 차이) |
| 89 | Signal 전처리·Smoothing·Autocorrelation·FFT |
| 90 | Step·Stride·Cadence·Stance/Swing·관절 각도·시간 정규화·좌우 비교·변동성 |
| 91 | API·DB·Worker·권한 |
| 92 | 평가(수학 Fixture·Synthetic·실제 MediaPipe·Ground Truth 형식·방법 비교) |
| 93 | 성능 벤치마크 |
| 94 | STEP 12 개발 결과 보고 |
