import { readFileSync } from 'node:fs';
import path from 'node:path';
import { POSE_MODEL_FILE_VERSION, POSE_MODEL_NAME, POSE_MODEL_SHA256 } from '@remove/shared-types';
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

describe('POSE_ESTIMATION 응답 검증 (STEP 08)', () => {
  const expected = { jobId: JOB, attemptId: ATTEMPT, analysisType: 'POSE_ESTIMATION' };
  // 형식 검증용 좌표(모델 출력이 아님)
  const tuples = Array.from({ length: 33 }, (_, i) => [0.4 + i * 0.001, 0.5, -0.1, 0.99, 0.98]);
  const pose = {
    inferenceSource: 'SERVER_MODEL',
    modelName: POSE_MODEL_NAME,
    modelVariant: 'FULL',
    modelFileVersion: POSE_MODEL_FILE_VERSION,
    modelChecksum: POSE_MODEL_SHA256.FULL,
    sdkVersion: '1.5.0',
    frameWidth: 1000,
    frameHeight: 667,
    detectedPoseCount: 1,
    normalized: tuples,
    world: tuples,
    qualityFlags: [],
    inferenceDurationMs: 40.1,
  };
  const poseRes = {
    ...good,
    analysisType: 'POSE_ESTIMATION',
    source: 'SYNTHETIC_TEST',
    engine: { ...engine, name: 'mediapipe-pose-landmarker-image', kind: 'AI_MODEL', modelName: POSE_MODEL_NAME, modelVersion: 'full/float16/1' },
    pose,
  };

  it('정상 응답·미검출(null + NO_POSE) 응답은 통과한다', () => {
    expect(validateExecuteResponse(poseRes, expected).ok).toBe(true);
    expect(validateExecuteResponse({ ...poseRes, pose: { ...pose, detectedPoseCount: 0, normalized: null, world: null, qualityFlags: ['NO_POSE'] } }, expected).ok).toBe(true);
  });

  it.each([
    ['pose 블록 없음', { pose: undefined }, 'POSE_SHAPE'],
    ['클라이언트 출처 표기', { pose: { ...pose, inferenceSource: 'CLIENT_MODEL' } }, 'POSE_SOURCE'],
    ['알 수 없는 모델 체크섬', { pose: { ...pose, modelChecksum: 'a'.repeat(64) } }, 'POSE_MODEL_CHECKSUM'],
    ['다른 변형의 체크섬', { pose: { ...pose, modelVariant: 'LITE' } }, 'POSE_MODEL_CHECKSUM'],
    ['관절 32개', { pose: { ...pose, normalized: tuples.slice(1) } }, 'POSE_LANDMARKS'],
    ['visibility 범위 밖', { pose: { ...pose, normalized: tuples.map((t, i) => (i ? t : [t[0], t[1], t[2], 1.2, t[4]])) } }, 'POSE_LANDMARKS'],
    ['미검출인데 좌표 존재', { pose: { ...pose, detectedPoseCount: 0 } }, 'POSE_NO_POSE_WITH_LANDMARKS'],
    ['알 수 없는 품질 플래그', { pose: { ...pose, qualityFlags: ['GOOD_POSTURE'] } }, 'POSE_FLAGS'],
    ['pose에 계약 외 필드', { pose: { ...pose, accuracy: 0.97 } }, 'POSE_SHAPE'],
    ['환자 데이터 출처', { source: 'PATIENT_DATA' }, 'RESULT_SOURCE'],
    ['수치 검증 엔진 표기', { engine: { ...engine, kind: 'NUMERIC_CHECK' } }, 'ENGINE_KIND'],
  ])('%s → 거부', (_n, patch, reason) => {
    expect(validateExecuteResponse({ ...poseRes, ...patch }, expected)).toEqual({ ok: false, reason });
  });

  it('다른 유형 응답에 pose가 있으면 거부', () => {
    expect(validateExecuteResponse({ ...good, pose }, { jobId: JOB, attemptId: ATTEMPT, analysisType: 'PIPELINE_CHECK' })).toEqual({ ok: false, reason: 'UNEXPECTED_POSE' });
  });
});

describe('POSTURE_ANALYSIS 응답 검증 (STEP 09)', () => {
  const expected = { jobId: JOB, attemptId: ATTEMPT, analysisType: 'POSTURE_ANALYSIS', postureRequired: true };
  // 계약 Fixture(합성 좌표로 실제 엔진을 실행한 결과)
  const posture = JSON.parse(readFileSync(path.resolve(import.meta.dirname, '../../../../../packages/shared-types/contracts/fixtures/valid/posture-analysis-output.json'), 'utf8')).payload;
  const res = { ...good, analysisType: 'POSTURE_ANALYSIS', source: 'PATIENT_DATA', engine: { ...engine, name: 'remove-posture-geometry', kind: 'GEOMETRY_ALGORITHM' }, metrics: [], posture };

  it('정상 결과는 통과', () => {
    expect(validateExecuteResponse(res, expected).ok).toBe(true);
  });

  it.each([
    ['posture 없음', { posture: undefined }, 'POSTURE_SHAPE'],
    ['점수 필드', { posture: { ...posture, healthScore: 80 } }, 'POSTURE_SHAPE'],
    ['분석 출처가 모델', { posture: { ...posture, provenance: { ...posture.provenance, analysisSource: 'SERVER_MODEL' } } }, 'POSTURE_PROVENANCE'],
    ['백분율 단위', { posture: { ...posture, metrics: [{ ...posture.metrics[0], unit: 'percent' }] } }, 'POSTURE_METRIC_UNIT'],
    ['측정 불가인데 값 존재', { posture: { ...posture, metrics: [{ ...posture.metrics[0], qualityStatus: 'UNAVAILABLE' }] } }, 'POSTURE_METRIC_VALUE'],
    ['측정됨인데 값 없음', { posture: { ...posture, metrics: [{ ...posture.metrics[0], value: null }] } }, 'POSTURE_METRIC_VALUE'],
    ['학습 모델 엔진 표기', { engine: { ...engine, kind: 'AI_MODEL' } }, 'ENGINE_KIND'],
    ['기하 알고리즘에 모델명', { engine: { ...engine, kind: 'GEOMETRY_ALGORITHM', modelName: 'x', modelVersion: '1' } }, 'NUMERIC_WITH_MODEL'],
  ])('%s → 거부', (_n, patch, reason) => {
    expect(validateExecuteResponse({ ...res, ...patch }, expected)).toEqual({ ok: false, reason });
  });

  it('다른 유형 응답에 posture가 있으면 거부', () => {
    expect(validateExecuteResponse({ ...good, posture }, { jobId: JOB, attemptId: ATTEMPT, analysisType: 'PIPELINE_CHECK' })).toEqual({ ok: false, reason: 'UNEXPECTED_POSTURE' });
  });
});

describe('MOTION_ANALYSIS 응답 검증 (STEP 10)', () => {
  // 계약 Fixture(합성 좌표로 실제 엔진을 실행한 결과 — 결과 수치가 실제 환자 데이터가 아님은 Fixture reason에 표기)
  const exerciseMotion = JSON.parse(readFileSync(path.resolve(import.meta.dirname, '../../../../../packages/shared-types/contracts/fixtures/valid/exercise-motion-analysis-output.json'), 'utf8')).payload;
  const exercise = {
    motionSessionId: exerciseMotion.motionSessionId,
    definitionHash: exerciseMotion.definitionHash,
    analyzedBodySide: exerciseMotion.analyzedBodySide,
    exerciseType: exerciseMotion.exerciseType,
    referenceId: exerciseMotion.referenceComparison.reference?.referenceId ?? null,
  };
  const expected = { jobId: JOB, attemptId: ATTEMPT, analysisType: 'MOTION_ANALYSIS', exercise };
  const res = {
    ...good,
    analysisType: 'MOTION_ANALYSIS',
    source: 'PATIENT_DATA',
    engine: { ...engine, name: 'exercise-motion-analysis', kind: 'GEOMETRY_ALGORITHM' },
    metrics: [],
    exerciseMotion,
  };
  const em = (patch: Record<string, unknown>) => ({ exerciseMotion: { ...exerciseMotion, ...patch } });

  it('정상 결과는 통과', () => {
    expect(validateExecuteResponse(res, expected)).toEqual({ ok: true, value: expect.anything() });
  });

  it.each([
    ['exerciseMotion 없음', { exerciseMotion: undefined }, 'EXERCISE_SHAPE'],
    ['모르는 필드', em({ extra: 1 }), 'EXERCISE_SHAPE'],
    ['분석 출처가 모델', em({ analysisSource: 'SERVER_MODEL' }), 'EXERCISE_PROVENANCE'],
    ['3D 각도 표기', em({ measurementKind: 'TRUE_3D_ANGLE' }), 'EXERCISE_PROVENANCE'],
    ['다른 세션 결과', em({ motionSessionId: '01940000-0000-7000-8000-0000000000ff' }), 'EXERCISE_SESSION_MISMATCH'],
    ['다른 정의 해시', em({ definitionHash: 'f'.repeat(64) }), 'EXERCISE_DEFINITION_MISMATCH'],
    ['다른 측면', em({ analyzedBodySide: exerciseMotion.analyzedBodySide === 'LEFT' ? 'RIGHT' : 'LEFT' }), 'EXERCISE_TARGET_MISMATCH'],
    ['정상/비정상 품질 상태', em({ qualityStatus: 'NORMAL' }), 'EXERCISE_QUALITY'],
    ['임상 기준 임계값 표기', em({ thresholdSource: 'CLINICAL_STANDARD' }), 'EXERCISE_THRESHOLD_SOURCE'],
    ['중첩 점수 필드', em({ repetitions: [{ ...exerciseMotion.repetitions[0], score: 90 }] }), 'EXERCISE_BANNED_FIELD'],
    ['횟수 불일치', em({ repetitionSummary: { ...exerciseMotion.repetitionSummary, repetitionCount: 7 } }), 'EXERCISE_COUNT_INCONSISTENT'],
    ['판정 불가인데 횟수 0', em({ repetitionSummary: { ...exerciseMotion.repetitionSummary, countStatus: 'NOT_DETERMINABLE', repetitionCount: 0 } }), 'EXERCISE_COUNT_INCONSISTENT'],
    ['반복 시간 역순', em({ repetitions: [{ ...exerciseMotion.repetitions[0], peakAtMs: exerciseMotion.repetitions[0].endedAtMs + 1 }] }), 'EXERCISE_REPETITION_TIMES'],
    ['다른 기준 동작', em({ referenceComparison: { ...exerciseMotion.referenceComparison, reference: { ...exerciseMotion.referenceComparison.reference, referenceId: '01940000-0000-7000-8000-0000000000fe' } } }), 'EXERCISE_REFERENCE_MISMATCH'],
    ['시계열 열 길이 불일치', em({ timeSeries: { ...exerciseMotion.timeSeries, rawAngle: exerciseMotion.timeSeries.rawAngle.slice(1) } }), 'EXERCISE_TIME_SERIES'],
    ['각도 범위 밖', em({ timeSeries: { ...exerciseMotion.timeSeries, rawAngle: exerciseMotion.timeSeries.rawAngle.map(() => 400) } }), 'EXERCISE_TIME_SERIES_VALUE'],
    ['진단 아님 고지 누락', em({ limitations: [] }), 'EXERCISE_LIMITATIONS'],
    ['다른 엔진 이름', { engine: { ...engine, name: 'remove-posture-geometry', kind: 'GEOMETRY_ALGORITHM' } }, 'ENGINE_KIND'],
  ])('%s → 거부', (_n, patch, reason) => {
    expect(validateExecuteResponse({ ...res, ...patch }, expected)).toEqual({ ok: false, reason });
  });

  it('다른 유형 응답에 exerciseMotion이 있으면 거부', () => {
    expect(validateExecuteResponse({ ...good, exerciseMotion }, { jobId: JOB, attemptId: ATTEMPT, analysisType: 'PIPELINE_CHECK' })).toEqual({ ok: false, reason: 'UNEXPECTED_EXERCISE_MOTION' });
  });
});
