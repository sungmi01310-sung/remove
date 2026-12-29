# 37. AI 추론(분석 실행) 계약 — Worker ↔ FastAPI (schema 1.0)

- 기준 코드: `apps/ai-server/app/schemas/internal.py` (Pydantic, `extra="forbid"`, NaN/Infinity 거부)
- 생성 스키마: `packages/shared-types/contracts/ai-contract.schema.json` (`scripts/export_contract_schema.py`, CI에서 `--check`)
- TS 타입: `packages/shared-types/src/analysis-contract.ts` — `ANALYSIS_CONTRACT_KEYS`가 스키마 properties와 같은지 TS 계약 테스트로 검증
- NestJS는 FastAPI 응답을 저장 전에 **다시 검증**한다(`analysis-response.validator.ts`).

## 1. 요청 `POST /internal/v1/analysis/execute`

헤더: `Authorization: Bearer <AI_INTERNAL_SERVICE_TOKEN>`, `X-Request-Id: <원 요청 ID>`

```json
{
  "schemaVersion": "1.0",
  "requestId": "req-01940000-c001",
  "jobId": "01940000-0000-7000-8000-00000000c001",
  "attemptId": "01940000-0000-7000-8000-00000000c002",
  "attemptNumber": 1,
  "organizationId": "01940000-0000-7000-8000-00000000a001",
  "analysisType": "PIPELINE_CHECK",
  "input": { "points": [[1.0, 0.0], [0.0, 0.0], [0.0, 1.0]] },
  "inputFile": null,
  "options": null
}
```

| 필드 | 규칙 |
|---|---|
| `schemaVersion` | 필수, `"1.0"`만 |
| `requestId` | 선택, `^[A-Za-z0-9._:-]{8,128}$` |
| `jobId`·`attemptId`·`organizationId` | UUID. `attemptId`는 fencing token(ai_executions.id) |
| `attemptNumber` | 1~20 |
| `analysisType` | Enum(8종). 미구현 유형은 422 `ENGINE_UNAVAILABLE` |
| `input.points` | 0~64개, 각 점 2~3차원, 값 -10~10, 유한값 |
| `inputFile` | `{bucket, key, sizeBytes, sha256, mimeType}` — key는 `organizations/{org}/files/{uuid}` 형식만, key의 org는 요청 org와 같아야 함 |
| `options` | `{simulation: NONE|DELAY|TRANSIENT_ERROR|PERMANENT_ERROR, delayMs 0~120000}` — 비운영 환경 전용 |
| 그 외 필드 | 거부(400) — 환자 이름·이메일·Token 등이 들어올 자리가 없다 |

PIPELINE_CHECK는 **실제 환자 정보가 필요 없다**. 환자 분석 유형(STEP 08+)도 최소 내부 식별자만 전달한다.

## 2. 응답(200)

```json
{
  "schemaVersion": "1.0",
  "requestId": "req-01940000-c001",
  "jobId": "01940000-0000-7000-8000-00000000c001",
  "attemptId": "01940000-0000-7000-8000-00000000c002",
  "analysisType": "PIPELINE_CHECK",
  "status": "COMPLETED",
  "source": "SYNTHETIC_TEST",
  "engine": { "name": "numpy-geometry-check", "version": "1.0.0", "kind": "NUMERIC_CHECK",
              "modelName": null, "modelVersion": null, "device": "cpu" },
  "metrics": [
    { "code": "SAMPLE_POINT_COUNT", "value": 3.0, "unit": "count" },
    { "code": "ANGLE_BETWEEN_VECTORS", "value": 90.0, "unit": "deg" },
    { "code": "FIRST_SEGMENT_DISTANCE", "value": 1.0, "unit": "normalized_coordinate" },
    { "code": "SAMPLE_PATH_LENGTH", "value": 2.0, "unit": "normalized_coordinate" }
  ],
  "qualityFlags": ["SYNTHETIC_INPUT", "NOT_A_CLINICAL_RESULT"],
  "warnings": [],
  "execution": { "durationMs": 0.35, "startedAt": "…Z", "finishedAt": "…Z" }
}
```

규칙(Pydantic + NestJS 재검증 양쪽에서 강제):

- 학습 모델을 실행하지 않았으면 `engine.modelName/modelVersion = null` (`kind=NUMERIC_CHECK`인데 모델명이 있으면 NestJS가 거부)
- `confidence` 등 계약 외 필드 금지 — 임의 신뢰도 점수를 만들지 않는다
- `PIPELINE_CHECK` ⇔ `source=SYNTHETIC_TEST`
- `jobId`·`attemptId`가 요청과 다르면 NestJS가 거부(`ATTEMPT_MISMATCH`)
- `execution.durationMs`는 실제 측정값(perf_counter)

### PIPELINE_CHECK 지표

| code | 계산 | 단위 |
|---|---|---|
| `SAMPLE_POINT_COUNT` | 점 개수 | count |
| `ANGLE_BETWEEN_VECTORS` | 첫 세 점 A-B-C에서 BA·BC 사이 각 = arccos(clip(dot/(‖BA‖‖BC‖), -1, 1)) | deg |
| `SAMPLE_ANGLE_MIN/MAX/MEAN` | 점이 4개 이상일 때 연속 세 점 각도의 최소·최대·평균 | deg |
| `FIRST_SEGMENT_DISTANCE` | ‖B−A‖ | normalized_coordinate |
| `SAMPLE_PATH_LENGTH` | 연속 점 거리 합 | normalized_coordinate |
| `INPUT_FILE_BYTES` | 입력 파일 크기(크기·SHA-256은 저장소 계층에서 검증) | bytes |

검증 사례: `[1,0],[0,0],[0,1]` → 90°, `[1,1],[0,0],[1,0]` → 45°, `[1,0],[0,0],[1,0]` → 0°, `[-1,0],[0,0],[1,0]` → 180°. 길이 0 벡터·차원 혼합·NaN/Infinity는 `INPUT_INVALID`(422)로 명확히 거부한다(임의 값 반환 없음).

## 3. 오류

```json
{ "success": false, "error": { "code": "INFERENCE_TIMEOUT", "message": "…", "retryable": true }, "requestId": "…" }
```

| HTTP | code | retryable | 의미 |
|---|---|---|---|
| 400 | VALIDATION_ERROR | — | 계약 위반(입력값은 응답에 포함하지 않음) |
| 401 | UNAUTHORIZED | — | 내부 Token 누락·불일치 |
| 413 | PAYLOAD_TOO_LARGE | — | 요청 크기 초과 |
| 422 | ENGINE_UNAVAILABLE | false | 미구현·비활성 엔진 |
| 422 | INPUT_INVALID / INPUT_FILE_INVALID | false | 잘못된 입력·파일(크기·체크섬·다른 기관 키) |
| 503 | CAPACITY_EXCEEDED / STORAGE_UNAVAILABLE | true | 일시적 용량 초과·저장소 장애 |
| 503 | SIMULATED_TRANSIENT_FAILURE | true | 개발용 일시 장애 시뮬레이션 |
| 504 | INFERENCE_TIMEOUT | true | 실행 시간 초과 |

NestJS Worker는 `retryable`이 있으면 그 값을, 없으면 HTTP 상태(5xx·429 재시도, 401/403 설정 오류는 재시도 불가)로 판단한다(`classifyAiError`).

## 4. Capabilities `GET /internal/v1/capabilities`

```json
{ "schemaVersion": "1.0", "service": "remove-ai-server", "version": "0.1.0", "device": "cpu",
  "maxConcurrentExecutions": 2,
  "capabilities": [
    { "type": "PIPELINE_CHECK", "available": true, "unavailableReason": null, "engineName": "numpy-geometry-check",
      "engineVersion": "1.0.0", "engineKind": "NUMERIC_CHECK", "requiresStorage": false },
    { "type": "POSTURE_ANALYSIS", "available": false, "unavailableReason": "NOT_IMPLEMENTED",
      "engineName": null, "engineVersion": null, "engineKind": null, "requiresStorage": false }
  ] }
```

production에서는 `PIPELINE_CHECK`도 `available=false (DISABLED_IN_PRODUCTION)`.

## 5. Health

| 경로 | 인증 | 응답 |
|---|---|---|
| `GET /health/live` | 없음 | `{status:"ok", service, version, timestamp}` (STEP 02, 모니터링) |
| `GET /health/ready` | 없음 | `{status, service, modelsInitialized:false, phase}` |
| `GET /internal/v1/health/live` | 내부 Token | `{status:"alive", service}` |
| `GET /internal/v1/health/ready` | 내부 Token | `{status, service, pipelineCheckReady, storage:{status: ready|unavailable|not_configured}, loadedModels:0}` — 저장소 장애는 PIPELINE_CHECK(좌표 입력) 실행 가능성과 구분해 표시 |

## 6. Queue Payload (NestJS 내부)

```json
{ "aiJobId": "…", "organizationId": "…", "requestId": "…", "schemaVersion": "1.0" }
```

환자 이름·이메일·연락처·비밀번호·JWT·Refresh Token·음성/영상·평가 내용·저장소 Secret은 넣지 않는다. Worker는 PostgreSQL에서 최신 작업·권한·동의를 다시 확인한 뒤 요청을 구성한다. Outbox payload와 `ai_jobs.input_payload`에는 개인정보 키를 막는 DB CHECK가 있다.
