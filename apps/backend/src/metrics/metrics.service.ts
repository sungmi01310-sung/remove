import { Injectable } from '@nestjs/common';
import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from 'prom-client';

/**
 * Prometheus 지표 (프로세스별 Registry).
 * Label에는 환자·사용자·요청·작업 ID를 넣지 않는다 — job_type·outcome·route 템플릿처럼 값의 종류가 정해진 항목만 사용한다.
 */
@Injectable()
export class MetricsService {
  readonly registry = new Registry();

  readonly httpRequests = new Counter({
    name: 'remove_http_requests_total',
    help: 'HTTP 요청 수',
    labelNames: ['method', 'route', 'status_class'] as const,
    registers: [this.registry],
  });
  readonly httpDuration = new Histogram({
    name: 'remove_http_request_duration_seconds',
    help: 'HTTP 요청 처리 시간(초)',
    labelNames: ['method', 'route'] as const,
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
    registers: [this.registry],
  });
  readonly aiJobsCreated = new Counter({
    name: 'remove_analysis_jobs_created_total',
    help: '생성된 분석 작업 수',
    labelNames: ['job_type'] as const,
    registers: [this.registry],
  });
  readonly jobsCompleted = new Counter({
    name: 'remove_analysis_jobs_completed_total',
    help: '완료된 분석 작업 수',
    labelNames: ['job_type'] as const,
    registers: [this.registry],
  });
  readonly jobsFailed = new Counter({
    name: 'remove_analysis_jobs_failed_total',
    help: '최종 실패한 분석 작업 수',
    labelNames: ['job_type'] as const,
    registers: [this.registry],
  });
  readonly jobsRetried = new Counter({
    name: 'remove_analysis_retry_total',
    help: '재시도로 전환된 시도 수',
    labelNames: ['job_type'] as const,
    registers: [this.registry],
  });
  readonly jobsCancelled = new Counter({
    name: 'remove_analysis_jobs_cancelled_total',
    help: '취소된 분석 작업 수',
    labelNames: ['job_type'] as const,
    registers: [this.registry],
  });
  readonly lateResultsDiscarded = new Counter({
    name: 'remove_analysis_late_results_discarded_total',
    help: 'fencing으로 폐기된 늦은 결과 수',
    labelNames: ['job_type'] as const,
    registers: [this.registry],
  });
  readonly storageErrors = new Counter({
    name: 'remove_storage_errors_total',
    help: 'Object Storage 오류 수',
    labelNames: ['operation'] as const,
    registers: [this.registry],
  });
  readonly aiJobDuration = new Histogram({
    name: 'remove_analysis_job_execution_seconds',
    help: 'Worker의 AI 작업 실행 시간(초, 시도 단위)',
    labelNames: ['job_type', 'outcome'] as const,
    buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60],
    registers: [this.registry],
  });
  readonly aiJobQueueWait = new Histogram({
    name: 'remove_analysis_queue_wait_seconds',
    help: '작업 생성부터 처리 시작까지 대기 시간(초)',
    labelNames: ['job_type'] as const,
    buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 300],
    registers: [this.registry],
  });
  readonly outboxPublished = new Counter({
    name: 'remove_outbox_publish_total',
    help: 'Outbox 발행 시도 결과',
    labelNames: ['outcome'] as const,
    registers: [this.registry],
  });
  readonly outboxPending = new Gauge({
    name: 'remove_outbox_pending_events',
    help: '발행 대기 중인 Outbox 이벤트 수(마지막 폴링 기준)',
    registers: [this.registry],
  });
  readonly staleRecovered = new Counter({
    name: 'remove_analysis_jobs_recovered_total',
    help: '임대 만료·Queue 유실로 복구된 작업 수',
    labelNames: ['action'] as const,
    registers: [this.registry],
  });
  readonly queueWaiting = new Gauge({ name: 'remove_analysis_queue_waiting', help: 'BullMQ 대기 작업 수(수집 시점)', registers: [this.registry] });
  readonly queueActive = new Gauge({ name: 'remove_analysis_queue_active', help: 'BullMQ 실행 중 작업 수(수집 시점)', registers: [this.registry] });
  readonly queueDelayed = new Gauge({ name: 'remove_analysis_queue_delayed', help: 'BullMQ 지연(백오프) 작업 수(수집 시점)', registers: [this.registry] });
  readonly queueFailed = new Gauge({ name: 'remove_analysis_queue_failed', help: 'BullMQ 실패 보관 작업 수(수집 시점)', registers: [this.registry] });

  // ── STEP 13 실시간 분석(Socket.IO). Label에 세션·사용자·환자 ID를 넣지 않는다 ──
  readonly liveConnections = new Gauge({ name: 'remove_live_socket_connections', help: '현재 인스턴스의 실시간 Socket 연결 수', labelNames: ['role'] as const, registers: [this.registry] });
  readonly liveActiveSessions = new Gauge({ name: 'remove_live_active_sessions', help: '현재 인스턴스가 Writer로 처리 중인 실시간 세션 수', registers: [this.registry] });
  readonly liveConnectRejected = new Counter({ name: 'remove_live_socket_rejected_total', help: '거부된 Socket 연결 수', labelNames: ['reason'] as const, registers: [this.registry] });
  readonly liveFramesAccepted = new Counter({ name: 'remove_live_frames_accepted_total', help: '엔진이 처리한 프레임 수', registers: [this.registry] });
  readonly liveFramesDropped = new Counter({ name: 'remove_live_frames_dropped_total', help: '버린 프레임 수(Backpressure·오래된 세대·Rate Limit)', labelNames: ['reason'] as const, registers: [this.registry] });
  readonly liveBatchesRejected = new Counter({ name: 'remove_live_batches_rejected_total', help: '거부된 Batch 수', labelNames: ['reason'] as const, registers: [this.registry] });
  readonly liveDuplicateBatches = new Counter({ name: 'remove_live_duplicate_batches_total', help: '중복(재전송) Batch 수', registers: [this.registry] });
  readonly liveSequenceGaps = new Counter({ name: 'remove_live_sequence_gaps_total', help: '누락된 Sequence 수(생성하지 않고 공백으로 처리)', registers: [this.registry] });
  readonly liveBatchProcessing = new Histogram({
    name: 'remove_live_batch_processing_seconds',
    help: '서버의 Batch 처리 시간(검증+엔진, 초)',
    buckets: [0.0005, 0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25],
    registers: [this.registry],
  });
  readonly liveRevocations = new Counter({ name: 'remove_live_revocations_total', help: '권한 회수로 끊은 Socket 수', labelNames: ['reason'] as const, registers: [this.registry] });
  readonly liveWriterTakeovers = new Counter({ name: 'remove_live_writer_takeovers_total', help: 'Writer 교체(세대 증가) 수', registers: [this.registry] });

  // ── STEP 16 Knowledge AI. Label에 질문·문서·기관·사용자를 넣지 않는다 ──
  readonly ragSearches = new Counter({ name: 'rag_search_requests_total', help: '지식 검색 요청 수', labelNames: ['strategy', 'outcome'] as const, registers: [this.registry] });
  readonly ragAnswers = new Counter({ name: 'rag_answer_results_total', help: '근거 기반 답변 상태별 수', labelNames: ['status'] as const, registers: [this.registry] });
  readonly ragDocumentsProcessed = new Counter({ name: 'rag_documents_processed_total', help: '본문 추출·조각 저장까지 끝난 문서 버전 수', labelNames: ['source_format'] as const, registers: [this.registry] });
  readonly ragEmbeddingsStored = new Counter({ name: 'rag_embeddings_stored_total', help: '저장한 문서 임베딩 수', labelNames: ['model'] as const, registers: [this.registry] });
  readonly ragStageDuration = new Histogram({
    name: 'rag_stage_duration_seconds',
    help: '지식 검색·답변 단계별 시간(초)',
    labelNames: ['stage'] as const,
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 120, 300],
    registers: [this.registry],
  });

  // ── STEP 17 AI Copilot(실행·환자·사용자 ID는 라벨에 넣지 않는다) ──
  readonly agentToolCalls = new Counter({ name: 'agent_tool_calls_total', help: 'Copilot 기록 조회 수', labelNames: ['tool', 'status'] as const, registers: [this.registry] });
  readonly agentToolDuration = new Histogram({ name: 'agent_tool_duration_seconds', help: 'Copilot 기록 조회 시간(초)', labelNames: ['tool'] as const, buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60], registers: [this.registry] });
  readonly agentAccessDenied = new Counter({ name: 'agent_access_denied_total', help: 'Gateway가 거부한 호출 수', labelNames: ['code'] as const, registers: [this.registry] });
  readonly agentRunOutcomes = new Counter({ name: 'agent_run_outcomes_total', help: '실행 상태 확정 수', labelNames: ['status', 'intent'] as const, registers: [this.registry] });
  readonly agentReviews = new Counter({ name: 'agent_reviews_total', help: '치료사 검토 결정 수', labelNames: ['decision'] as const, registers: [this.registry] });
  readonly agentReviewWaiting = new Gauge({ name: 'agent_review_waiting', help: '검토를 기다리는 초안 수', registers: [this.registry] });
  readonly agentResumes = new Counter({ name: 'agent_resume_total', help: '재개·이어서 실행 수', labelNames: ['reason'] as const, registers: [this.registry] });
  // STEP 19: 환자·리포트·치료사 식별자는 라벨에 넣지 않는다
  readonly reportVersionsCreated = new Counter({ name: 'report_versions_created_total', help: '만든 리포트 버전 수', labelNames: ['kind'] as const, registers: [this.registry] });
  readonly reportReviews = new Counter({ name: 'report_reviews_total', help: '리포트 검토 결정 수', labelNames: ['decision'] as const, registers: [this.registry] });
  readonly reportRender = new Histogram({ name: 'report_render_duration_seconds', help: 'PDF 렌더링 시간(초)', buckets: [0.25, 0.5, 1, 2, 4, 8, 15, 30, 60], registers: [this.registry] });
  readonly reportPdfBytes = new Histogram({ name: 'report_pdf_size_bytes', help: 'PDF 크기(바이트)', buckets: [25_000, 50_000, 100_000, 250_000, 500_000, 1_000_000, 5_000_000, 20_000_000], registers: [this.registry] });
  readonly reportPdfPages = new Histogram({ name: 'report_pdf_pages', help: 'PDF 쪽수', buckets: [1, 2, 4, 8, 15, 30, 60, 80], registers: [this.registry] });
  readonly reportDownloads = new Counter({ name: 'report_downloads_total', help: 'PDF 내려받기 요청 수', labelNames: ['role', 'outcome'] as const, registers: [this.registry] });
  readonly agentRemovedClaims = new Counter({ name: 'agent_validation_failures_total', help: '근거 확인에서 뺀 문장 수', labelNames: ['reason'] as const, registers: [this.registry] });

  /** 시도 결과를 종류별 카운터로 기록 */
  recordOutcome(jobType: string, outcome: string): void {
    const labels = { job_type: jobType };
    if (outcome === 'succeeded') this.jobsCompleted.inc(labels);
    else if (outcome === 'failed') this.jobsFailed.inc(labels);
    else if (outcome === 'retry') this.jobsRetried.inc(labels);
    else if (outcome === 'cancelled') this.jobsCancelled.inc(labels);
    else if (outcome === 'late_discarded') this.lateResultsDiscarded.inc(labels);
  }

  private defaultsCollected = false;

  enableDefaultMetrics(prefix: string): void {
    if (this.defaultsCollected) return;
    collectDefaultMetrics({ register: this.registry, prefix });
    this.defaultsCollected = true;
  }
}
