import { CLASSIFICATION_CLASSES, CLASSIFICATION_CONTRACT_KEYS, CLASSIFICATION_ENGINE_NAME, CLASSIFICATION_STATUSES, EXERCISE_CONTRACT_KEYS, EXERCISE_MOTION_ENGINE_NAME, EXERCISE_QUALITY_STATUSES, EXERCISE_REPETITION_STATUSES, EXERCISE_TYPES, POSE_LANDMARK_COUNT, POSE_MODEL_FILE_VERSION, POSE_MODEL_NAME, POSE_MODEL_SHA256, POSE_QUALITY_FLAGS, type AnalysisExecuteResponse, type PoseModelVariant } from '@remove/shared-types';

const UNITS = new Set(['deg', 'count', 'normalized_coordinate', 'bytes', 'ms']);
const DEVICES = new Set(['cpu', 'cuda', 'mps']);
const CODE = /^[A-Z][A-Z0-9_]{1,63}$/;
const TOP_KEYS = new Set(['schemaVersion', 'requestId', 'jobId', 'attemptId', 'analysisType', 'status', 'source', 'engine', 'metrics', 'qualityFlags', 'warnings', 'execution', 'pose', 'posture', 'exerciseMotion', 'exerciseClassification']);
const POSE_KEYS = new Set(['inferenceSource', 'modelName', 'modelVariant', 'modelFileVersion', 'modelChecksum', 'sdkVersion', 'frameWidth', 'frameHeight', 'detectedPoseCount', 'normalized', 'world', 'qualityFlags', 'inferenceDurationMs']);
const POSE_FLAGS = new Set<string>(POSE_QUALITY_FLAGS);
/** 개발·테스트 진단 유형(환자 데이터 아님) — 결과 출처 SYNTHETIC_TEST */
const DIAGNOSTIC_TYPES = new Set(['PIPELINE_CHECK', 'POSE_ESTIMATION']);
const ENGINE_KEYS = new Set(['name', 'version', 'kind', 'modelName', 'modelVersion', 'device']);
const EXEC_KEYS = new Set(['durationMs', 'startedAt', 'finishedAt']);

export interface ExpectedAttempt {
  jobId: string;
  attemptId: string;
  analysisType: string;
  /** STEP 09: 좌표 세션 기반 POSTURE_ANALYSIS 작업이면 posture 블록 필수 */
  postureRequired?: boolean;
  /** STEP 10: 좌표 세션 기반 MOTION_ANALYSIS 작업이면 exerciseMotion 블록 필수(세션·정의 해시·측면이 요청과 같아야 함) */
  exercise?: { motionSessionId: string; definitionHash: string; analyzedBodySide: string; exerciseType: string; referenceId: string | null };
  /** STEP 11: EXERCISE_CLASSIFICATION 작업이면 exerciseClassification 블록 필수(세션·고정한 모델 ID·패키지 체크섬·좌표 출처가 요청과 같아야 함) */
  classification?: { motionSessionId: string; modelId: string; modelPackageChecksum: string; landmarkSource: string };
}

type Result = { ok: true; value: AnalysisExecuteResponse } | { ok: false; reason: string };

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const onlyKeys = (o: Record<string, unknown>, allowed: Set<string>) => Object.keys(o).every((k) => allowed.has(k));
const str = (v: unknown, max: number) => typeof v === 'string' && v.length >= 1 && v.length <= max;

/**
 * FastAPI 분석 응답을 저장 전에 다시 검증한다(계약: packages/shared-types/contracts/ai-contract.schema.json).
 * - 다른 작업·다른 시도의 응답은 거부한다(fencing).
 * - 정의되지 않은 필드(예: confidence)는 거부한다 — 임의 신뢰도 점수를 저장하지 않는다.
 * - NUMERIC_CHECK 엔진 결과에 모델 정보가 있으면 거부한다(학습 모델 미실행 결과에 모델명 표기 금지).
 * - PIPELINE_CHECK·POSE_ESTIMATION(개발·테스트 진단) 결과는 SYNTHETIC_TEST 출처여야 하고, 그 외 유형은 PATIENT_DATA여야 한다.
 * - POSE_ESTIMATION은 pose 블록 필수: 출처 SERVER_MODEL, 서버가 아는 모델 체크섬, 관절 33개 × 유한값, 미검출이면 좌표 null.
 *   그 외 유형에 pose가 있으면 거부한다.
 * 실패 사유 문자열은 로그·오류 코드 분기용이며 사용자에게 노출하지 않는다.
 */
export function validateExecuteResponse(data: unknown, expected: ExpectedAttempt): Result {
  if (!isObj(data)) return { ok: false, reason: 'NOT_OBJECT' };
  if (!onlyKeys(data, TOP_KEYS)) return { ok: false, reason: 'UNKNOWN_FIELD' };
  if (data.schemaVersion !== undefined && data.schemaVersion !== '1.0') return { ok: false, reason: 'SCHEMA_VERSION' };
  if (data.status !== undefined && data.status !== 'COMPLETED') return { ok: false, reason: 'STATUS' };
  if (data.jobId !== expected.jobId || data.attemptId !== expected.attemptId) return { ok: false, reason: 'ATTEMPT_MISMATCH' };
  if (data.analysisType !== expected.analysisType) return { ok: false, reason: 'TYPE_MISMATCH' };
  if (data.source !== 'SYNTHETIC_TEST' && data.source !== 'PATIENT_DATA') return { ok: false, reason: 'RESULT_SOURCE' };
  if (DIAGNOSTIC_TYPES.has(expected.analysisType) !== (data.source === 'SYNTHETIC_TEST')) return { ok: false, reason: 'RESULT_SOURCE' };
  if (expected.analysisType === 'POSE_ESTIMATION') {
    const reason = validatePose(data.pose);
    if (reason) return { ok: false, reason };
    if (!isObj(data.engine) || data.engine.kind !== 'AI_MODEL') return { ok: false, reason: 'ENGINE_KIND' };
  } else if (data.pose !== undefined && data.pose !== null) {
    return { ok: false, reason: 'UNEXPECTED_POSE' };
  }
  if (expected.postureRequired) {
    const reason = validatePosture(data.posture);
    if (reason) return { ok: false, reason };
    if (!isObj(data.engine) || data.engine.kind !== 'GEOMETRY_ALGORITHM') return { ok: false, reason: 'ENGINE_KIND' };
  } else if (data.posture !== undefined && data.posture !== null) {
    return { ok: false, reason: 'UNEXPECTED_POSTURE' };
  }
  if (expected.exercise) {
    const reason = validateExerciseMotion(data.exerciseMotion, expected.exercise);
    if (reason) return { ok: false, reason };
    if (!isObj(data.engine) || data.engine.kind !== 'GEOMETRY_ALGORITHM' || data.engine.name !== EXERCISE_MOTION_ENGINE_NAME) return { ok: false, reason: 'ENGINE_KIND' };
  } else if (data.exerciseMotion !== undefined && data.exerciseMotion !== null) {
    return { ok: false, reason: 'UNEXPECTED_EXERCISE_MOTION' };
  }
  if (expected.classification) {
    const reason = validateClassification(data.exerciseClassification, expected.classification);
    if (reason) return { ok: false, reason };
    if (!isObj(data.engine) || data.engine.kind !== 'AI_MODEL' || data.engine.name !== CLASSIFICATION_ENGINE_NAME || data.engine.modelName !== expected.classification.modelId) return { ok: false, reason: 'ENGINE_KIND' };
  } else if (data.exerciseClassification !== undefined && data.exerciseClassification !== null) {
    return { ok: false, reason: 'UNEXPECTED_CLASSIFICATION' };
  }

  const e = data.engine;
  if (!isObj(e) || !onlyKeys(e, ENGINE_KEYS)) return { ok: false, reason: 'ENGINE_SHAPE' };
  if (!str(e.name, 80) || !str(e.version, 40)) return { ok: false, reason: 'ENGINE_INFO' };
  if (e.kind !== 'NUMERIC_CHECK' && e.kind !== 'AI_MODEL' && e.kind !== 'GEOMETRY_ALGORITHM') return { ok: false, reason: 'ENGINE_KIND' };
  if (typeof e.device !== 'string' || !DEVICES.has(e.device)) return { ok: false, reason: 'ENGINE_DEVICE' };
  for (const k of ['modelName', 'modelVersion'] as const) {
    if (e[k] !== null && !str(e[k], 120)) return { ok: false, reason: 'MODEL_INFO' };
  }
  if ((e.kind === 'NUMERIC_CHECK' || e.kind === 'GEOMETRY_ALGORITHM') && (e.modelName !== null || e.modelVersion !== null)) return { ok: false, reason: 'NUMERIC_WITH_MODEL' };

  if (!Array.isArray(data.metrics) || data.metrics.length > 200) return { ok: false, reason: 'METRICS' };
  for (const m of data.metrics as unknown[]) {
    if (!isObj(m) || !onlyKeys(m, new Set(['code', 'value', 'unit']))) return { ok: false, reason: 'METRIC_SHAPE' };
    if (typeof m.code !== 'string' || !CODE.test(m.code)) return { ok: false, reason: 'METRIC_CODE' };
    if (typeof m.value !== 'number' || !Number.isFinite(m.value)) return { ok: false, reason: 'METRIC_VALUE' };
    if (typeof m.unit !== 'string' || !UNITS.has(m.unit)) return { ok: false, reason: 'METRIC_UNIT' };
  }
  for (const k of ['qualityFlags', 'warnings'] as const) {
    const list = data[k];
    if (!Array.isArray(list) || list.length > 50 || list.some((v) => typeof v !== 'string' || !CODE.test(v))) return { ok: false, reason: 'FLAGS' };
  }

  const x = data.execution;
  if (!isObj(x) || !onlyKeys(x, EXEC_KEYS)) return { ok: false, reason: 'EXECUTION_SHAPE' };
  if (typeof x.durationMs !== 'number' || !Number.isFinite(x.durationMs) || x.durationMs < 0) return { ok: false, reason: 'DURATION' };
  for (const k of ['startedAt', 'finishedAt'] as const) {
    if (typeof x[k] !== 'string' || Number.isNaN(Date.parse(x[k] as string))) return { ok: false, reason: 'TIMESTAMPS' };
  }
  return { ok: true, value: data as unknown as AnalysisExecuteResponse };
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const prob = (v: unknown) => v === null || (finite(v) && v >= 0 && v <= 1);

function landmarks(v: unknown): boolean {
  if (!Array.isArray(v) || v.length !== POSE_LANDMARK_COUNT) return false;
  return v.every((t) => Array.isArray(t) && t.length === 5 && finite(t[0]) && finite(t[1]) && finite(t[2]) && Math.abs(t[0]) <= 10 && Math.abs(t[1]) <= 10 && Math.abs(t[2]) <= 10 && prob(t[3]) && prob(t[4]));
}

/** POSE_ESTIMATION 응답의 pose 블록 검증. 실패 사유 코드 또는 null */
function validatePose(p: unknown): string | null {
  if (!isObj(p) || !onlyKeys(p, POSE_KEYS)) return 'POSE_SHAPE';
  if (p.inferenceSource !== undefined && p.inferenceSource !== 'SERVER_MODEL') return 'POSE_SOURCE';
  if (p.modelName !== POSE_MODEL_NAME || p.modelFileVersion !== POSE_MODEL_FILE_VERSION) return 'POSE_MODEL';
  if (typeof p.modelVariant !== 'string' || !(p.modelVariant in POSE_MODEL_SHA256)) return 'POSE_MODEL';
  if (POSE_MODEL_SHA256[p.modelVariant as PoseModelVariant] !== p.modelChecksum) return 'POSE_MODEL_CHECKSUM';
  if (!str(p.sdkVersion, 40)) return 'POSE_MODEL';
  for (const k of ['frameWidth', 'frameHeight'] as const) {
    const v = p[k];
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > 16384) return 'POSE_FRAME';
  }
  if (p.detectedPoseCount !== 0 && p.detectedPoseCount !== 1) return 'POSE_COUNT';
  if (p.detectedPoseCount === 0) {
    if (p.normalized !== null || p.world !== null) return 'POSE_NO_POSE_WITH_LANDMARKS';
  } else {
    if (!landmarks(p.normalized)) return 'POSE_LANDMARKS';
    if (p.world !== null && !landmarks(p.world)) return 'POSE_LANDMARKS';
  }
  if (!Array.isArray(p.qualityFlags) || p.qualityFlags.some((f) => typeof f !== 'string' || !POSE_FLAGS.has(f))) return 'POSE_FLAGS';
  if (!finite(p.inferenceDurationMs) || p.inferenceDurationMs < 0) return 'POSE_DURATION';
  return null;
}

const POSTURE_KEYS = new Set([
  'schemaVersion', 'motionSessionId', 'algorithmVersion', 'metricDefinitionVersion', 'qualityConfigVersion', 'configurationHash', 'inputManifestHash', 'captureProtocolVersion',
  'captureView', 'facingDirection', 'cameraMirrored', 'coordinateSpace', 'provenance', 'quality', 'metrics', 'frameSeries', 'representativeFrame',
]);
const POSTURE_METRIC_KEYS = new Set([
  'code', 'displayName', 'unit', 'value', 'qualityStatus', 'qualityFlags', 'invalidReasons', 'validSamples', 'invalidSamples', 'coverageRatio', 'mean', 'median', 'min', 'max',
  'std', 'q1', 'q3', 'iqr', 'mad', 'meanMinusMedian', 'outlierCount', 'outlierCheckApplied', 'medianExcludingOutliers', 'signDefinition', 'metricVersion',
]);
const HEX64 = /^[0-9a-f]{64}$/;
const numOrNull = (v: unknown) => v === null || finite(v);

/** POSTURE_ANALYSIS 결과 검증(점수·진단 필드 거부, 측정 불가는 null, 분석 출처 SERVER_GEOMETRY). 실패 사유 코드 또는 null */
function validatePosture(p: unknown): string | null {
  if (!isObj(p) || !onlyKeys(p, POSTURE_KEYS)) return 'POSTURE_SHAPE';
  if (p.schemaVersion !== '1.0' || p.coordinateSpace !== 'IMAGE_CARTESIAN') return 'POSTURE_SHAPE';
  if (typeof p.configurationHash !== 'string' || !HEX64.test(p.configurationHash) || typeof p.inputManifestHash !== 'string' || !HEX64.test(p.inputManifestHash)) return 'POSTURE_HASH';
  for (const k of ['algorithmVersion', 'metricDefinitionVersion', 'qualityConfigVersion', 'captureProtocolVersion'] as const) if (!str(p[k], 40)) return 'POSTURE_VERSION';
  if (!['FRONT', 'LEFT_SIDE', 'RIGHT_SIDE', 'UNKNOWN'].includes(String(p.captureView))) return 'POSTURE_VIEW';
  const pv = p.provenance;
  if (!isObj(pv) || pv.analysisSource !== 'SERVER_GEOMETRY' || !['CLIENT_MODEL', 'SERVER_MODEL', 'SYNTHETIC_TEST'].includes(String(pv.landmarkSource))) return 'POSTURE_PROVENANCE';
  const q = p.quality;
  if (!isObj(q) || !['SUFFICIENT_DATA', 'PARTIAL_DATA', 'INSUFFICIENT_DATA'].includes(String(q.status))) return 'POSTURE_QUALITY';
  if (!Array.isArray(p.metrics) || p.metrics.length > 50) return 'POSTURE_METRICS';
  for (const m of p.metrics as unknown[]) {
    if (!isObj(m) || !onlyKeys(m, POSTURE_METRIC_KEYS)) return 'POSTURE_METRIC_SHAPE';
    if (typeof m.code !== 'string' || !CODE.test(m.code)) return 'POSTURE_METRIC_CODE';
    if (m.unit !== 'deg' && m.unit !== 'ratio') return 'POSTURE_METRIC_UNIT';
    if (!['AVAILABLE', 'LIMITED', 'UNAVAILABLE'].includes(String(m.qualityStatus))) return 'POSTURE_METRIC_STATUS';
    if (!numOrNull(m.value) || (m.qualityStatus === 'UNAVAILABLE') !== (m.value === null)) return 'POSTURE_METRIC_VALUE';
    for (const k of ['mean', 'median', 'min', 'max', 'std', 'q1', 'q3', 'iqr', 'mad', 'coverageRatio', 'meanMinusMedian', 'medianExcludingOutliers'] as const) if (!numOrNull(m[k])) return 'POSTURE_METRIC_STATS';
  }
  return null;
}

// ── STEP 10 운동 동작 분석 결과 검증 ─────────────────────────────────────────

const keySet = (k: readonly string[]) => new Set<string>(k);
const EX_TOP = keySet(EXERCISE_CONTRACT_KEYS.ExerciseMotionAnalysisOutput);
const EX_REP = keySet(EXERCISE_CONTRACT_KEYS.ExerciseRepetitionResult);
const EX_SUMMARY = keySet(EXERCISE_CONTRACT_KEYS.RepetitionSummary);
const EX_TS = keySet(EXERCISE_CONTRACT_KEYS.ExerciseTimeSeries);
const EX_CMP = keySet(EXERCISE_CONTRACT_KEYS.ReferenceComparison);
const EX_RANGE = keySet(EXERCISE_CONTRACT_KEYS.MovementRange);
const EX_QUALITY = new Set<string>(EXERCISE_QUALITY_STATUSES);
const EX_REP_STATUS = new Set<string>(EXERCISE_REPETITION_STATUSES);
const EX_TYPES = new Set<string>(EXERCISE_TYPES);
/** 결과 어디에도 있어서는 안 되는 키(점수·진단·정상 판정·처방) */
const BANNED_KEYS = new Set(['score', 'scores', 'diagnosis', 'isNormal', 'normal', 'abnormal', 'prescription', 'confidence', 'accuracy', 'grade']);
/** STEP 11 분류 결과: Window별 Softmax 점수(score)는 계약 필드(확률·의료적 확신도 아님). 진단·처방·신뢰도 필드는 여전히 금지 */
const CLS_BANNED_KEYS = new Set(['diagnosis', 'isNormal', 'normal', 'abnormal', 'prescription', 'confidence', 'accuracy', 'grade', 'treatment']);
const MAX_TS_FRAMES = 200_000;

function findBannedKey(v: unknown, depth = 0, banned: ReadonlySet<string> = BANNED_KEYS): string | null {
  if (depth > 8) return null;
  if (Array.isArray(v)) {
    for (const x of v.length > 64 ? v.slice(0, 64) : v) {
      const r = findBannedKey(x, depth + 1, banned);
      if (r) return r;
    }
    return null;
  }
  if (isObj(v)) {
    for (const [k, x] of Object.entries(v)) {
      if (banned.has(k)) return k;
      const r = findBannedKey(x, depth + 1, banned);
      if (r) return r;
    }
  }
  return null;
}

function validateExerciseMotion(p: unknown, exp: NonNullable<ExpectedAttempt['exercise']>): string | null {
  if (!isObj(p) || !onlyKeys(p, EX_TOP) || Object.keys(p).length !== EX_TOP.size) return 'EXERCISE_SHAPE';
  if (p.schemaVersion !== '1.0' || p.engineType !== 'GEOMETRY_ALGORITHM' || p.engineName !== EXERCISE_MOTION_ENGINE_NAME) return 'EXERCISE_SHAPE';
  if (p.analysisSource !== 'SERVER_GEOMETRY' || p.measurementKind !== 'PROJECTED_2D_ANGLE' || p.coordinateSystem !== 'IMAGE_CARTESIAN_PX') return 'EXERCISE_PROVENANCE';
  if (!['CLIENT_MODEL', 'SERVER_MODEL', 'SYNTHETIC_TEST'].includes(String(p.inputSource))) return 'EXERCISE_PROVENANCE';
  if (p.motionSessionId !== exp.motionSessionId) return 'EXERCISE_SESSION_MISMATCH';
  if (p.definitionHash !== exp.definitionHash) return 'EXERCISE_DEFINITION_MISMATCH';
  if (p.analyzedBodySide !== exp.analyzedBodySide || p.exerciseType !== exp.exerciseType || !EX_TYPES.has(String(p.exerciseType))) return 'EXERCISE_TARGET_MISMATCH';
  if (typeof p.inputArtifactHash !== 'string' || !HEX64.test(p.inputArtifactHash)) return 'EXERCISE_HASH';
  if (!str(p.algorithmVersion, 40) || !str(p.definitionVersion, 40)) return 'EXERCISE_VERSION';
  if (!EX_QUALITY.has(String(p.qualityStatus))) return 'EXERCISE_QUALITY';
  if (p.thresholdSource !== 'DEMO_ENGINEERING_CONFIG' && p.thresholdSource !== 'THERAPIST_DEFINED_CONFIG') return 'EXERCISE_THRESHOLD_SOURCE';
  const banned = findBannedKey(p);
  if (banned) return 'EXERCISE_BANNED_FIELD';

  // 반복 요약 ↔ 반복 목록 일관성. NOT_DETERMINABLE이면 횟수 null(0으로 대체 금지)
  const sum = p.repetitionSummary;
  const reps = p.repetitions;
  if (!isObj(sum) || !onlyKeys(sum, EX_SUMMARY) || !Array.isArray(reps) || reps.length > 1000) return 'EXERCISE_REPETITIONS';
  for (const r of reps as unknown[]) {
    if (!isObj(r) || !onlyKeys(r, EX_REP) || !EX_REP_STATUS.has(String(r.status))) return 'EXERCISE_REPETITION_SHAPE';
    if (!finite(r.startedAtMs) || !finite(r.endedAtMs) || !finite(r.peakAtMs) || r.startedAtMs > r.peakAtMs || r.peakAtMs > r.endedAtMs) return 'EXERCISE_REPETITION_TIMES';
    if ((r.status === 'COMPLETED') !== (r.countedNumber !== null)) return 'EXERCISE_REPETITION_COUNTED';
  }
  const completed = (reps as Array<Record<string, unknown>>).filter((r) => r.status === 'COMPLETED').length;
  if (sum.countStatus === 'DETERMINED') {
    if (sum.repetitionCount !== completed || !EX_QUALITY.has(String(p.qualityStatus)) || !['VALID', 'LIMITED'].includes(String(p.qualityStatus))) return 'EXERCISE_COUNT_INCONSISTENT';
  } else if (sum.countStatus === 'NOT_DETERMINABLE') {
    if (sum.repetitionCount !== null) return 'EXERCISE_COUNT_INCONSISTENT';
  } else return 'EXERCISE_COUNT_STATUS';
  for (let i = 1; i < reps.length; i++) {
    const a = reps[i - 1] as Record<string, number>;
    const b = reps[i] as Record<string, number>;
    if (b.startedAtMs! < a.endedAtMs!) return 'EXERCISE_REPETITION_OVERLAP';
  }

  const mr = p.movementRangeSummary;
  if (!isObj(mr) || !isObj(mr.smoothed) || !isObj(mr.raw) || !onlyKeys(mr.smoothed, EX_RANGE) || !onlyKeys(mr.raw, EX_RANGE)) return 'EXERCISE_RANGE';
  for (const k of ['minimumAngle', 'maximumAngle', 'observedAngleRange'] as const) {
    if (!numOrNull(mr.smoothed[k]) || !numOrNull(mr.raw[k])) return 'EXERCISE_RANGE';
  }

  const c = p.referenceComparison;
  if (!isObj(c) || !onlyKeys(c, EX_CMP) || !['COMPARED', 'COMPARISON_NOT_AVAILABLE', 'REFERENCE_INCOMPATIBLE'].includes(String(c.status))) return 'EXERCISE_COMPARISON';
  const refId = isObj(c.reference) ? c.reference.referenceId : null;
  if ((exp.referenceId ?? null) !== (refId ?? null)) return 'EXERCISE_REFERENCE_MISMATCH';

  // 시계열: 열 배열 길이가 모두 같아야 한다
  const ts = p.timeSeries;
  if (!isObj(ts) || !onlyKeys(ts, EX_TS) || !Array.isArray(ts.frameIndex)) return 'EXERCISE_TIME_SERIES';
  const n = ts.frameIndex.length;
  if (n > MAX_TS_FRAMES) return 'EXERCISE_TIME_SERIES';
  for (const k of ['timestampMs', 'segmentId', 'rawAngle', 'interpolatedAngle', 'smoothedAngle', 'angularVelocity', 'rawAngularVelocity', 'valid', 'interpolated', 'invalidReason'] as const) {
    if (!Array.isArray(ts[k]) || (ts[k] as unknown[]).length !== n) return 'EXERCISE_TIME_SERIES';
  }
  for (const k of ['rawAngle', 'smoothedAngle'] as const) {
    if ((ts[k] as unknown[]).some((v) => !numOrNull(v) || (v !== null && ((v as number) < -1 || (v as number) > 181)))) return 'EXERCISE_TIME_SERIES_VALUE';
  }
  if (!Array.isArray(p.limitations) || !p.limitations.includes('NOT_A_DIAGNOSIS')) return 'EXERCISE_LIMITATIONS';
  return null;
}

const CLS_TOP = new Set<string>(CLASSIFICATION_CONTRACT_KEYS.ExerciseClassificationOutput);
const CLS_WINDOW = new Set<string>(CLASSIFICATION_CONTRACT_KEYS.WindowPrediction);
const CLS_CLASSES = new Set<string>(CLASSIFICATION_CLASSES);
const CLS_STATUSES = new Set<string>(CLASSIFICATION_STATUSES);
const CLS_ACTIONS = new Set(['CONFIRM_EXERCISE_TYPE', 'RECORD_MORE_DATA', 'SELECT_EXERCISE_MANUALLY', 'REVIEW_REQUIRED']);
const score = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;

/** STEP 11 분류 결과: 출처 분리·모델 고정·점수 범위·확정 규칙(CLASSIFIED일 때만 예측 클래스)·진단 필드 없음 */
function validateClassification(p: unknown, exp: NonNullable<ExpectedAttempt['classification']>): string | null {
  if (!isObj(p) || !onlyKeys(p, CLS_TOP)) return 'CLASSIFICATION_SHAPE';
  if ((p.schemaVersion ?? '1.0') !== '1.0' || (p.engineName ?? CLASSIFICATION_ENGINE_NAME) !== CLASSIFICATION_ENGINE_NAME) return 'CLASSIFICATION_SHAPE';
  if ((p.classificationSource ?? 'SERVER_TRAINED_MODEL') !== 'SERVER_TRAINED_MODEL') return 'CLASSIFICATION_PROVENANCE';
  if (p.motionSessionId !== exp.motionSessionId) return 'CLASSIFICATION_SESSION_MISMATCH';
  if (p.inputSource !== exp.landmarkSource) return 'CLASSIFICATION_PROVENANCE';
  if (p.classificationModelId !== exp.modelId || p.classificationModelChecksum !== exp.modelPackageChecksum) return 'CLASSIFICATION_MODEL_MISMATCH';
  if (typeof p.inputArtifactHash !== 'string' || !HEX64.test(p.inputArtifactHash) || typeof p.modelWeightsChecksum !== 'string' || !HEX64.test(p.modelWeightsChecksum)) return 'CLASSIFICATION_HASH';
  if (!CLS_STATUSES.has(String(p.classificationStatus))) return 'CLASSIFICATION_STATUS';
  if ((p.classificationStatus === 'CLASSIFIED') !== (p.predictedExerciseType !== null)) return 'CLASSIFICATION_PREDICTION_RULE';
  if (p.predictedExerciseType !== null && (typeof p.predictedExerciseType !== 'string' || !CLS_CLASSES.has(p.predictedExerciseType))) return 'CLASSIFICATION_CLASS';
  for (const k of ['predictedScore', 'scoreMargin', 'top2Score', 'windowAgreement'] as const) {
    if (p[k] !== null && !score(p[k])) return 'CLASSIFICATION_SCORE';
  }
  if (!isObj(p.classScores) || Object.entries(p.classScores).some(([k, v]) => !CLS_CLASSES.has(k) || !score(v))) return 'CLASSIFICATION_SCORE';
  if (!CLS_ACTIONS.has(String(p.recommendedNextAction))) return 'CLASSIFICATION_ACTION';
  if (!Array.isArray(p.windowPredictions) || p.windowPredictions.length > 400) return 'CLASSIFICATION_WINDOWS';
  for (const w of p.windowPredictions as unknown[]) {
    if (!isObj(w) || !onlyKeys(w, CLS_WINDOW) || !finite(w.windowStartMs) || !finite(w.windowEndMs) || (w.windowStartMs as number) > (w.windowEndMs as number)) return 'CLASSIFICATION_WINDOWS';
    if (w.predictedClass !== null && (typeof w.predictedClass !== 'string' || !CLS_CLASSES.has(w.predictedClass))) return 'CLASSIFICATION_WINDOWS';
    if (w.score !== null && !score(w.score)) return 'CLASSIFICATION_WINDOWS';
  }
  if (p.modelArchitecture !== 'LSTM' && p.modelArchitecture !== 'CNN1D') return 'CLASSIFICATION_MODEL';
  if (!['EXPERIMENTAL', 'DEMO_APPROVED', 'ACTIVE'].includes(String(p.modelStatus))) return 'CLASSIFICATION_MODEL';
  if (findBannedKey(p, 0, CLS_BANNED_KEYS)) return 'CLASSIFICATION_BANNED_FIELD';
  return null;
}
