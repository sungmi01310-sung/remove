# 81. 모델 레지스트리·서빙

## 패키지(`apps/ai-server/models/exercise_classification/<modelId>/`)

weights.pt(state_dict만) · model-config.json · class-mapping.json(+hash) · feature-schema.json(+schemaHash) · preprocessing-config.json · normalization-statistics.json(+hash, fittedOn=TRAIN) · decision-config.json(판정 기준·Temperature) · model-metadata.json · evaluation-summary.json(실험 비교·혼동 행렬·보정·Unknown·학습 곡선) · checksums.json(파일별 SHA-256).
`registry.json`: modelId·version·path·architecture·**packageChecksum**(checksums.json의 SHA-256)·weightsChecksum·promotionStatus·trainingDataSource.

## 로드 전 검증(`package.resolve_model` / `verify_package`)

모델 ID 지정(서버 설정) → 레지스트리 등록 → 상태 정책 → packageChecksum → 파일별 SHA-256 → 구조 버전(1.0.0) → 클래스 매핑·해시 → Feature 버전·schemaHash·이름·차원(= inputSize) → Normalizer 해시·이름 → Synthetic 전용 모델의 서빙 상태 차단. 그다음 `torch.load(weights_only=True)` → `load_state_dict(strict=True)`(모양 불일치 → `MODEL_WEIGHT_SHAPE_MISMATCH`). 외부에서 받은 Pickle을 실행하지 않으며, 체크섬은 무결성만 보장하므로 신뢰 경로는 저장소에 커밋된 레지스트리·서버 설정으로 한정한다(업로드·다운로드 API 없음).
실패 코드: MODEL_NOT_CONFIGURED, MODEL_NOT_REGISTERED, MODEL_NOT_PROMOTED, EXPERIMENTAL_MODEL_NOT_ALLOWED, MODEL_ARTIFACT_MISSING, MODEL_CHECKSUM_MISMATCH, UNSUPPORTED_MODEL_VERSION, CLASS_MAPPING_MISMATCH, FEATURE_SCHEMA_MISMATCH, NORMALIZER_MISMATCH, SYNTHETIC_MODEL_NOT_SERVABLE, TORCH_NOT_INSTALLED. **랜덤 가중치로 대체하지 않는다.**

## 상태(promotionStatus)

| 상태 | 의미 |
|---|---|
| TRAINED / EVALUATED | 학습·평가 완료(서빙 불가) |
| EXPERIMENTAL | 개발·테스트 전용. `AI_EXERCISE_CLASSIFICATION_ALLOW_EXPERIMENTAL=true` + production 아님일 때만 로드 |
| DEMO_APPROVED | 제한된 데모에 사용 가능 |
| ACTIVE | 서비스에서 선택 가능한 배포 모델 — **임상 검증 모델이라는 뜻이 아님** |
| DEPRECATED / REJECTED | 사용 중단·반려 |

승격은 `cli model:promote`(개발자 명시 실행)로만, `check_promotion`이 거부: Synthetic 전용 → DEMO_APPROVED·ACTIVE 불가, 참여자 독립 평가·Leakage 검사·Unknown 평가 필요. 학습 직후 자동 승격 없음. 현재 모델 `exercise-classifier-syn-v0.1.0` = EXPERIMENTAL.

## FastAPI 엔진 `exercise-classification`(analysis type `EXERCISE_CLASSIFICATION`, kind `AI_MODEL`)

흐름: 가용성(health_check) → 요청의 고정 모델 ID·패키지 체크섬 = 로드된 모델 확인(다르면 `MODEL_VERSION_MISMATCH`) → 좌표 chunk 저장소 조회·SHA-256 검증 → gzip·JSON(서버와 같은 parser) → Feature·Sequence → 저장된 Normalizer → Tensor → Forward(`inference_mode`, 배치 32, 최대 400 Window) → Softmax(Temperature) → 품질·판정 → Window 집계 → 출처 기록.
- 첫 실행 시 1회 로드 + Warm-up(관리되는 Lazy Loading), 이후 재사용. CPU 스레드 2(설정)로 MediaPipe·다른 엔진과 충돌 완화. 동시 실행·타임아웃은 기존 InferenceService 제한 사용
- CUDA는 설정(`AI_EXERCISE_CLASSIFICATION_DEVICE=cuda`)으로 요청하고 사용 불가면 `CUDA_NOT_AVAILABLE`(조용한 전환 없음). 결과에 실제 장치 기록
- `AI_EXERCISE_CLASSIFICATION_ENABLED=false`로 비활성화. PyTorch 미설치·모델 없음이어도 STEP 07~10 엔진은 정상(테스트)
- 내부 API `GET /internal/v1/models/exercise-classification`: 서빙 상태·레지스트리 목록(검증 결과)·메타데이터·평가 요약(가중치·경로·학습 환경 상세 없음)

## 판정·집계

Window: CLASSIFIED / UNCERTAIN(top-1·차이 부족) / UNKNOWN(top-1 < 하한). 세션: 품질 통과 Window 평균 확률 → CLASSIFIED(점수·차이·Window 일치율 ≥ 0.6) / UNCERTAIN / UNKNOWN / MIXED_MOTION(두 클래스 이상이 각각 30% 이상) / INSUFFICIENT_DATA(통과 Window 없음) / NO_POSE(검출 20% 이하) / UNSUPPORTED_PROTOCOL(기록 FPS < 5). OTHER_MOTION(학습 클래스)과 UNKNOWN(사후 판정)을 혼용하지 않는다. 운동 구간 자동 분할 모델을 학습한 것이 아니다.
