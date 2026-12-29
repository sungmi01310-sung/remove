# 60. 치료사 검토·환자 공개·이전 결과 비교 (STEP 09)

## 1. 검토·공개 상태

```mermaid
stateDiagram-v2
  [*] --> NOT_REVIEWED: 분석 결과 저장(비공개)
  NOT_REVIEWED --> REVIEWED: 검토 완료
  NOT_REVIEWED --> REJECTED: 검토 제외
  REVIEWED --> REJECTED: 재검토(이력 추가)
  REJECTED --> REVIEWED: 재검토(이력 추가)
  REVIEWED --> PUBLISHED: 환자 공개(최근 검토가 REVIEWED)
  PUBLISHED --> PUBLISHED: 재공개 요청(멱등)
```

- 결과(`analysis_results`)는 불변. 검토는 `analysis_result_reviews`(추가만, 수정·삭제 트리거 차단), 공개는 `analysis_result_publications`(결과당 1건, 수정 불가)에 남긴다. 현재 검토 상태 = 최근 검토 결정.
- 치료사 검토는 원본 알고리즘 출력을 덮어쓰지 않는다. 검토 완료는 측정 품질·촬영 조건 확인 기록이며 **임상적 유효성 인증이 아니다**.
- 공개 취소는 구현하지 않았다(제한사항).
- 환자는 공개된 본인 결과만 조회. ADMIN은 결과 API 403, 작업 결과 API 404(작업 상태만).
- 감사: `POSTURE_RESULT_REVIEWED`(결정·메모 유무만), `POSTURE_RESULT_PUBLISHED`, 조회 `AI_RESULT_VIEWED`.

## 2. 비교 조건

```mermaid
flowchart TD
  A[현재 결과 + 이전 결과] --> B{같은 환자?}
  B -- 아니오 --> X[404]
  B -- 예 --> C{촬영 방향·프로토콜·좌표 스키마 같음,<br/>알고리즘 주 버전 같음?}
  C -- 아니오 --> N[NOT_COMPARABLE]
  C -- 예 --> D{모델 변형·체크섬·알고리즘 세부 버전·바라보는 방향 같음,<br/>두 결과 SUFFICIENT_DATA, 검토 제외 없음?}
  D -- 아니오 --> L[COMPARISON_LIMITED + 사유]
  D -- 예 --> K[COMPARABLE]
```

- Metric별: 단위가 다르거나 한쪽 값이 없으면 NOT_COMPARABLE(delta 없음). 한쪽이 LIMITED면 COMPARISON_LIMITED.
- `delta = current − previous`(영상 기준 측정값의 수치 차이). 예: 5.7° → 3.2° = −2.5°.
- 카메라 위치·높이·거리·회전이 같았는지는 확인할 수 없으므로 `CAMERA_POSITION_UNVERIFIED`를 항상 사유에 표시한다.
- 개선율·회복률·정상화·치료 효과 같은 해석을 만들지 않는다. 반복 측정 변동성(측정 오차)을 평가하지 않았으므로 작은 차이를 의미 있는 변화로 단정하지 않는다(응답 `note`).
- previousId가 없으면 같은 환자·같은 촬영 방향의 직전 결과(환자는 공개된 결과만).
