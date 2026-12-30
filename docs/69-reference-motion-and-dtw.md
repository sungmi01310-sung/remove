# 69. 기준 동작 버전 관리와 DTW

## 기준 동작(Reference Motion)

| source | 의미 | 화면 표시 |
|---|---|---|
| SYNTHETIC_REFERENCE | 수식(코사인)으로 만든 기술 검증 곡선 | 「합성 기준(기술 시연용)」 · TECHNICAL_DEMO_ONLY |
| CONSENTED_DEMO_REFERENCE | 동의받은 데모 참여자 기록 | 동의받은 시연 기준 |
| THERAPIST_APPROVED_REFERENCE | 치료사 승인 기준 | 치료사 승인 기준 |

- 불변 버전: 바꾸면 새 `referenceVersion`, 이전 버전은 폐기(`retired_at`). 결과에 referenceId·버전·체크섬을 남긴다
- `checksum = SHA-256(canonical JSON {angleMetric, samples, samplingIntervalMs})` — 서버가 계산, Worker·엔진이 다시 확인(불일치 = 실행 실패)
- 호환성: 운동 종류·각도 지표·규약·좌표계·정의 버전·알고리즘 주 버전·(설정 시) 촬영 방향/측면이 같아야 비교. 다르면 `REFERENCE_INCOMPATIBLE` + 사유, 없으면 `COMPARISON_NOT_AVAILABLE`(분석 자체는 정상 완료)
- 실제 환자 영상으로 「이상적 동작」을 만들지 않는다

## DTW (NumPy 직접 구현, `app/analysis/exercise/dtw.py`)

완료 반복마다 관찰 각도를 50ms 간격으로 재표본화해 기준 곡선과 비교한다.

```
c(i, j) = |r_i − o_j| / featureScaleDeg            (featureScale 90°)
D(i, j) = c(i, j) + min(D(i−1, j), D(i, j−1), D(i−1, j−1))
허용 셀: | i/(n−1) − j/(m−1) | ≤ windowRatio        (Sakoe-Chiba, 0.25)
rawDistance        = D(n, m)
normalizedDistance = rawDistance / pathLength       (단위 없음)
```

- 누적 비용은 반대각선(i + j = k) 단위로 벡터화(같은 대각선 셀은 서로 독립). 순수 Python 이중 루프 참조 구현과 결과 동일성 테스트
- 경로 backtrack은 단조·연속, 허용 띠 안(테스트)
- 길이 상한 `maxSequenceLength` 600, 허용 경로가 없으면 그 반복은 `COMPARISON_NOT_AVAILABLE(NO_ADMISSIBLE_PATH)`
- 결과: 반복별 raw/normalized 거리·경로 길이·시간 차·범위 차, 요약(중앙값·최소·최대), 첫 비교 반복의 정렬 표본·경로(그래프 E)

**거리를 0~100 점수·정확도·목표 달성으로 바꾸지 않는다.** 화면에도 단위 없는 거리 값과 「기술적 값」 안내만 표시한다.
