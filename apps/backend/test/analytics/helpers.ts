import { randomUUID } from 'node:crypto';
import type { AnalysisResult, PrismaClient } from '../../src/generated/prisma/client.js';
import type { Client } from '../agent/helpers.js';

export { createAgentApp, daysAgo, setAgentEnv, simpleScript, work, world, type AgentApp, type World } from '../agent/helpers.js';

export async function get<T = Record<string, never>>(who: Client, path: string): Promise<T> {
  const r = await who.get(path);
  if (r.status !== 200) throw new Error(`${path} ${r.status} ${JSON.stringify(r.body)}`);
  return r.body.data as T;
}

/** 같은 촬영 세션을 다시 분석한 결과(검토 전) */
export async function reanalyse(prisma: PrismaClient, id: string, edit: (details: Record<string, never>) => void) {
  const { id: _id, ...old } = (await prisma.analysisResult.findUniqueOrThrow({ where: { id } })) as AnalysisResult;
  const job = await prisma.aIJob.findUniqueOrThrow({ where: { id: old.aiJobId } });
  const details = structuredClone(old.details) as Record<string, never>;
  edit(details);
  return prisma.$transaction(async (tx) => {
    const j = await tx.aIJob.create({ data: { organizationId: job.organizationId, patientId: job.patientId, requestedByUserId: job.requestedByUserId, requestedByMembershipId: job.requestedByMembershipId, jobType: job.jobType, status: 'SUCCEEDED', motionSessionId: job.motionSessionId, idempotencyKey: randomUUID(), attempts: 1, progress: 100, startedAt: new Date(), finishedAt: new Date() } });
    const e = await tx.aIExecution.create({ data: { organizationId: job.organizationId, aiJobId: j.id, operation: job.jobType, attemptNumber: 1, status: 'SUCCEEDED', startedAt: new Date(), finishedAt: new Date(), latencyMs: 300 } });
    return tx.analysisResult.create({ data: { ...(old as object), details, aiJobId: j.id, executionId: e.id, createdAt: new Date() } as never });
  });
}
export const publishResult = (prisma: PrismaClient, organizationId: string, analysisResultId: string, membershipId: string) => prisma.analysisResultPublication.create({ data: { organizationId, analysisResultId, publishedByMembershipId: membershipId } });
