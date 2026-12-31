import type { Prisma } from '../generated/prisma/client.js';
import { OPEN_STATUSES } from './agent.constants.js';

/**
 * 진행 중이거나 검토를 기다리는 실행을 취소한다(사용자 취소·대화 삭제·동의 철회 공통).
 * 실행 중이던 AI 서버는 다음 Gateway 호출에서 거부되어 멈추고, 늦게 온 결과는 작업 상태 확인에서 버려진다.
 * 잠금 순서는 결과 저장과 같게 작업 → 실행이다.
 */
export async function cancelAgentRuns(tx: Prisma.TransactionClient, where: Prisma.AgentRunWhereInput, code: string): Promise<number> {
  const now = new Date();
  const agentRun = { ...where, status: { in: [...OPEN_STATUSES] } } satisfies Prisma.AgentRunWhereInput;
  await tx.aIJob.updateMany({ where: { agentRun, status: { in: ['PENDING', 'QUEUED', 'RETRYING'] } }, data: { status: 'CANCELLED', cancelRequestedAt: now, cancelledAt: now, finishedAt: now, leaseExpiresAt: null } });
  await tx.aIJob.updateMany({ where: { agentRun, status: 'RUNNING' }, data: { status: 'CANCEL_REQUESTED', cancelRequestedAt: now } });
  const { count } = await tx.agentRun.updateMany({ where: agentRun, data: { status: 'CANCELLED', errorCode: code, completedAt: now, reviewExpiresAt: null } });
  return count;
}
