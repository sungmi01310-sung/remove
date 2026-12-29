import { randomUUID } from 'node:crypto';
import type { AnalysisExecuteRequest, AnalysisExecuteResponse } from '@remove/shared-types';
import type { AppConfigService } from '../../src/config/app-config.service.js';
import { ConsentPolicy } from '../../src/consents/consent.policy.js';
import type { PrismaService } from '../../src/database/prisma.service.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import type { AiIntegrationService } from '../../src/integrations/ai/ai-integration.service.js';
import { MetricsService } from '../../src/metrics/metrics.service.js';
import { OutboxPublisher } from '../../src/outbox/outbox.publisher.js';
import { AnalysisProcessor } from '../../src/worker/analysis.processor.js';
import { MaintenanceService } from '../../src/worker/maintenance.service.js';
import type { StorageService } from '../../src/storage/storage.service.js';

export { Client, createApp, setTestEnv, fixtures } from '../auth/helpers.js';
export type { TestApp } from '../auth/helpers.js';

/** 테스트 전용 내부 서비스 Token(실제 비밀 아님) */
export const TEST_INTERNAL_TOKEN = 'test-only-internal-service-token-0123456789abcdef';
export const idem = () => `test-${randomUUID()}`;

export function workerConfig(over: Partial<Record<string, unknown>> = {}): AppConfigService {
  return {
    isProduction: false,
    aiJobLeaseMs: 60_000,
    aiJobBackoffMs: 100,
    aiJobRequeueAfterMs: 600_000,
    aiJobMaxAttempts: 3,
    ...over,
  } as unknown as AppConfigService;
}

type ExecFn = (req: AnalysisExecuteRequest, signal?: AbortSignal) => Promise<AnalysisExecuteResponse>;

/** AI 서버 호출만 대체하는 스텁(Worker 로직의 DB 정합성 검증용). 실제 FastAPI 경로는 pipeline-spec(E2E)에서 검증한다. */
export function stubAi(exec: ExecFn): AiIntegrationService {
  return { executeAnalysis: (req: AnalysisExecuteRequest, _rid: string, signal?: AbortSignal) => exec(req, signal) } as unknown as AiIntegrationService;
}

export function okResponse(req: AnalysisExecuteRequest, over: Partial<AnalysisExecuteResponse> = {}): AnalysisExecuteResponse {
  return {
    schemaVersion: '1.0',
    requestId: req.requestId ?? null,
    jobId: req.jobId,
    attemptId: req.attemptId,
    analysisType: req.analysisType,
    status: 'COMPLETED',
    source: req.analysisType === 'PIPELINE_CHECK' ? 'SYNTHETIC_TEST' : 'PATIENT_DATA',
    engine: { name: 'numpy-geometry-check', version: '1.0.0', kind: 'NUMERIC_CHECK', modelName: null, modelVersion: null, device: 'cpu' },
    metrics: [{ code: 'ANGLE_BETWEEN_VECTORS', value: 90, unit: 'deg' }],
    qualityFlags: ['SYNTHETIC_INPUT', 'NOT_A_CLINICAL_RESULT'],
    warnings: [],
    execution: { durationMs: 0.5, startedAt: new Date().toISOString(), finishedAt: new Date().toISOString() },
    ...over,
  };
}

/** storage: STEP 10 운동 분석 시계열 저장용(생략하면 저장소 없음 — 시계열이 필요한 작업은 저장하지 않고 실패) */
export function processorWith(prisma: PrismaClient, ai: AiIntegrationService, cfg = workerConfig(), storage: unknown = null) {
  const db = prisma as unknown as PrismaService;
  return new AnalysisProcessor(db, ai, new ConsentPolicy(db), cfg, new MetricsService(), storage as StorageService | null);
}

export function publisherWith(prisma: PrismaClient, cfg = workerConfig()) {
  return new OutboxPublisher(prisma as unknown as PrismaService, cfg, new MetricsService());
}

export function maintenanceWith(prisma: PrismaClient, cfg = workerConfig()) {
  return new MaintenanceService(prisma as unknown as PrismaService, cfg, new MetricsService(), { configured: false } as unknown as StorageService);
}

/** Outbox Publisher의 Queue 의존성 테스트 더블(발행 호출 기록). 실제 BullMQ 경로는 pipeline-spec에서 검증한다. */
export function recordingQueue(fail = false) {
  const added: Array<{ name: string; data: unknown; opts: { jobId?: string; attempts?: number } }> = [];
  return {
    added,
    queue: {
      add: async (name: string, data: unknown, opts: { jobId?: string; attempts?: number }) => {
        if (fail) throw new Error('redis down');
        added.push({ name, data, opts });
        return { id: opts.jobId };
      },
    } as never,
  };
}

export async function waitFor<T>(fn: () => Promise<T>, until: (v: T) => boolean, timeoutMs = 20_000, everyMs = 100): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (until(v)) return v;
    if (Date.now() > deadline) throw new Error(`waitFor timeout; last=${JSON.stringify(v)}`);
    await new Promise((r) => setTimeout(r, everyMs));
  }
}
