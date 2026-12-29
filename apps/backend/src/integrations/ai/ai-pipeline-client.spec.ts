import type { AppConfigService } from '../../config/app-config.service.js';
import { classifyAiError } from '../../worker/analysis.processor.js';
import { validateExecuteResponse } from './analysis-response.validator.js';
import { AiIntegrationService } from './ai-integration.service.js';
import { AiServerError } from './ai-integration.types.js';

const TOKEN = 'unit-test-internal-service-token-0123456789';
const config = (token?: string) =>
  ({ aiServerUrl: 'http://ai-server:8000', aiServerTimeoutMs: 200, aiInferenceTimeoutMs: 300, aiInternalServiceToken: token }) as unknown as AppConfigService;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const JOB = '01940000-0000-7000-8000-00000000c001';
const ATTEMPT = '01940000-0000-7000-8000-00000000c002';
const ORG = '01940000-0000-7000-8000-00000000a001';
const request = { schemaVersion: '1.0' as const, jobId: JOB, attemptId: ATTEMPT, attemptNumber: 1, organizationId: ORG, analysisType: 'PIPELINE_CHECK' as const };
const engine = { name: 'numpy-geometry-check', version: '1.0.0', kind: 'NUMERIC_CHECK', modelName: null, modelVersion: null, device: 'cpu' };
const good = {
  schemaVersion: '1.0',
  requestId: 'req-abcdefgh',
  jobId: JOB,
  attemptId: ATTEMPT,
  analysisType: 'PIPELINE_CHECK',
  status: 'COMPLETED',
  source: 'SYNTHETIC_TEST',
  engine,
  metrics: [{ code: 'ANGLE_BETWEEN_VECTORS', value: 90, unit: 'deg' }],
  qualityFlags: ['SYNTHETIC_INPUT'],
  warnings: [],
  execution: { durationMs: 0.4, startedAt: '2027-01-13T03:00:00.000Z', finishedAt: '2027-01-13T03:00:00.002Z' },
};

describe('AI 서버 내부 호출 (STEP 07)', () => {
  it('내부 API 호출에는 내부 서비스 Token(Bearer)과 Request ID만 붙고 사용자 Cookie·JWT는 없다', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(json(good));
    const service = new AiIntegrationService(config(TOKEN), fetchImpl);
    await service.executeAnalysis(request, 'req-abcdefgh');
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    const headers = init.headers as Record<string, string>;
    expect(url).toBe('http://ai-server:8000/internal/v1/analysis/execute');
    expect(headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(headers['x-request-id']).toBe('req-abcdefgh');
    expect(Object.keys(headers).map((h) => h.toLowerCase())).not.toContain('cookie');
    expect(JSON.parse(init.body as string)).toEqual(request);
  });

  it('공개 health 호출에는 내부 Token을 붙이지 않는다', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(json({ status: 'ok', service: 'remove-ai-server', version: '0.1.0', timestamp: 'x' }));
    await new AiIntegrationService(config(TOKEN), fetchImpl).checkHealth('req-abcdefgh');
    expect((fetchImpl.mock.calls[0][1] as RequestInit).headers).not.toHaveProperty('Authorization');
  });

  it('Token 미설정이면 요청을 보내지 않고 재시도 불가 오류로 실패한다', async () => {
    const fetchImpl = vi.fn();
    const err = await new AiIntegrationService(config(undefined), fetchImpl).executeAnalysis(request, 'req-abcdefgh').catch((e: unknown) => e);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(classifyAiError(err)).toEqual({ code: 'AI_AUTH_FAILED', retryable: false });
  });

  it('FastAPI 오류 본문의 code·retryable을 읽는다(메시지는 사용하지 않음)', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(json({ success: false, error: { code: 'INFERENCE_TIMEOUT', message: 'x', retryable: true }, requestId: 'r' }, 504));
    const err = (await new AiIntegrationService(config(TOKEN), fetchImpl).executeAnalysis(request, 'req-abcdefgh').catch((e: unknown) => e)) as AiServerError;
    expect(err).toBeInstanceOf(AiServerError);
    expect([err.httpStatus, err.code, err.retryable]).toEqual([504, 'INFERENCE_TIMEOUT', true]);
    expect(classifyAiError(err)).toEqual({ code: 'INFERENCE_TIMEOUT', retryable: true });
  });

  it('호출자 AbortSignal로 진행 중 요청을 취소하면 CANCELLED', async () => {
    const fetchImpl = vi.fn((_url: string, init: RequestInit) => new Promise<Response>((_, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))));
    const controller = new AbortController();
    const pending = new AiIntegrationService(config(TOKEN), fetchImpl as unknown as typeof fetch).executeAnalysis(request, 'req-abcdefgh', controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ reason: 'CANCELLED' });
  });

  it('분석 HTTP 타임아웃은 TIMEOUT(재시도 가능)', async () => {
    const fetchImpl = vi.fn((_url: string, init: RequestInit) => new Promise<Response>((_, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('timeout', 'TimeoutError')))));
    const err = await new AiIntegrationService(config(TOKEN), fetchImpl as unknown as typeof fetch).executeAnalysis(request, 'req-abcdefgh').catch((e: unknown) => e);
    expect(classifyAiError(err)).toEqual({ code: 'AI_SERVER_TIMEOUT', retryable: true });
  });

  it.each([
    [new AiServerError('CONNECTION_FAILED'), { code: 'AI_SERVER_UNREACHABLE', retryable: true }],
    [new AiServerError('UNEXPECTED_RESPONSE', 401), { code: 'AI_AUTH_FAILED', retryable: false }],
    [new AiServerError('UNEXPECTED_RESPONSE', 422, 'ENGINE_UNAVAILABLE', false), { code: 'ENGINE_UNAVAILABLE', retryable: false }],
    [new AiServerError('UNEXPECTED_RESPONSE', 503), { code: 'AI_SERVER_ERROR', retryable: true }],
    [new AiServerError('UNEXPECTED_RESPONSE', 400), { code: 'AI_SERVER_ERROR', retryable: false }],
    [new AiServerError('INVALID_OUTPUT'), { code: 'AI_OUTPUT_INVALID', retryable: false }],
    [new Error('db down'), { code: 'WORKER_ERROR', retryable: true }],
  ])('오류 분류 %#', (err, expected) => {
    expect(classifyAiError(err)).toEqual(expected);
  });
});

describe('분석 응답 계약 검증', () => {
  const expected = { jobId: JOB, attemptId: ATTEMPT, analysisType: 'PIPELINE_CHECK' };

  it('정상 응답은 통과한다', () => {
    expect(validateExecuteResponse(good, expected).ok).toBe(true);
  });

  it.each([
    ['다른 시도의 응답(fencing)', { attemptId: '01940000-0000-7000-8000-00000000c009' }, 'ATTEMPT_MISMATCH'],
    ['다른 작업의 응답', { jobId: '01940000-0000-7000-8000-00000000c008' }, 'ATTEMPT_MISMATCH'],
    ['계약에 없는 confidence 필드', { confidence: 0.97 }, 'UNKNOWN_FIELD'],
    ['수치 검증 엔진에 모델명', { engine: { ...engine, modelName: 'fake-model', modelVersion: '1' } }, 'NUMERIC_WITH_MODEL'],
    ['엔진에 계약 외 필드', { engine: { ...engine, confidence: 1 } }, 'ENGINE_SHAPE'],
    ['지원하지 않는 장치', { engine: { ...engine, device: 'tpu' } }, 'ENGINE_DEVICE'],
    ['PIPELINE_CHECK가 환자 데이터 출처', { source: 'PATIENT_DATA' }, 'RESULT_SOURCE'],
    ['완료가 아닌 상태', { status: 'FAILED' }, 'STATUS'],
    ['유한하지 않은 지표 값', { metrics: [{ code: 'X_Y', value: null, unit: 'deg' }] }, 'METRIC_VALUE'],
    ['허용되지 않은 단위', { metrics: [{ code: 'X_Y', value: 1, unit: 'percent' }] }, 'METRIC_UNIT'],
    ['지표에 추가 필드', { metrics: [{ code: 'X_Y', value: 1, unit: 'deg', confidence: 1 }] }, 'METRIC_SHAPE'],
    ['음수 처리 시간', { execution: { ...good.execution, durationMs: -1 } }, 'DURATION'],
  ])('%s → 거부', (_n, patch, reason) => {
    expect(validateExecuteResponse({ ...good, ...patch }, expected)).toEqual({ ok: false, reason });
  });

  it('객체가 아니면 거부', () => {
    expect(validateExecuteResponse(null, expected).ok).toBe(false);
    expect(validateExecuteResponse([], expected).ok).toBe(false);
  });
});
