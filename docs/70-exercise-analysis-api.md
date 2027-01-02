# 70. 운동 동작 분석 API

기본 경로 `/api/v1`. 인증 쿠키 + CSRF(POST). 역할 거부는 403, 리소스·담당 관계 거부는 404(`ACCESS_DENIED` 감사 기록).

## 촬영·작업

| 메서드 | 경로 | 역할 | 설명 |
|---|---|---|---|
| GET | `/exercise-analysis/catalog` | PATIENT, THERAPIST | 사용 중 정의가 있는 게시 운동: 측면·측면별 촬영 방향·Metric·관절 |
| POST | `/pose-sessions` | PATIENT, THERAPIST | STEP 08 세션 + `exerciseTemplateId`·`analyzedBodySide`(함께 지정). 정의가 지원하지 않는 촬영 방향 400 |
| POST | `/analysis/jobs` | THERAPIST | `{analysisType:"MOTION_ANALYSIS", patientId, motionSessionId, referenceMotionId?, reanalyze?}` + `Idempotency-Key` → 202 |
| GET | `/analysis/jobs/:id` | 작업 소유 범위 | 상태 폴링(STEP 07 간격 규칙) |

작업 생성 오류: `EXERCISE_SESSION_NOT_ANALYZABLE`(422: 미완료·좌표 없음·운동/측면/방향 미지정), `EXERCISE_ANALYSIS_NOT_SUPPORTED`(422: 정의 없음·측면/방향 미지원), `CONSENT_REQUIRED`(403: 카메라·AI 처리·좌표 저장), `RESOURCE_CONFLICT`(409: 세션당 진행 중 분석 1개 — 동시 요청도 500 없이 409/같은 작업). 같은 세션·정의·기준·알고리즘 버전의 진행/성공 작업이 있으면 그 작업(`replayed: true`).

## 결과

| 메서드 | 경로 | 역할 | 설명 |
|---|---|---|---|
| GET | `/patients/me/exercise-analysis-results` | PATIENT | 공개된 결과만 |
| GET | `/patients/:patientId/exercise-analysis-results` | THERAPIST(담당) | 목록 |
| GET | `/exercise-analysis-results/:id` | PATIENT(공개분), THERAPIST | 상세(시계열 제외, 검토 이력) |
| GET | `/exercise-analysis-results/:id/repetitions` | 〃 | 반복 목록 |
| GET | `/exercise-analysis-results/:id/time-series` | 〃 | RustFS 시계열 — SHA-256 불일치면 503(반환 안 함) |
| GET | `/exercise-analysis-results/compare?currentId&previousId?` | 〃 | 직전(또는 지정) 결과와 수치 차이 `delta = current − previous`, 상태 COMPARABLE / COMPARISON_LIMITED / NOT_COMPARABLE + 사유 |
| POST | `/exercise-analysis-results/:id/review` | THERAPIST | `{decision: REVIEWED|REJECTED, note?}` 이력 추가(결과 불변) |
| POST | `/exercise-analysis-results/:id/publish` | THERAPIST | 최근 검토가 REVIEWED일 때만(아니면 409 `EXERCISE_REVIEW_REQUIRED`) |

동의(AI 처리·좌표 저장) 철회 시 치료사 조회도 404이고, 치료사 목록은 기록만 남고 반복 횟수·각도 범위는 null이다(`valuesHidden: true`). 비교 규칙: 측면·운동·지표가 다르면 NOT_COMPARABLE(delta 없음), 정의 해시·기준·Pose 모델·알고리즘 세부 버전이 다르거나 품질 제한·검토 제외가 있으면 COMPARISON_LIMITED. 횟수 판정 불가면 반복 횟수는 비교하지 않는다(0으로 대체 안 함). 카메라 위치 동일 여부는 확인할 수 없어 항상 `CAMERA_POSITION_UNVERIFIED`.

## 분석 정의·기준 동작(치료사)

| 메서드 | 경로 | 설명 |
|---|---|---|
| GET/POST | `/exercise-analysis/definitions` | 새 버전 생성(THERAPIST_DEFINED_CONFIG만, 데모 출처 표기 400), 이전 버전 폐기. 임계값 순서·모르는 키 검증 |
| GET | `/exercise-analysis/definitions/:id` | 단건 |
| GET/POST | `/exercise-analysis/references` | 치료사 기준 동작 — 서버가 체크섬 계산, 버전 증가, 범위 밖 각도·미지원 방향 400 |
| POST | `/exercise-analysis/references/:id/retire` | 폐기(대기 중 작업은 실행 직전 재검증으로 실패) |

다른 기관의 정의·기준은 보이지 않는다. Swagger·로그·감사에 좌표·토큰·비밀번호를 남기지 않는다.

## 내부(Worker → FastAPI)

`POST /internal/v1/analysis/execute` (내부 Token). 요청에는 정의 스냅샷(+해시)·기준(+체크섬)·chunk 참조(키·SHA-256)만 담고 사용자 JWT는 보내지 않는다. 응답은 `ExerciseMotionAnalysisOutput` 계약(JSON Schema)으로 검증하며, 정의 해시·세션 ID 불일치나 `inputSource` 변경(SERVER_MODEL 등)은 저장하지 않는다.
