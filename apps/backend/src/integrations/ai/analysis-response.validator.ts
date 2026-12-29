import { POSE_LANDMARK_COUNT, POSE_MODEL_FILE_VERSION, POSE_MODEL_NAME, POSE_MODEL_SHA256, POSE_QUALITY_FLAGS, type AnalysisExecuteResponse, type PoseModelVariant } from '@remove/shared-types';

const UNITS = new Set(['deg', 'count', 'normalized_coordinate', 'bytes', 'ms']);
const DEVICES = new Set(['cpu', 'cuda', 'mps']);
const CODE = /^[A-Z][A-Z0-9_]{1,63}$/;
const TOP_KEYS = new Set(['schemaVersion', 'requestId', 'jobId', 'attemptId', 'analysisType', 'status', 'source', 'engine', 'metrics', 'qualityFlags', 'warnings', 'execution', 'pose', 'posture']);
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
