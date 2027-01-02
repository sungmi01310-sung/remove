# 59. 자세 분석 API (STEP 09)

STEP 05~08 규칙 유지: HttpOnly Cookie, 변경 요청 CSRF, **역할이 허용되지 않으면 403**, 역할은 허용되지만 리소스 관계(담당·소유·공개)가 없으면 존재를 숨기는 **404**(+ `ACCESS_DENIED` 감사).

| Method | Path | 역할 | 설명 |
|---|---|---|---|
| POST | `/api/v1/pose-sessions` | PATIENT·THERAPIST | (확장) `captureView`, `facingDirection` |
| POST | `/api/v1/analysis/jobs` | THERAPIST | `{analysisType:'POSTURE_ANALYSIS', patientId, motionSessionId, reanalyze?}` → 202 |
| GET | `/api/v1/analysis/jobs/:id` | ADMIN·THERAPIST | 작업 상태(STEP 07, 폴링) |
| GET | `/api/v1/analysis/jobs/:id/result` | ADMIN·THERAPIST | 요약(ADMIN은 환자 분석 결과 404) |
| GET | `/api/v1/patients/:patientId/posture-results` | THERAPIST | 담당 환자 결과 목록 |
| GET | `/api/v1/patients/me/posture-results` | PATIENT | 공개된 본인 결과만 |
| GET | `/api/v1/posture-results/:resultId` | PATIENT·THERAPIST | 상세(통계·품질·시계열·대표 프레임·검토 이력) |
| POST | `/api/v1/posture-results/:resultId/review` | THERAPIST | `{decision: REVIEWED|REJECTED, note?}` 이력 추가 |
| POST | `/api/v1/posture-results/:resultId/publish` | THERAPIST | 최근 검토 REVIEWED일 때만(409 `POSTURE_REVIEW_REQUIRED`), 멱등 |
| GET | `/api/v1/posture-results/compare?currentId&previousId?` | PATIENT·THERAPIST | 비교(문서 60) |

## 결과 조회 시 동의 확인

`AI_PROCESSING`·`LANDMARK_DATA_STORAGE` 동의는 분석할 때뿐 아니라 결과를 볼 때도 다시 확인한다(운동·운동 분류·보행 결과와 같은 기준).
- 상세·비교·검토: 철회하면 환자와 치료사 모두 404. 공개는 403 `CONSENT_REQUIRED`
- 환자 목록은 비어 있다. 치료사 목록은 기록만 보이고 측정값(`metrics`)은 빈 배열이며 `valuesHidden: true`다
- 작업 결과 API(`GET /analysis/jobs/:jobId/result`)도 404다
- 다시 동의하면 저장돼 있던 결과가 다시 보인다(철회가 결과를 삭제하지는 않는다)
- 이미 공개된 결과에 공개를 다시 요청해도 담당 여부와 동의를 확인한다

## 작업 생성 규칙

1. 담당 치료사(활성 담당 관계) — 비담당·다른 기관 404, PATIENT·ADMIN 403
2. 동의: CAMERA·AI_PROCESSING·LANDMARK_DATA_STORAGE(403 `CONSENT_REQUIRED`)
3. 세션: 같은 기관·같은 환자(요청의 patientId와 세션 환자가 다르면 404)·POSE_CAPTURE·COMPLETED·저장된 chunk ≥ 1·촬영 방향 ≠ UNKNOWN(422 `POSTURE_SESSION_NOT_ANALYZABLE`)
4. 중복: 같은 세션·같은 알고리즘 버전의 진행 중/성공 작업이 있으면 그 작업 반환(`replayed:true`). `reanalyze:true`면 새 작업(이전 결과 보존). 진행 중 작업이 있으면 409(`ANALYSIS_IN_PROGRESS`, DB 부분 유니크 인덱스와 일치)
5. 분석 대상·입력은 서버가 결정한다. 프런트엔드는 측정값·chunk 경로·URL을 보낼 수 없다(DTO 화이트리스트, 계약의 키 패턴)

## Worker → FastAPI 계약(`postureInput`)

`motionSessionId, captureView, facingDirection, cameraMirrored, captureProtocolVersion, algorithmVersion, landmarkSource, coordinateSchemaVersion, poseModel{name,variant,version,checksum,sdkVersion}, chunks[{bucket,key,sizeBytes,sha256,sequenceNumber}]`
- chunk SHA-256은 저장 객체(gzip 바이트)의 해시(STEP 09부터 저장 시 기록). AI 서버는 키의 기관·세션 ID 일치, 크기, SHA-256을 검증하고, 압축 해제 크기(chunk 4 MiB·합계 64 MiB)와 프레임 수(6000)를 제한한다.

## 결과 계약(`posture`)·저장

`PostureAnalysisOutput`(문서 57·56): 버전 3종·해시 2종·촬영 메타데이터·provenance(`landmarkSource` 원본 유지, `analysisSource: SERVER_GEOMETRY`)·quality·metrics(통계)·frameSeries(최대 600점)·representativeFrame.
Worker는 응답을 다시 검증하고(정의 외 필드·점수 거부, 단위 deg/ratio, `UNAVAILABLE ⇔ value null`), 결과 저장 트랜잭션에서 동의 행을 `FOR SHARE`로 다시 읽어 철회됐으면 저장하지 않는다(`CONSENT_REVOKED`). 결과 세션·출처가 작업과 다르면 `INPUT_MISMATCH`.

`analysis_results`(불변 트리거 유지): `motion_session_id`, `algorithm_version`, `metric_definition_version`, `quality_config_version`, `capture_protocol_version`, `capture_view`, `quality_status`, `input_manifest_hash`, `configuration_hash`, `details`(결과 원문), `engine_kind=GEOMETRY_ALGORITHM`(모델명 금지 CHECK). 대표값 요약은 `metrics`.

## 운영 지표(Prometheus, FastAPI)

`remove_posture_analysis_total{quality_status}`, `remove_posture_analysis_failed_total{error_code}`, `remove_posture_analysis_duration_seconds`, `remove_posture_valid_frame_ratio`, `remove_posture_metrics_unavailable_total{metric_code}`. 환자 ID·이메일·좌표·측정값은 라벨·로그에 넣지 않는다. Request ID·Job ID로 작업을 추적한다(STEP 07).
