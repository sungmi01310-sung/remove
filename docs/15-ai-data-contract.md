# 15. AI 데이터 계약 (NestJS ↔ FastAPI, contract v1.0)

> STEP 03에서는 **구조와 검증 규칙만** 정의했습니다. 실제 추론 엔드포인트와 알고리즘은 해당 STEP(08~17)에서 구현하며, 이번 단계에서 가짜 추론 결과를 반환하는 API는 만들지 않았습니다.

## 1. 기준 파일과 동기화 방식

| 역할 | 파일 |
|---|---|
| **기준(source of truth)** | [apps/ai-server/app/schemas/contracts.py](../apps/ai-server/app/schemas/contracts.py) (Pydantic v2) |
| 생성 JSON Schema | [packages/shared-types/contracts/ai-contract.schema.json](../packages/shared-types/contracts/ai-contract.schema.json) — `python scripts/export_contract_schema.py` |
| TS 대응 타입 | [packages/shared-types/src/ai-contract.ts](../packages/shared-types/src/ai-contract.ts) |
| 공유 예제 | `packages/shared-types/contracts/fixtures/{valid,invalid}/*.json` (정상 9개 · 오류 15개) |

```mermaid
flowchart LR
    PY["contracts.py<br/>(Pydantic)"] -->|export| JS["ai-contract.schema.json"]
    PY -->|pytest| FX["fixtures valid/invalid"]
    JS -->|ajv| TST["TS 테스트"]
    FX --> TST
    TS["ai-contract.ts<br/>CONTRACT_KEYS"] --> TST
    EN["enums.ts"] --> TST
    PY -->|--check| DRIFT["스키마 drift 검사<br/>(pytest + CI)"]
```

| 검증 | 위치 | 결과 |
|---|---|---|
| 정상 예제는 Pydantic 통과 + camelCase 직렬화가 원본과 같음 | `tests/test_contracts.py` | 통과 |
| 오류 예제 15개는 Pydantic이 거부 | 같은 파일 | 통과 |
| 커밋된 JSON Schema = 현재 모델 | `export_contract_schema.py --check` (pytest·CI) | 통과 |
| 정상 예제가 JSON Schema(ajv 2020-12) 통과 | `packages/shared-types/tests/ai-contract.test.ts` | 통과 |
| JSON Schema로 판별할 수 있는 오류 예제(`schemaDetectable: true`)는 거부, 필드 간 규칙은 Pydantic에서만 거부됨을 명시 | 같은 파일 | 통과 |
| TS 타입 필드 이름 = 스키마 properties(12개 모델) | 같은 파일 | 통과 |
| 스키마 enum = `enums.ts`(단위·상태·방향·품질·형식) | 같은 파일 | 통과 |

> 필드 간 규칙(랜드마크 index 중복, 프레임 시간 순서, status/value 일관성, frames/seriesRef 중 정확히 하나, 근거 ID 존재 등)은 JSON Schema로 표현할 수 없어 **Pydantic에서만** 검증합니다. AI 서버가 모든 요청·응답을 Pydantic으로 검증하는 경계 역할을 맡습니다.

## 2. 공통 규칙

| 규칙 | 내용 |
|---|---|
| 필드 이름 | JSON은 **camelCase**(TS와 동일). Python 내부는 snake_case(alias 자동 변환). STEP 01 문서의 "내부 API는 snake_case" 방침은 이 결정으로 대체 |
| 정의되지 않은 필드 | 거부(`extra="forbid"`). 예: `imageBase64` 필드는 거부되어 영상 원본 전송을 막음 |
| 숫자 | 유한값만 허용(`allow_inf_nan=False`). NaN·Infinity 거부. JSON 표준은 NaN을 표현할 수 없으며, TS `JSON.parse`도 파싱 단계에서 거부 |
| ID | UUID 문자열 |
| 시간 | 프레임·세그먼트·반복 시간은 **세션 시작 기준 상대 offset(ms, 0 이상 정수)**. 실제 시각과 구분 |
| 버전 | 계약 `schemaVersion: "1.0"`, 분석 `algorithmVersion`(≤40자), 모델 `modelVersion`(`name@version`, ≤120자) |
| 요청 크기 | 한 요청의 프레임은 최대 300개(30fps 기준 10초). 그 이상은 `seriesRef`(Object Storage 파일 참조) |
| 결과 | 측정 실패는 `value: null` + `status: "UNAVAILABLE"`(0 금지). 경고는 `warnings[]` 코드 문자열 |

## 3. PoseFrame과 좌표계

```json
{
  "schemaVersion": "1.0",
  "sessionId": "uuid",
  "frameIndex": 0,
  "timestampOffsetMs": 0,
  "imageWidth": 1280,
  "imageHeight": 720,
  "coordinateSystem": "IMAGE_NORMALIZED",
  "landmarks": [{ "index": 11, "x": 0.42, "y": 0.31, "z": -0.05, "visibility": 0.95, "presence": 0.98 }]
}
```

| 좌표계 | x, y | z | 허용 범위 | 용도 |
|---|---|---|---|---|
| `IMAGE_NORMALIZED` | 이미지 폭·높이로 나눈 값(0~1) | MediaPipe 상대 깊이(단위 없음) | x, y ∈ [-1, 2] (프레임 밖 랜드마크 허용) | 2D 각도·기울기(픽셀 변환 후 계산, docs/04 §1.3) |
| `WORLD_ESTIMATED` | MediaPipe **추정** 3D, 미터, 엉덩이 중심 원점 | 미터 | \|x\|,\|y\|,\|z\| ≤ 3 | 비교 실험용(정밀 거리 측정 아님) |
| `JOINT_ANGLE` | — (시계열 파일 전용, 각도°) | — | — | `SeriesReference`만 |

- 한 프레임 안에서 좌표계를 섞지 않습니다. 한 요청의 여러 프레임에서도 섞지 않습니다(같은 세션, `frameIndex`·`timestampOffsetMs` 엄격 증가).
- `landmarks`: 1~33개, `index` 0~32, 중복 금지. `visibility`·`presence`는 0~1이며 없으면 생략하거나 null입니다.

## 4. 측정값 응답 (MetricResult)

```json
{ "metricCode": "LEFT_KNEE_ANGLE", "bodySide": "LEFT", "value": null, "unit": "deg", "status": "UNAVAILABLE", "confidence": null, "sampleCount": 0 }
```

| 필드 | 규칙 |
|---|---|
| `metricCode` | `^[A-Z][A-Z0-9_]{1,63}$`, 카탈로그는 `shared-types/common.ts`(POSTURE_METRIC_CODES, MOTION_METRIC_CODES) |
| `status` | VALID(값 필수) / LOW_CONFIDENCE(값 있을 수도, 없을 수도) / UNAVAILABLE(값 null) |
| `unit` | `deg`, `ratio`, `normalized_coordinate`, `count`, `ms`, `steps_per_min`, `score` — **길이 단위 없음** |
| 중복 | 한 결과 안에서 `metricCode + bodySide`는 유일 |

**측정 단위·조건 카탈로그 (초기)**

| metricCode | unit | 조건 |
|---|---|---|
| SHOULDER_TILT / PELVIS_TILT | deg | 정면 촬영, 카메라 수평 확인 여부를 `captureMetadata`에 기록 |
| LEFT/RIGHT_ELBOW_ANGLE, LEFT/RIGHT_KNEE_ANGLE | deg | 관절이 보이는 방향에서 2D 추정 |
| BODY_CENTER_OFFSET | ratio | 어깨 너비 대비 비율 |
| REPETITION_COUNT | count | 치료사가 설정한 FSM 기준 |
| SESSION_DURATION | ms | |
| OBSERVED_ANGLE_MIN/MAX/RANGE | deg | 관찰값(처방 기준 아님) |
| REFERENCE_SEQUENCE_SIMILARITY | score(0~1) | 기준 동작 유사도(참고 지표) |
| VALID_FRAME_RATIO | ratio | |

## 5. 요청·결과 구조

| 모델 | 방향 | 핵심 필드 |
|---|---|---|
| `PostureAnalysisRequest` | NestJS → AI | requestId, assessmentId, captureDirection, frames(1~300), analysisConfigVersion |
| `PostureAnalysisResult` | AI → NestJS | assessmentId, status(COMPLETED/FAILED), modelVersion, algorithmVersion, metrics, validFrameCount, processingTimeMs, warnings |
| `MotionAnalysisRequest` | NestJS → AI | sessionId, exerciseCode, analysisConfig(치료사 입력), **frames 또는 seriesRef 중 하나** |
| `MotionAnalysisResult` | AI → NestJS | sessionId, detectedRepetitions(null=실패), durationMs, validFrameCount, metrics, repetitions[], modelVersion, algorithmVersion, warnings |
| `GaitAnalysisResult` | AI → NestJS | assessmentId, status, assessedStepCount, cadenceEstimate(steps/min), average/left/rightCycleDurationMs, temporalAsymmetry(ratio), observedKneeAngleRange(deg), qualityScore, validFrameCount — **거리·속도·진단 필드 없음** |
| `SpeechTranscriptionResult` | AI → NestJS | consultationId, language, transcriptText, segments[](index 오름차순·유일), modelVersion, processingTimeMs, warnings |
| `TherapyNoteResult` | AI → NestJS | consultationId, subjective/objective/assessment/plan(null=원문에 없음), evidenceReferences, promptVersion, modelVersion, **reviewRequired: true**(항상) |

### 운동 분석 결과의 반복 단위 (RepetitionResult)
`repetitionIndex`(유일), `startOffsetMs ≤ endOffsetMs`, `observedMinAngle ≤ observedMaxAngle`(0~180°), `similarityScore`·`confidence` 0~1, `qualityStatus`(VALID/PARTIAL/LOW_CONFIDENCE).

### 음성 인식 세그먼트
- `speakerLabel`: 화자 분리를 지원하지 않으면 `null`입니다. **환자나 치료사로 단정하지 않습니다.**
- `confidence`: STT가 직접 제공하지 않으면 `null`입니다. 임의로 만들지 않습니다.

### LLM 치료 기록 (SOAP)
- 각 항목은 `{ text, evidenceSegmentIds(≥1), source: TRANSCRIPT|MEASUREMENT }`입니다.
- 모든 `evidenceSegmentIds`는 `evidenceReferences`에 있어야 합니다.
- 원문에 근거가 없는 섹션은 `null`입니다. A(평가)와 P(계획)는 치료사가 직접 말한 내용만 담습니다(검증기, docs/04 §7.5).
- `reviewRequired`는 리터럴 `true`입니다. false를 보내면 거부됩니다.

## 6. DB 저장 매핑

| 계약 | DB |
|---|---|
| PostureAnalysisResult | `assessments`(status, algorithm_version, processing_time_ms, model_version_id) + `assessment_metrics`(unit은 Prisma enum `DEG` ↔ API `deg`, `MEASUREMENT_UNIT_FROM_PRISMA`) |
| MotionAnalysisResult | `motion_sessions` + `motion_metrics` + `motion_repetitions` (**한 트랜잭션**) |
| GaitAnalysisResult | `gait_results` (GAIT 측정에만, 복합 FK) |
| SpeechTranscriptionResult | `transcripts`(origin=STT) + `transcript_segments` |
| TherapyNoteResult | `therapy_notes`(status=DRAFT, prompt_version, model_version_id, evidence_references) |
| 실행 메타 | `ai_executions`(latency, tokens, cost, trace_id), `ai_jobs`(상태·진행률) |
| `modelVersion` 문자열 | `model_versions(model_name, version)` 조회 후 FK로 저장 |

## 7. 버전 관리

- 계약 변경 시: `contracts.py` 수정 → `export_contract_schema.py` → TS 타입·`CONTRACT_KEYS`·예제 갱신 → 양쪽 테스트를 통과해야 합니다.
- 하위 호환이 깨지면 `schemaVersion`을 올리고(`"2.0"`), AI 서버는 전환 기간 동안 두 버전을 함께 받습니다.
- 모든 결과에 `algorithmVersion`, 가능하면 `modelVersion`을 남겨 이전 결과와 비교할 때 조건을 확인할 수 있게 합니다.
