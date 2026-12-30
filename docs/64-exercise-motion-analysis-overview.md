# 64. STEP 10 운동 동작 분석 개요 (MOTION_ANALYSIS)

> 영상(브라우저 MediaPipe)에서 얻은 관절 좌표로 **관절 각도 시계열 · 반복 인식 · 기준 동작 비교(DTW)** 를 서버에서 계산한다.
> 진단·정상/비정상 판정·0~100 점수·처방·운동 수행 기록(ExercisePerformance)/재활 계획 자동 수정은 하지 않는다.

## 범위

| 항목 | 내용 |
|---|---|
| 엔진 | FastAPI `exercise-motion-analysis` (engineType `GEOMETRY_ALGORITHM`, 알고리즘 1.0.0) |
| 분석 유형 | `MOTION_ANALYSIS` (STEP 07 AIJob + Outbox → BullMQ → Worker → FastAPI) |
| 입력 | STEP 08에서 저장한 좌표 chunk(RustFS, SHA-256). 원본 영상은 전송·저장하지 않음(동의 D 비활성 유지) |
| 측정 종류 | `PROJECTED_2D_ANGLE`(영상 평면 투영 각도) · 좌표계 `IMAGE_CARTESIAN_PX` |
| 결과 | 불변 결과 행 + 시계열 아티팩트(RustFS gzip, SHA-256) · 검토/공개 이력 별도 |

## 지원 운동

| 운동 | Metric | 관절(왼/오) | 촬영 방향 | 규약 |
|---|---|---|---|---|
| ELBOW_FLEXION_EXTENSION | ELBOW_FLEXION_PROXY_DEG | 11-13-15 / 12-14-16 | 측정 쪽 측면 | 180° − 내부각 |
| KNEE_FLEXION_EXTENSION | KNEE_FLEXION_PROXY_DEG | 23-25-27 / 24-26-28 | 측정 쪽 측면 | 180° − 내부각 |
| LATERAL_ARM_RAISE | SHOULDER_ELEVATION_PROXY_DEG | 23-11-13 / 24-12-14 | 정면 | 어깨 꼭짓점 내부각 |

반복 인식 경계값(Hysteresis·Dwell·진폭·시간)은 **엔지니어링 설정(DEMO_ENGINEERING_CONFIG)** 이며 임상 목표가 아니다. 치료사는 새 정의 버전(THERAPIST_DEFINED_CONFIG)을 만들 수 있다.

## 처리 단계

1. 좌표 chunk 검증(SHA-256) → 프레임 배열
2. 관절 각도(atan2, 종횡비 보정 픽셀) — [66](66-joint-angle-algorithm.md)
3. 시계열 전처리: 타임스탬프 검증 · 구간 분리 · 제한적 보간 · 평활 · 각속도 — [67](67-motion-time-series-processing.md)
4. 상태 머신 반복 인식 · 분할 · 템포 · 일관성 — [68](68-repetition-state-machine.md)
5. 기준 동작 호환성 확인 · DTW — [69](69-reference-motion-and-dtw.md)
6. 품질 상태(VALID / LIMITED / INSUFFICIENT_DATA / UNSUPPORTED_PROTOCOL / NOT_ANALYZABLE)

## 문서

[65 아키텍처](65-exercise-analysis-architecture.md) · [66 관절 각도](66-joint-angle-algorithm.md) · [67 시계열](67-motion-time-series-processing.md) · [68 상태 머신](68-repetition-state-machine.md) · [69 기준 동작·DTW](69-reference-motion-and-dtw.md) · [70 API](70-exercise-analysis-api.md) · [71 검증](71-exercise-algorithm-evaluation.md) · [72 벤치마크](72-exercise-performance-benchmark.md) · [73 결과](73-step10-development-result.md)
