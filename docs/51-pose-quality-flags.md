# 51. Pose 품질 플래그·추적 상태 (STEP 08)

> 품질 플래그는 **촬영 환경·모델 추적 품질 안내**다. 신체 상태·질환·운동 수행 능력을 판정하지 않는다. 관절이 보이지 않는 것은 의학적 판단이 아니다.

| 플래그 | 조건(엔지니어링 설정, 의료 기준 아님) |
|---|---|
| `NO_POSE` | 사람 미검출. 좌표 null |
| `LOW_VISIBILITY` | visibility < 0.5인 관절이 하나 이상 |
| `MISSING_LANDMARKS` | 모델 결과 관절 수 ≠ 33 |
| `OUT_OF_FRAME` | 정규화 좌표가 0~1 밖(좌표는 잘라내지 않음) |
| `PARTIAL_BODY` | 어깨·엉덩이·무릎·발목 8개 중 보이고 화면 안에 있는 비율 < 100% |
| `MULTIPLE_POSES_DETECTED` | 2명 이상(현재 numPoses=1이라 발생하지 않음, 계약 예약) |
| `INVALID_COORDINATES` | 유한하지 않은 값 등 |
| `FRAME_GAP` | 기록 간격이 기록 주기의 3배 초과(누락 프레임을 만들어 채우지 않음) |
| `STALE_RESULT` | 예약(현재 늦은 결과는 버림) |

추적 상태(화면 표시): `TRACKING`(주요 관절 사용 가능 비율 ≥ 0.8) / `PARTIAL_TRACKING` / `NO_POSE`. 브라우저(`landmark-processing.ts`)와 Python(`pose_estimation.py`)이 같은 규칙을 쓰며 양쪽 단위 테스트가 있다.

- 화면 안내 문구는 촬영 위치 안내(예: "카메라를 연결해주세요", 전신이 보이도록 거리 조절)이며 진단·처방 문구를 쓰지 않는다.
- 화면 표시용 EMA 평활은 표시 전용이며 저장 좌표(원본)는 바꾸지 않는다.
- 서버는 저장 프레임의 플래그 개수를 `quality_summary`로 집계한다(검출 프레임 수 포함). 점수화하지 않는다.
