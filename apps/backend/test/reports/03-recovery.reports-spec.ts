import type { ReportDetail } from '@remove/shared-types';
import { ReportRenderer } from '../../src/reports/report-renderer.service.js';
import { get, reportWorld, type ReportWorld } from './helpers.js';

let x: ReportWorld;
beforeAll(async () => {
  x = await reportWorld();
  await x.w.records.p1.standard();
});
afterAll(() => x.close());
afterEach(() => vi.restoreAllMocks());

const approved = async () => {
  const r = await x.create({ kind: 'POSTURE_REPORT' });
  await x.submit(r.id);
  await x.decide(r.id, 'APPROVE');
  return r.id;
};
const files = (id: string) => x.prisma.mediaAsset.findMany({ where: { reportArtifact: { reportVersion: { reportId: id } } } });

describe('장애와 재시도', () => {
  it('저장소가 잠깐 멈추면 다시 시도해 한 번만 완성하고, 남은 파일은 지운다', async () => {
    const id = await approved();
    const put = vi.spyOn(x.storage, 'putObject').mockRejectedValueOnce(new Error('down'));
    expect(await x.run(id)).toBe('error:retryable:REPORT_STORAGE_UNAVAILABLE');
    expect((await x.version(id)).status).toBe('VALIDATING');
    expect(await x.run(id)).toBe('succeeded');
    expect(put).toHaveBeenCalledTimes(2);
    expect((await x.version(id)).status).toBe('READY');
    expect(await files(id)).toHaveLength(1);
    await x.maintenance.cleanupStorage();
    expect(await x.prisma.mediaAsset.count({ where: { purpose: 'REPORT', status: 'PENDING_UPLOAD' } })).toBe(0);
  });
  it('올린 뒤 확정 전에 Worker가 죽으면 임대가 끝난 뒤 이어서 만들고, 확정되지 않은 파일은 정리한다', async () => {
    const id = await approved();
    await x.publishOutbox();
    const j = await x.jobOf(id);
    // 확정 트랜잭션 직전까지만 실행한다
    const attempt = await x.prisma.$transaction(async (tx) => {
      const e = await tx.aIExecution.create({ data: { organizationId: j.organizationId, aiJobId: j.id, operation: j.jobType, attemptNumber: 1, status: 'RUNNING', startedAt: new Date() } });
      await tx.aIJob.update({ where: { id: j.id }, data: { status: 'RUNNING', attempts: 1, currentAttemptId: e.id, startedAt: new Date(), leaseExpiresAt: new Date(Date.now() - 600_000) } });
      return e.id;
    });
    const before = x.storage.objects.size;
    const lateSave = await x.handler.execute(await x.jobOf(id), attempt, { requestId: 'r', signal: new AbortController().signal });
    expect(x.storage.objects.size).toBe(before + 1);
    expect(await x.maintenance.recoverStaleJobs()).toMatchObject({ requeued: 1 });
    expect(await x.run(id)).toBe('succeeded');
    // 죽은 줄 알았던 이전 시도가 늦게 돌아와도 두 번째 파일이 되지 않는다
    expect(await x.prisma.$transaction((tx) => lateSave(tx))).toBe('REPORT_NOT_AVAILABLE');
    expect(await files(id)).toHaveLength(1);
    await x.maintenance.cleanupStorage();
    expect(x.storage.objects.size).toBe(before + 1);
  });
  it('시도를 다 쓰면 실패로 남고, 치료사가 다시 시도하면 같은 내용으로 만든다', async () => {
    const id = await approved();
    const { contentHash } = await x.version(id);
    await x.prisma.aIJob.updateMany({ where: { reportVersion: { reportId: id } }, data: { maxAttempts: 1 } });
    vi.spyOn(x.storage, 'putObject').mockRejectedValueOnce(new Error('down'));
    expect(await x.run(id)).toContain('error:');
    const v = await x.version(id);
    expect(v).toMatchObject({ status: 'FAILED', errorCode: 'REPORT_STORAGE_UNAVAILABLE', errorMessage: '파일 저장소를 사용할 수 없습니다.' });
    await x.post(x.w.c.lead, `/reports/${id}/versions/1/retry`);
    expect((await x.w.c.lead.post(`/reports/${id}/versions/1/retry`)).status).toBe(409);
    expect(await x.run(id)).toBe('succeeded');
    expect(await x.version(id)).toMatchObject({ status: 'READY', contentHash, errorCode: null });
  });
  it('브라우저를 열 수 없거나 시간이 넘으면 원인 코드로 실패한다', async () => {
    const id = await approved();
    const broken = new ReportRenderer(Object.create(x.config, { reportBrowser: { value: 'C:/no/such/browser.exe' } }));
    await expect(broken.render('<p>x</p>')).rejects.toMatchObject({ code: 'REPORT_RENDERER_UNAVAILABLE', retryable: true });
    const slow = new ReportRenderer(Object.create(x.config, { reportRenderTimeoutMs: { value: 1 } }));
    await expect(slow.render('<p>x</p>')).rejects.toMatchObject({ code: expect.stringMatching(/REPORT_RENDER_(TIMEOUT|FAILED)/) });
    await slow.close();
    const c = new AbortController();
    c.abort();
    await expect(x.renderer.render('<p>x</p>', c.signal)).rejects.toMatchObject({ reason: 'CANCELLED' });
    expect(await x.run(id)).toBe('succeeded');
  });
  it('쪽수 한도를 넘으면 PDF를 저장하지 않는다', async () => {
    const id = await approved();
    vi.spyOn(x.config, 'reportMaxPages', 'get').mockReturnValue(1);
    const before = x.storage.objects.size;
    expect(await x.run(id)).toBe('error:REPORT_TOO_LARGE');
    expect(x.storage.objects.size).toBe(before);
    expect((await x.version(id)).status).toBe('FAILED');
  });
  it('작업이 사라진 채 만드는 중으로 남은 버전을 실패로 돌린다', async () => {
    const id = await approved();
    await x.prisma.aIJob.updateMany({ where: { reportVersion: { reportId: id } }, data: { status: 'CANCELLED', cancelledAt: new Date(), finishedAt: new Date(Date.now() - 120_000) } });
    expect(await x.handler.reconcile()).toMatchObject({ interrupted: 1 });
    expect(await x.version(id)).toMatchObject({ status: 'FAILED', errorCode: 'REPORT_INTERRUPTED' });
  });
});

describe('무결성', () => {
  it('저장된 내용이 승인한 내용과 다르면 PDF를 만들지 않는다', async () => {
    const id = await approved();
    const h = x.handler as unknown as { prisma: typeof x.db };
    const real = h.prisma.reportVersion.findUniqueOrThrow.bind(h.prisma.reportVersion);
    vi.spyOn(h.prisma.reportVersion, 'findUniqueOrThrow').mockImplementation((async (a: never) => {
      const v = (await real(a)) as unknown as { content: { title: string } };
      return { ...v, content: { ...v.content, title: '바뀐 제목' } };
    }) as never);
    expect(await x.run(id)).toBe('error:REPORT_CONTENT_MISMATCH');
  });
  it('저장소의 파일이 바뀌거나 없어지면 보내지 않는다', async () => {
    const id = await x.ready({ kind: 'POSTURE_REPORT' });
    const [f] = await files(id);
    const pdf = x.storage.objects.get(f!.storageKey)!;
    const path = `/reports/${id}/versions/1/download`;
    const bad = Buffer.from(pdf);
    bad[100]! ^= 1;
    x.storage.objects.set(f!.storageKey, bad);
    expect((await x.w.c.lead.get(path)).body.error.code).toBe('REPORT_FILE_UNAVAILABLE');
    x.storage.objects.delete(f!.storageKey);
    expect((await x.w.c.lead.get(path)).status).toBe(503);
    x.storage.objects.set(f!.storageKey, pdf);
    expect((await x.w.c.lead.get(path)).status).toBe(200);
  });
});

describe('삭제', () => {
  it('공개를 거두고 본문·PDF를 지우고, 검토·공개 이력은 남긴다', async () => {
    const id = await x.ready({ kind: 'POSTURE_REPORT' });
    await x.post(x.w.c.lead, `/reports/${id}/publish`, { version: 1 });
    const [f] = await files(id);
    expect((await x.w.c.lead.del(`/reports/${id}`)).status).toBe(200);
    expect((await x.w.c.lead.del(`/reports/${id}`)).status).toBe(404);
    expect((await x.w.c.lead.get(`/reports/${id}`)).status).toBe(404);
    expect((await x.w.c.p1.get(`/patients/me/reports/${id}/download`)).status).toBe(404);
    await x.maintenance.cleanupStorage();
    await x.maintenance.maintainReports();
    expect(x.storage.objects.has(f!.storageKey)).toBe(false);
    const v = await x.prisma.reportVersion.findFirstOrThrow({ where: { reportId: id }, include: { reviews: true, evidence: true, artifact: true } });
    expect([v.status, v.snapshot, v.content, v.evidence.length, v.reviews.length]).toEqual(['DELETED', null, null, 0, 1]);
    expect(v.artifact!.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(await x.prisma.reportPublicationHistory.count({ where: { reportId: id } })).toBe(2);
  });
  it('만드는 중에 삭제하면 완성되지 않고 파일도 남지 않는다', async () => {
    const id = await approved();
    const real = x.renderer.render.bind(x.renderer);
    vi.spyOn(x.renderer, 'render').mockImplementationOnce(async (h, s) => {
      const out = await real(h, s);
      expect((await x.w.c.lead.del(`/reports/${id}`)).status).toBe(200);
      return out;
    });
    const before = x.storage.objects.size;
    expect(await x.run(id)).not.toBe('succeeded');
    await x.maintenance.cleanupStorage();
    await x.maintenance.maintainReports();
    expect(x.storage.objects.size).toBe(before);
    expect((await x.prisma.reportVersion.findFirstOrThrow({ where: { reportId: id } })).status).toBe('DELETED');
    const list = await get<{ items: ReportDetail[] }>(x.w.c.lead, '/reports?pageSize=50');
    expect(list.items.some((r) => r.id === id)).toBe(false);
  });
});
