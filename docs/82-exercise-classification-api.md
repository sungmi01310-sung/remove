# 82. 운동 분류 API · DB · 개인정보

기본 경로 `/api/v1`(Swagger 태그 `Exercise Classification`). 역할 거부 403, 리소스·담당·동의·미공개 404(`ACCESS_DENIED` 감사).

## 작업

| 메서드 | 경로 | 역할 | 설명 |
|---|---|---|---|
| POST | `/analysis/jobs` `{analysisType:"EXERCISE_CLASSIFICATION", patientId, motionSessionId, reanalyze?}` + Idempotency-Key | THERAPIST(담당) | 완료된 좌표 기록만. 서버가 사용 가능 모델을 조회해 **모델 ID·패키지 체크섬을 작업에 고정**. 모델 없음 → 422 `MODEL_UNAVAILABLE`(details에 사유). 같은 세션·같은 모델 → 같은 작업(`replayed`). 세션당 진행 중 분석 1개(409). 클라이언트는 모델·기준·확인 ID를 보낼 수 없음(400) |
| POST | `/analysis/jobs` `{analysisType:"MOTION_ANALYSIS", …, classificationConfirmationId}` | THERAPIST | STEP 10 연동: 운동이 지정되지 않은 세션을 치료사 확인 이력의 운동·측면으로 분석(세션 행은 바뀌지 않음). 거부 확인·다른 세션 확인·이미 운동이 있는 세션은 400 |

## 결과·확인·검토·공개

| 메서드 | 경로 | 역할 | 설명 |
|---|---|---|---|
| GET | `/patients/me/exercise-classification-results` | PATIENT | 공개된 결과만 |
| GET | `/patients/:patientId/exercise-classification-results` | THERAPIST | 목록(판정·예측·점수·모델·Synthetic 여부·지정 운동 비교·최근 확인) |
| GET | `/exercise-classification-results/:id` | PATIENT(공개)·THERAPIST | 상세(모델 출력 원문·확인·검토 이력) |
| GET | `/exercise-classification-results/:id/windows` | 〃 | Window별 예측 |
| POST | `/exercise-classification-results/:id/confirmations` | THERAPIST | `{decision: CONFIRMED_PREDICTION|MANUAL_SELECTION|REJECTED_PREDICTION, exerciseTemplateId?, analyzedBodySide?, note?}` — 사용 중 분석 정의가 측면·세션 촬영 방향을 지원해야 함. 예측 수용은 확정(CLASSIFIED)된 같은 종류만 |
| POST | `/exercise-classification-results/:id/reviews` | THERAPIST | 검토 이력 추가(모델 출력 불변) |
| POST | `/exercise-classification-results/:id/publications` | THERAPIST | 최근 검토 REVIEWED일 때만(409 `CLASSIFICATION_REVIEW_REQUIRED`) |

`assignedMatch`: 세션에 촬영 시 지정된 운동이 있으면 예측과 비교해 `MATCH`/`EXERCISE_TYPE_MISMATCH`, 없으면 `NO_ASSIGNED_EXERCISE`(표시만 — 자동 변경 없음).

## 모델 정보(개인정보 없음)

| 메서드 | 경로 | 역할 |
|---|---|---|
| GET | `/ai-models/exercise-classification` | ADMIN·THERAPIST — 서빙 상태·레지스트리·평가 요약 |
| GET | `/ai-models/exercise-classification/:version` | 〃 |
| GET | `/ai-models/exercise-classification/:version/evaluation` | 〃 |

모델 파일 다운로드·온라인 학습·모델 승격 API는 없다(승격은 개발 CLI + 정책 검사).

## 결과 계약(ExerciseClassificationOutput, Pydantic ↔ TS 동기화·JSON Schema·Fixture 검증)

schemaVersion, engineName, motionSessionId, **inputSource**(원본 좌표 출처 — CLIENT_MODEL 유지), inputPoseModelVersion, inputArtifactHash, **classificationSource=SERVER_TRAINED_MODEL**, classificationModelId·Version·Checksum, modelWeightsChecksum, modelArchitecture, modelStatus, trainingDataSource, datasetVersion, evaluationStatus, featureVersion·featureSet·featureSchemaHash, classificationStatus, predictedExerciseType(CLASSIFIED일 때만), predictedScore, scoreMargin, top2Class·top2Score, windowAgreement, scoreCalibrationStatus, temperature, thresholds, classScores, windowPredictions, observationSummary, qualityFlags, limitations, recommendedNextAction(CONFIRM_EXERCISE_TYPE·RECORD_MORE_DATA·SELECT_EXERCISE_MANUALLY·REVIEW_REQUIRED — 화면 작업 안내일 뿐), inferenceDevice, inferenceTimeMs, timingsMs.
Worker는 응답을 다시 검증한다: 세션·고정 모델 일치, 좌표 출처 불변(SERVER_MODEL로 바꾼 응답 거부), 확정 규칙, 점수 범위, 진단·처방·confidence 필드 금지.

## DB(마이그레이션 `20270102010000_step11_enum_values`, `20270102010100_step11_exercise_classification`)

- `ai_job_type` += `EXERCISE_CLASSIFICATION`, `audit_action` += 확인·검토·공개·조회 4종(enum은 별도 트랜잭션)
- `analysis_results` += classification_model_id, classification_model_checksum, classification_status, predicted_exercise_type(Window 예측 등 원문은 기존 `details` JSON — 작은 크기). CHECK: 분류 결과는 details·촬영 방향·입력 해시·모델 ID·체크섬·상태 필수, **CLASSIFIED ⇔ 예측 클래스 존재**, 분류 컬럼은 분류 결과에서만
- `ai_jobs_target_matches_type_chk`에 EXERCISE_CLASSIFICATION → motion_session_id 필수 추가
- 새 테이블 `exercise_classification_confirmations`(추가만 — STEP 07 불변 트리거 재사용): decision·예측 스냅샷·선택 운동·종류·측면·메모·확인자. REJECTED는 운동 없음, 그 외는 운동·종류·측면 필수(CHECK)
- 검토·공개는 기존 `analysis_result_reviews`·`analysis_result_publications` 재사용. 결과 행 불변(기존 트리거). 모델 가중치는 DB에 저장하지 않음
- 데이터 삭제·Reset 없음. 적용 후 `db:drift` 차이 없음

## 비동기 파이프라인

NestJS → Outbox → BullMQ → Worker → FastAPI → PyTorch → PostgreSQL(STEP 07 그대로: 멱등 키·재시도·타임아웃·취소·Lease·Fencing·중복 결과 방지). 모델 버전 고정: 작업 입력에 modelId·packageChecksum 저장 → 실행 시 서버 모델과 다르면 `MODEL_VERSION_MISMATCH`(재시도 불가) → 모델이 바뀌어도 기존 작업 결과의 재현성 유지. 프레임마다 작업을 만들지 않는다(완료된 세션 단위).

## 권한·개인정보

- 환자: 본인 공개 결과만. 치료사: 같은 기관 활성 담당 환자만(분류 요청·확인·검토·공개). ADMIN: 결과·좌표 접근 불가, 모델 정보만
- 동의(카메라·AI 처리·좌표 저장) 확인 시점: 작업 생성 → Worker 실행 직전 → 결과 저장 직전(트랜잭션 FOR SHARE) → 조회·확인·공개. 철회 시 치료사 조회도 404이고, 치료사 목록에서는 예측·점수·치료사 확인을 비운다(`valuesHidden: true`)
- 일반 환자 분석 결과를 학습 데이터에 자동 편입하지 않는다. Experiment Tracking·CI 로그에는 Synthetic 데이터만 있다(환자 정보 없음)
