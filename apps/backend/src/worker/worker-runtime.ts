import { Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { Queue, Worker, type Job } from 'bullmq';
import type { Server } from 'node:http';
import { AppConfigService } from '../config/app-config.service.js';
import { startMetricsServer } from '../metrics/metrics-server.js';
import { MetricsService } from '../metrics/metrics.service.js';
import { OutboxPublisher } from '../outbox/outbox.publisher.js';
import { ANALYSIS_JOB_NAME, type AnalysisQueuePayload } from '../queue/queue.constants.js';
import { bullConnection } from '../queue/redis-connection.js';
import { StorageService } from '../storage/storage.service.js';
import { AnalysisProcessor } from './analysis.processor.js';
import { MaintenanceService } from './maintenance.service.js';

const MAINTENANCE_INTERVAL_MS = 30_000;

/**
 * Worker 프로세스 실행 관리: BullMQ Queue(발행)·Worker(소비), Outbox 폴링, 정기 복구·정리, 지표 리스너.
 * 종료 신호를 받으면 새 작업 수신을 멈추고 진행 중 작업이 끝날 때까지 기다린 뒤 연결을 닫는다(graceful shutdown).
 */
@Injectable()
export class WorkerRuntime implements OnApplicationShutdown {
  private readonly logger = new Logger('WorkerRuntime');
  private queue?: Queue<AnalysisQueuePayload>;
  private worker?: Worker<AnalysisQueuePayload>;
  /** STEP 14: 음성 전사 전용 Queue·Worker(동시 실행 AI_SPEECH_WORKER_CONCURRENCY, 기본 1) */
  private speechQueue?: Queue<AnalysisQueuePayload>;
  private speechWorker?: Worker<AnalysisQueuePayload>;
  /** STEP 15: LLM 치료 일지 생성 전용 Queue(llm-generation)·Worker(동시 실행 AI_LLM_WORKER_CONCURRENCY, 기본 1) */
  private llmQueue?: Queue<AnalysisQueuePayload>;
  private llmWorker?: Worker<AnalysisQueuePayload>;
  /** STEP 16: 지식 문서 처리·재색인 전용 Queue·Worker(동시 실행 KNOWLEDGE_WORKER_CONCURRENCY, 기본 1) */
  private knowledgeQueue?: Queue<AnalysisQueuePayload>;
  private knowledgeWorker?: Worker<AnalysisQueuePayload>;
  /** STEP 17: Copilot 실행 전용 Queue·Worker(동시 실행 AGENT_WORKER_CONCURRENCY, 기본 2) */
  private agentQueue?: Queue<AnalysisQueuePayload>;
  private agentWorker?: Worker<AnalysisQueuePayload>;
  /** STEP 19: 리포트 PDF 전용 Queue·Worker(동시 실행 REPORT_MAX_CONCURRENCY, 기본 1) */
  private reportQueue?: Queue<AnalysisQueuePayload>;
  private reportWorker?: Worker<AnalysisQueuePayload>;
  private outboxTimer?: NodeJS.Timeout;
  private maintenanceTimer?: NodeJS.Timeout;
  private metricsServer?: Server;
  private stopping = false;
  private polling = false;

  constructor(
    private readonly config: AppConfigService,
    private readonly publisher: OutboxPublisher,
    private readonly processor: AnalysisProcessor,
    private readonly maintenance: MaintenanceService,
    private readonly storage: StorageService,
    private readonly metrics: MetricsService,
  ) {}

  async start(): Promise<void> {
    if (!this.config.aiInternalServiceToken) {
      this.logger.warn({ message: 'ai_internal_token_missing', note: 'AI 서버 내부 API 호출이 실패합니다(AI_AUTH_FAILED).' });
    }
    if (this.storage.configured) {
      try {
        const r = await this.storage.ensureBucket();
        this.logger.log({ message: 'storage_bucket_ready', result: r });
      } catch {
        this.logger.warn({ message: 'storage_bucket_check_failed', note: '파일 기능은 저장소 복구 후 동작합니다.' });
      }
    }

    const name = this.config.aiQueueName;
    this.queue = new Queue<AnalysisQueuePayload>(name, { connection: bullConnection(this.config.redisUrl, 'producer') });
    this.queue.on('error', (e) => this.logger.warn({ message: 'queue_error', errorName: e.name }));

    this.worker = new Worker<AnalysisQueuePayload>(
      name,
      async (job: Job<AnalysisQueuePayload>) => {
        if (job.name !== ANALYSIS_JOB_NAME) throw new Error('unknown job name');
        return this.processor.process(job.data);
      },
      {
        connection: bullConnection(this.config.redisUrl, 'worker'),
        concurrency: this.config.aiWorkerConcurrency,
        // 처리 중 잠금 갱신이 끊기면(프로세스 종료) BullMQ가 작업을 다시 대기열로 돌린다(stalled 복구)
        lockDuration: 30_000,
        maxStalledCount: 2,
      },
    );
    this.worker.on('error', (e) => this.logger.warn({ message: 'worker_error', errorName: e.name }));
    const speechName = `${name}-speech`;
    this.speechQueue = new Queue<AnalysisQueuePayload>(speechName, { connection: bullConnection(this.config.redisUrl, 'producer') });
    this.speechQueue.on('error', (e) => this.logger.warn({ message: 'queue_error', queue: 'speech', errorName: e.name }));
    this.speechWorker = new Worker<AnalysisQueuePayload>(
      speechName,
      async (job: Job<AnalysisQueuePayload>) => {
        if (job.name !== ANALYSIS_JOB_NAME) throw new Error('unknown job name');
        return this.processor.process(job.data);
      },
      { connection: bullConnection(this.config.redisUrl, 'worker'), concurrency: this.config.aiSpeechWorkerConcurrency, lockDuration: 30_000, maxStalledCount: 2 },
    );
    this.speechWorker.on('error', (e) => this.logger.warn({ message: 'worker_error', queue: 'speech', errorName: e.name }));
    const llmName = `${name}-llm-generation`;
    this.llmQueue = new Queue<AnalysisQueuePayload>(llmName, { connection: bullConnection(this.config.redisUrl, 'producer') });
    this.llmQueue.on('error', (e) => this.logger.warn({ message: 'queue_error', queue: 'llm-generation', errorName: e.name }));
    this.llmWorker = new Worker<AnalysisQueuePayload>(
      llmName,
      async (job: Job<AnalysisQueuePayload>) => {
        if (job.name !== ANALYSIS_JOB_NAME) throw new Error('unknown job name');
        return this.processor.process(job.data);
      },
      { connection: bullConnection(this.config.redisUrl, 'worker'), concurrency: this.config.aiLlmWorkerConcurrency, lockDuration: 30_000, maxStalledCount: 2 },
    );
    this.llmWorker.on('error', (e) => this.logger.warn({ message: 'worker_error', queue: 'llm-generation', errorName: e.name }));
    const knowledgeName = `${name}-knowledge`;
    this.knowledgeQueue = new Queue<AnalysisQueuePayload>(knowledgeName, { connection: bullConnection(this.config.redisUrl, 'producer') });
    this.knowledgeQueue.on('error', (e) => this.logger.warn({ message: 'queue_error', queue: 'knowledge', errorName: e.name }));
    this.knowledgeWorker = new Worker<AnalysisQueuePayload>(
      knowledgeName,
      async (job: Job<AnalysisQueuePayload>) => {
        if (job.name !== ANALYSIS_JOB_NAME) throw new Error('unknown job name');
        return this.processor.process(job.data);
      },
      { connection: bullConnection(this.config.redisUrl, 'worker'), concurrency: this.config.knowledgeWorkerConcurrency, lockDuration: 30_000, maxStalledCount: 2 },
    );
    this.knowledgeWorker.on('error', (e) => this.logger.warn({ message: 'worker_error', queue: 'knowledge', errorName: e.name }));
    const agentName = `${name}-agent-workflow`;
    this.agentQueue = new Queue<AnalysisQueuePayload>(agentName, { connection: bullConnection(this.config.redisUrl, 'producer') });
    this.agentQueue.on('error', (e) => this.logger.warn({ message: 'queue_error', queue: 'agent-workflow', errorName: e.name }));
    this.agentWorker = new Worker<AnalysisQueuePayload>(
      agentName,
      async (job: Job<AnalysisQueuePayload>) => {
        if (job.name !== ANALYSIS_JOB_NAME) throw new Error('unknown job name');
        return this.processor.process(job.data);
      },
      { connection: bullConnection(this.config.redisUrl, 'worker'), concurrency: this.config.agentWorkerConcurrency, lockDuration: 30_000, maxStalledCount: 2 },
    );
    this.agentWorker.on('error', (e) => this.logger.warn({ message: 'worker_error', queue: 'agent-workflow', errorName: e.name }));
    const reportName = `${name}-report-generation`;
    this.reportQueue = new Queue<AnalysisQueuePayload>(reportName, { connection: bullConnection(this.config.redisUrl, 'producer') });
    this.reportQueue.on('error', (e) => this.logger.warn({ message: 'queue_error', queue: 'report-generation', errorName: e.name }));
    this.reportWorker = new Worker<AnalysisQueuePayload>(
      reportName,
      async (job: Job<AnalysisQueuePayload>) => {
        if (job.name !== ANALYSIS_JOB_NAME) throw new Error('unknown job name');
        return this.processor.process(job.data);
      },
      { connection: bullConnection(this.config.redisUrl, 'worker'), concurrency: this.config.reportMaxConcurrency, lockDuration: 30_000, maxStalledCount: 2 },
    );
    this.reportWorker.on('error', (e) => this.logger.warn({ message: 'worker_error', queue: 'report-generation', errorName: e.name }));
    this.worker.on('failed', (job, err) =>
      this.logger.warn({ message: 'queue_job_failed', aiJobId: job?.data?.aiJobId, attemptsMade: job?.attemptsMade, errorName: err.name, errorCode: err.message.slice(0, 80) }),
    );

    const pollMs = this.config.outboxPollIntervalMs;
    const loop = async () => {
      if (this.stopping || this.polling || !this.queue) return;
      this.polling = true;
      try {
        await this.publisher.publishBatch(this.queue, this.speechQueue, this.llmQueue, this.knowledgeQueue, this.agentQueue, this.reportQueue);
      } catch (e) {
        this.logger.warn({ message: 'outbox_poll_failed', errorName: e instanceof Error ? e.name : 'unknown' });
      } finally {
        this.polling = false;
      }
    };
    this.outboxTimer = setInterval(() => void loop(), pollMs);
    this.maintenanceTimer = setInterval(() => void this.runMaintenance(), MAINTENANCE_INTERVAL_MS);
    void loop();

    const port = this.config.metricsPort;
    if (port) {
      this.metrics.enableDefaultMetrics('remove_worker_');
      this.metricsServer = startMetricsServer(this.metrics, this.config.metricsHost, port, async () => {
        await this.publisher.refreshPendingGauge().catch(() => undefined);
        const counts = await this.queue?.getJobCounts('waiting', 'active', 'delayed', 'failed').catch(() => undefined);
        if (counts) {
          this.metrics.queueWaiting.set(counts.waiting ?? 0);
          this.metrics.queueActive.set(counts.active ?? 0);
          this.metrics.queueDelayed.set(counts.delayed ?? 0);
          this.metrics.queueFailed.set(counts.failed ?? 0);
        }
      });
    }
    this.logger.log({ message: 'worker_started', queue: name, concurrency: this.config.aiWorkerConcurrency, speechQueue: speechName, speechConcurrency: this.config.aiSpeechWorkerConcurrency, llmQueue: llmName, llmConcurrency: this.config.aiLlmWorkerConcurrency, metricsPort: port ?? null });
  }

  async runMaintenance(): Promise<void> {
    if (this.stopping) return;
    try {
      await this.maintenance.recoverStaleJobs();
      await this.maintenance.cleanupStorage();
      await this.maintenance.expirePoseSessions();
      await this.maintenance.purgeConsultationAudio();
      await this.maintenance.maintainKnowledge();
      await this.maintenance.maintainAgent();
      await this.maintenance.maintainReports();
    } catch (e) {
      this.logger.warn({ message: 'maintenance_failed', errorName: e instanceof Error ? e.name : 'unknown' });
    }
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopping = true;
    clearInterval(this.outboxTimer);
    clearInterval(this.maintenanceTimer);
    this.metricsServer?.close();
    // 진행 중 작업 완료 대기 후 종료(잠금이 남아 있으면 BullMQ stalled 복구가 이어받는다)
    await this.worker?.close().catch(() => undefined);
    await this.speechWorker?.close().catch(() => undefined);
    await this.queue?.close().catch(() => undefined);
    await this.speechQueue?.close().catch(() => undefined);
    await this.llmWorker?.close().catch(() => undefined);
    await this.llmQueue?.close().catch(() => undefined);
    await this.knowledgeWorker?.close().catch(() => undefined);
    await this.knowledgeQueue?.close().catch(() => undefined);
    await this.agentWorker?.close().catch(() => undefined);
    await this.agentQueue?.close().catch(() => undefined);
    await this.reportWorker?.close().catch(() => undefined);
    await this.reportQueue?.close().catch(() => undefined);
    this.logger.log({ message: 'worker_stopped' });
  }
}
