import type { PrismaService } from '../database/prisma.service.js';

/**
 * 녹음(또는 환자)의 진행 중 전사 작업 취소(삭제 요청·동의 철회 공통).
 * - 대기 중 작업은 즉시 CANCELLED, 실행 중은 CANCEL_REQUESTED → Worker가 HTTP 요청을 중단하고, 늦게 온 결과는 Fencing으로 버린다.
 * - Whisper 네이티브 추론은 즉시 멈추지 않을 수 있다(AI 서버 스레드는 끝까지 돌 수 있음). 결과 저장·공개는 막힌다.
 */
export async function cancelTranscriptionJobs(prisma: PrismaService, target: { organizationId: string; recordingId?: string; patientId?: string }): Promise<number> {
  const now = new Date();
  const where = {
    organizationId: target.organizationId,
    jobType: 'TRANSCRIPTION' as const,
    ...(target.patientId ? { patientId: target.patientId } : {}),
    ...(target.recordingId ? { inputPayload: { path: ['recordingId'], equals: target.recordingId } } : {}),
  };
  const a = await prisma.aIJob.updateMany({ where: { ...where, status: { in: ['PENDING', 'QUEUED', 'RETRYING'] } }, data: { status: 'CANCELLED', cancelRequestedAt: now, cancelledAt: now, finishedAt: now, leaseExpiresAt: null } });
  const b = await prisma.aIJob.updateMany({ where: { ...where, status: 'RUNNING' }, data: { status: 'CANCEL_REQUESTED', cancelRequestedAt: now } });
  return a.count + b.count;
}
