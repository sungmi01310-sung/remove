import { Injectable, Logger } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { logAnalysisEvent } from '../common/logging/analysis-events.js';
import { AppConfigService } from '../config/app-config.service.js';
import { PrismaService } from '../database/prisma.service.js';
import { MetricsService } from '../metrics/metrics.service.js';
import { ANALYSIS_JOB_NAME, type AnalysisQueuePayload } from '../queue/queue.constants.js';

interface ClaimedEvent {
  id: string;
  aggregate_id: string;
  organization_id: string;
  attempts: number;
}

interface JobForPublish {
  status: string;
  attempts: number;
  maxAttempts: number;
  jobType: string;
  requestId: string | null;
}

const BATCH = 20;
const MAX_PUBLISH_ATTEMPTS = 20;
const QUEUE_ADD_TIMEOUT_MS = 3000;

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([promise, new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error('timeout')), ms)))]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Transactional Outbox Publisher (Worker 프로세스).
 * - PENDING 이벤트를 FOR UPDATE SKIP LOCKED로 가져와(여러 Worker 동시 실행 안전) BullMQ에 발행한다.
 * - BullMQ jobId = Outbox 이벤트 ID → 발행 후 커밋 전에 프로세스가 죽어 같은 이벤트를 다시 발행해도 Queue에 중복이 생기지 않는다.
 * - 발행 성공: 이벤트 PUBLISHED, 작업 PENDING → QUEUED (같은 트랜잭션)
 * - Redis 장애: 이벤트는 PENDING으로 남고 지수 백오프(availableAt) 후 재시도. 한도 초과 시 이벤트 FAILED, 작업 FAILED.
 * - payload에는 식별자만 있다(queue.constants.ts).
 */
@Injectable()
export class OutboxPublisher {
  private readonly logger = new Logger('OutboxPublisher');

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly metrics: MetricsService,
  ) {}

  /** 한 번의 폴링. 발행한 이벤트 수를 반환한다. */
  /** STEP 14: TRANSCRIPTION 작업은 speechQueue(있으면)로 — 긴 STT가 기존 분석 Queue를 막지 않게 분리 */
  /** STEP 15: NOTE_GENERATION 작업은 llmQueue(llm-generation, 있으면)로 — CPU LLM 추론이 다른 Queue를 막지 않게 분리 */
  /** STEP 16: 지식 문서 처리·재색인은 knowledgeQueue로, 답변 생성은 일지 생성과 같은 llmQueue로(LLM을 동시에 두 번 돌리지 않는다) */
  async publishBatch(queue: Queue, speechQueue?: Queue, llmQueue?: Queue, knowledgeQueue?: Queue, agentQueue?: Queue, reportQueue?: Queue): Promise<number> {
    const route = (jobType: string): Queue => {
      if (jobType === 'TRANSCRIPTION') return speechQueue ?? queue;
      if (jobType === 'NOTE_GENERATION' || jobType === 'KNOWLEDGE_ANSWER_GENERATION') return llmQueue ?? queue;
      if (jobType === 'KNOWLEDGE_INDEXING' || jobType === 'KNOWLEDGE_EMBEDDING_REBUILD') return knowledgeQueue ?? queue;
      // STEP 17: Copilot은 기록 조회·검증이 대부분이라 따로 두고, LLM 호출만 AI 서버의 공용 슬롯에서 차례를 기다린다
      if (jobType === 'AGENT_WORKFLOW_RUN' || jobType === 'AGENT_WORKFLOW_RESUME') return agentQueue ?? queue;
      // STEP 19: 브라우저를 쓰는 PDF 만들기는 동시 실행 수를 따로 제한한다
      if (jobType === 'REPORT_GENERATION') return reportQueue ?? queue;
      return queue;
    };
    let published = 0;
    await this.prisma.$transaction(
      async (tx) => {
        const events = await tx.$queryRaw<ClaimedEvent[]>`
          SELECT id, aggregate_id, organization_id, attempts
          FROM outbox_events
          WHERE status = 'PENDING' AND available_at <= now() AND aggregate_type = 'AIJob'
          ORDER BY available_at, id
          LIMIT ${BATCH}
          FOR UPDATE SKIP LOCKED`;
        for (const event of events) {
          const job: JobForPublish | null = await tx.aIJob.findUnique({
            where: { id: event.aggregate_id },
            select: { status: true, attempts: true, maxAttempts: true, jobType: true, requestId: true },
          });
          if (!job || job.status === 'CANCELLED' || job.status === 'SUCCEEDED' || job.status === 'FAILED') {
            // 발행 전에 종료(취소 등)된 작업: Queue에 넣지 않는다
            await tx.outboxEvent.update({ where: { id: event.id }, data: { status: 'PUBLISHED', publishedAt: new Date(), lastErrorCode: 'SKIPPED_TERMINAL' } });
            this.metrics.outboxPublished.inc({ outcome: 'skipped' });
            continue;
          }
          const payload: AnalysisQueuePayload = { aiJobId: event.aggregate_id, organizationId: event.organization_id, requestId: job.requestId, schemaVersion: '1.0' };
          try {
            await withTimeout(
              route(job.jobType).add(ANALYSIS_JOB_NAME, payload, {
                jobId: event.id,
                attempts: Math.max(1, job.maxAttempts - job.attempts),
                backoff: { type: 'exponential', delay: this.config.aiJobBackoffMs },
                removeOnComplete: { age: 3600, count: 1000 },
                removeOnFail: { age: 86_400, count: 5000 },
              }),
              QUEUE_ADD_TIMEOUT_MS,
            );
          } catch (error) {
            const attempts = event.attempts + 1;
            const exhausted = attempts >= MAX_PUBLISH_ATTEMPTS;
            const delayMs = Math.min(60_000, 500 * 2 ** Math.min(attempts, 7));
            await tx.outboxEvent.update({
              where: { id: event.id },
              data: { attempts, lastErrorCode: 'QUEUE_UNAVAILABLE', status: exhausted ? 'FAILED' : 'PENDING', availableAt: new Date(Date.now() + delayMs) },
            });
            if (exhausted) {
              await tx.aIJob.updateMany({
                where: { id: event.aggregate_id, status: { in: ['PENDING', 'RETRYING'] } },
                data: { status: 'FAILED', errorCode: 'QUEUE_PUBLISH_FAILED', errorMessage: 'Queue 발행에 반복 실패했습니다.', finishedAt: new Date() },
              });
            }
            this.metrics.outboxPublished.inc({ outcome: exhausted ? 'failed' : 'retry' });
            this.logger.warn({ message: 'outbox_publish_failed', outboxEventId: event.id, attempts, errorName: error instanceof Error ? error.name : 'unknown' });
            continue;
          }
          await tx.outboxEvent.update({ where: { id: event.id }, data: { status: 'PUBLISHED', publishedAt: new Date(), attempts: event.attempts + 1 } });
          await tx.aIJob.updateMany({ where: { id: event.aggregate_id, status: 'PENDING' }, data: { status: 'QUEUED', queuedAt: new Date(), externalJobId: event.id } });
          await tx.aIJob.updateMany({ where: { id: event.aggregate_id, status: 'RETRYING' }, data: { externalJobId: event.id } });
          this.metrics.outboxPublished.inc({ outcome: 'published' });
          logAnalysisEvent(this.logger, 'log', 'ANALYSIS_ENQUEUED', { requestId: job.requestId, jobId: event.aggregate_id, outboxEventId: event.id, analysisType: job.jobType, status: 'QUEUED' });
          published += 1;
        }
      },
      { timeout: 30_000, maxWait: 5_000 },
    );
    return published;
  }

  async refreshPendingGauge(): Promise<void> {
    const pending = await this.prisma.outboxEvent.count({ where: { status: 'PENDING' } });
    this.metrics.outboxPending.set(pending);
  }
}
