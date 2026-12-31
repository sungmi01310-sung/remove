import { randomUUID } from 'node:crypto';
import type { CreateReportRequest, ReportDetail, ReportVersionDetail } from '@remove/shared-types';
import { AppConfigService } from '../../src/config/app-config.service.js';
import { ConsentPolicy } from '../../src/consents/consent.policy.js';
import { PrismaService } from '../../src/database/prisma.service.js';
import { MetricsService } from '../../src/metrics/metrics.service.js';
import { ReportJobHandler } from '../../src/reports/report-job.handler.js';
import { ReportRenderer } from '../../src/reports/report-renderer.service.js';
import type { StorageService } from '../../src/storage/storage.service.js';
import { AnalysisProcessor } from '../../src/worker/analysis.processor.js';
import { MaintenanceService } from '../../src/worker/maintenance.service.js';
import { type AgentApp, type Client, createAgentApp, setAgentEnv, world, type World } from '../agent/helpers.js';
import { publisherWith, recordingQueue } from '../pipeline/helpers.js';

export { Client, daysAgo, type World } from '../agent/helpers.js';
export { get, publishResult, reanalyse } from '../analytics/helpers.js';

/** Worker 쪽은 실제 코드·실제 브라우저다. 저장소만 메모리 대역이다(실제 RustFS는 브라우저 E2E에서 확인). */
export async function reportWorld() {
  setAgentEnv();
  const t: AgentApp = await createAgentApp();
  const w: World = await world(t);
  const db = t.app.get(PrismaService, { strict: false });
  const config = t.app.get(AppConfigService, { strict: false });
  const storage = t.storage as unknown as StorageService;
  const renderer = new ReportRenderer(config);
  const handler = new ReportJobHandler(db, config, new ConsentPolicy(db), storage, renderer, new MetricsService());
  const processor = new AnalysisProcessor(db, t.ai as never, new ConsentPolicy(db), config, new MetricsService(), storage, null, null, handler);
  const maintenance = new MaintenanceService(db, config, new MetricsService(), storage, null, null, handler);

  const post = async <T>(who: Client, path: string, body: object = {}, status = 200): Promise<T> => {
    const r = await who.post(path, body);
    if (r.status !== status) throw new Error(`${path} ${r.status} ${JSON.stringify(r.body)}`);
    return r.body.data as T;
  };
  const request = (over: Partial<CreateReportRequest> = {}): CreateReportRequest => ({ clientRequestId: randomUUID(), patientId: w.m.p1.patientId!, kind: 'COMPREHENSIVE_REPORT', period: 'LAST_30_DAYS', ...over });
  const create = (over: Partial<CreateReportRequest> = {}, who: Client = w.c.lead) => post<ReportDetail>(who, '/reports', request(over), 201);
  const version = async (id: string, v = 1, who: Client = w.c.lead) => {
    const r = await who.get(`/reports/${id}/versions/${v}`);
    if (r.status !== 200) throw new Error(`version ${r.status} ${JSON.stringify(r.body)}`);
    return r.body.data as ReportVersionDetail;
  };
  const submit = async (id: string, v = 1) => post<ReportVersionDetail>(w.c.lead, `/reports/${id}/versions/${v}/submit`, { contentHash: (await version(id, v)).contentHash });
  const decide = async (id: string, decision: string, v = 1, comment?: string) => {
    const d = await version(id, v);
    return post<ReportVersionDetail>(w.c.lead, `/reports/${id}/versions/${v}/review`, { decision, contentHash: d.contentHash, snapshotHash: d.snapshotHash, comment });
  };
  const jobOf = (id: string, v = 1) => t.prisma.aIJob.findFirstOrThrow({ where: { reportVersion: { reportId: id, version: v } }, orderBy: { createdAt: 'desc' } });
  const publishOutbox = async () => {
    const q = { main: recordingQueue(), report: recordingQueue() };
    const other = recordingQueue().queue;
    // 실제 Worker처럼 되풀이해 확인한다. DB 시계가 이 PC보다 조금 늦으면 방금 만든 이벤트는 다음 차례에 나간다
    for (let i = 0; i < 25; i += 1) {
      await publisherWith(t.prisma).publishBatch(q.main.queue, other, other, other, other, q.report.queue);
      if ((await t.prisma.outboxEvent.count({ where: { status: 'PENDING', attempts: 0 } })) === 0) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    return q;
  };
  const run = async (id: string, v = 1, p = processor) => {
    await publishOutbox();
    const j = await jobOf(id, v);
    return p.process({ aiJobId: j.id, organizationId: j.organizationId, requestId: null, schemaVersion: '1.0' }).catch((e: Error) => `error:${e.message}`);
  };
  /** 만들기 → 검토 요청 → 승인 → PDF */
  const ready = async (over: Partial<CreateReportRequest> = {}) => {
    const r = await create(over);
    await submit(r.id);
    await decide(r.id, 'APPROVE');
    const outcome = await run(r.id);
    if (outcome !== 'succeeded') throw new Error(`worker ${outcome} ${(await version(r.id)).errorCode}`);
    return r.id;
  };
  const download = (who: Client, path: string) => who.get(path, { binary: true });
  const close = async () => {
    await renderer.close();
    await t.app.close();
  };
  return { t, w, prisma: t.prisma, storage: t.storage, config, renderer, handler, processor, maintenance, post, request, create, version, submit, decide, jobOf, publishOutbox, run, ready, download, close, db };
}
export type ReportWorld = Awaited<ReturnType<typeof reportWorld>>;
