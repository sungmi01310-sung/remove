import type { AnalysisExecuteResponse } from '@remove/shared-types';

const UNITS = new Set(['deg', 'count', 'normalized_coordinate', 'bytes', 'ms']);
const DEVICES = new Set(['cpu', 'cuda', 'mps']);
const CODE = /^[A-Z][A-Z0-9_]{1,63}$/;
const TOP_KEYS = new Set(['schemaVersion', 'requestId', 'jobId', 'attemptId', 'analysisType', 'status', 'source', 'engine', 'metrics', 'qualityFlags', 'warnings', 'execution']);
const ENGINE_KEYS = new Set(['name', 'version', 'kind', 'modelName', 'modelVersion', 'device']);
const EXEC_KEYS = new Set(['durationMs', 'startedAt', 'finishedAt']);

export interface ExpectedAttempt {
  jobId: string;
  attemptId: string;
  analysisType: string;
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
 * - PIPELINE_CHECK 결과는 SYNTHETIC_TEST 출처여야 하고, 그 외 유형은 PATIENT_DATA여야 한다.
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
  if ((expected.analysisType === 'PIPELINE_CHECK') !== (data.source === 'SYNTHETIC_TEST')) return { ok: false, reason: 'RESULT_SOURCE' };

  const e = data.engine;
  if (!isObj(e) || !onlyKeys(e, ENGINE_KEYS)) return { ok: false, reason: 'ENGINE_SHAPE' };
  if (!str(e.name, 80) || !str(e.version, 40)) return { ok: false, reason: 'ENGINE_INFO' };
  if (e.kind !== 'NUMERIC_CHECK' && e.kind !== 'AI_MODEL') return { ok: false, reason: 'ENGINE_KIND' };
  if (typeof e.device !== 'string' || !DEVICES.has(e.device)) return { ok: false, reason: 'ENGINE_DEVICE' };
  for (const k of ['modelName', 'modelVersion'] as const) {
    if (e[k] !== null && !str(e[k], 120)) return { ok: false, reason: 'MODEL_INFO' };
  }
  if (e.kind === 'NUMERIC_CHECK' && (e.modelName !== null || e.modelVersion !== null)) return { ok: false, reason: 'NUMERIC_WITH_MODEL' };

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
