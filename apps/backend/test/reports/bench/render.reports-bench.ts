import { type ChildProcess, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AppConfigService } from '../../../src/config/app-config.service.js';
import { MetricsService } from '../../../src/metrics/metrics.service.js';
import { finalObjectKey, StorageService } from '../../../src/storage/storage.service.js';
import { buildReportContent } from '../../../src/reports/report-content.js';
import { reportHtml } from '../../../src/reports/report-html.js';
import { printMeta } from '../../../src/reports/report-job.handler.js';
import { validatePdf } from '../../../src/reports/report-pdf.js';
import { ReportRenderer } from '../../../src/reports/report-renderer.service.js';
import { type FixtureOptions, snapshotFixture } from '../fixtures.js';
import { reportWorld } from '../helpers.js';

/**
 * STEP 19 PDF 성능 측정. 결과는 test-results/report-bench.json(측정한 값만).
 * 전체 경로 측정은 실제 Redis·저장소·별도 Worker 프로세스를 쓴다: REDIS_URL, OBJECT_STORAGE_* 필요. 없으면 그 항목은 남기지 않는다.
 */
/** 테스트 앱 설정이 REDIS_URL을 바꾸므로 먼저 적어 둔다 */
const REDIS_URL = process.env.REDIS_URL;
const N = Number(process.env.REPORT_BENCH_N ?? 10);
const out: Record<string, unknown> = { at: new Date().toISOString(), samplesPerCase: N, platform: process.platform };
const q = (v: number[], p: number) => { const s = v.toSorted((a, b) => a - b); return Math.round(s[Math.max(0, Math.min(s.length - 1, Math.ceil(p * s.length) - 1))]! * 10) / 10; };
const stat = (v: number[]) => ({ n: v.length, p50: q(v, 0.5), p95: q(v, 0.95), min: q(v, 0), max: q(v, 1) });
const time = async <T>(f: () => Promise<T>): Promise<[number, T]> => { const t = performance.now(); const r = await f(); return [performance.now() - t, r]; };
const cfg = { reportBrowser: process.env.REPORT_BROWSER || (process.platform === 'win32' ? 'msedge' : 'chrome'), reportRenderTimeoutMs: 120_000 } as AppConfigService;
const doc = async (r: ReportRenderer, o: FixtureOptions) => {
  const s = snapshotFixture(o);
  const content = buildReportContent(s, '의견');
  const meta = printMeta(s, { reviewerName: '가상 치료사', approvedAt: '2027-01-01T03:00:00.000Z' });
  return { html: reportHtml(content, meta, await r.fonts()), check: (pdf: Buffer) => validatePdf(pdf, { content, reportNumber: s.reportNumber, version: 1, period: meta.period, maxPages: 500, maxBytes: 1e8 }) };
};
const save = () => {
  const dir = path.resolve(import.meta.dirname, '../../../test-results');
  mkdirSync(dir, { recursive: true });
  // 나눠서 재도 앞에서 잰 항목은 남긴다
  const file = path.join(dir, 'report-bench.json');
  const before = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as object) : {};
  writeFileSync(file, JSON.stringify({ ...before, ...out }, null, 2));
};
afterAll(save);

/** Windows에서 이 측정이 연 브라우저 프로세스들의 메모리 합(1초마다) */
function watchBrowser(): { stop: () => { peakMb: number; samples: number } | null } {
  if (process.platform !== 'win32') return { stop: () => null };
  let peak = 0;
  let samples = 0;
  const ps = spawn('powershell', ['-NoProfile', '-Command', "while($true){ $s=(Get-CimInstance Win32_Process -Filter \"name='msedge.exe'\" | Where-Object { $_.CommandLine -match 'playwright_chromiumdev_profile' } | Measure-Object WorkingSetSize -Sum).Sum; Write-Output ([string]$s); Start-Sleep -Milliseconds 300 }"]);
  ps.stdout.on('data', (b: Buffer) => { for (const l of b.toString().split(/\s+/)) if (Number(l) > 0) { samples++; peak = Math.max(peak, Number(l)); } });
  return { stop: () => { ps.kill(); return { peakMb: Math.round(peak / 1048576), samples }; } };
}

it('문서 크기별 렌더링·확인', async () => {
  const r = new ReportRenderer(cfg);
  const rows: object[] = [];
  await r.render((await doc(r, {})).html); // 첫 실행 준비는 따로 잰다
  for (const [name, o] of [['짧은 문서(측정 3회)', {}], ['보통(측정 30회·5항목)', { points: 30, metrics: 5 }], ['긴 문서(측정 200회·5항목)', { points: 200, metrics: 5 }], ['긴 치료 일지 30건', { notes: 30 }]] as [string, FixtureOptions][]) {
    const d = await doc(r, o);
    const render: number[] = [];
    const check: number[] = [];
    let pages = 0;
    let bytes = 0;
    for (let i = 0; i < N; i++) {
      const [a, { pdf }] = await time(() => r.render(d.html));
      const [b, c] = await time(() => d.check(pdf));
      expect(c.errors).toEqual([]);
      render.push(a); check.push(b); pages = c.pageCount; bytes = pdf.byteLength;
    }
    rows.push({ name, pages, bytes, renderMs: stat(render), validateMs: stat(check) });
  }
  out.byDocument = rows;
  await r.close();
});

it('브라우저를 매번 새로 열기와 다시 쓰기', async () => {
  const keep = new ReportRenderer(cfg);
  const d = await doc(keep, {});
  const fresh: number[] = [];
  const reuse: number[] = [];
  await keep.render(d.html);
  for (let i = 0; i < N; i++) {
    const once = new ReportRenderer(cfg);
    fresh.push((await time(async () => { await once.render(d.html); await once.close(); }))[0]);
    reuse.push((await time(() => keep.render(d.html)))[0]);
  }
  out.browser = { freshMs: stat(fresh), reuseMs: stat(reuse) };
  await keep.close();
});

it('동시 실행 1개와 2개', async () => {
  const rows: object[] = [];
  for (const c of [1, 2, 1, 2]) {
    const r = new ReportRenderer(cfg);
    const d = await doc(r, { points: 30, metrics: 5 });
    await r.render(d.html);
    const w = watchBrowser();
    await new Promise((done) => setTimeout(done, 2000));
    const each: number[] = [];
    const queue = Array.from({ length: 24 }, (_, i) => i);
    const cpu = process.cpuUsage();
    const [ms] = await time(() => Promise.all(Array.from({ length: c }, async () => { while (queue.pop() !== undefined) { const [t, { pdf }] = await time(() => r.render(d.html)); await d.check(pdf); each.push(t); } })));
    const used = process.cpuUsage(cpu);
    rows.push({ concurrency: c, documents: 24, totalMs: Math.round(ms), perMinute: Math.round((24 / ms) * 60_000), renderMs: stat(each), nodeRssMb: Math.round(process.memoryUsage().rss / 1048576), nodeCpuMs: Math.round((used.user + used.system) / 1000), browser: w.stop() });
    await r.close();
  }
  out.concurrency = rows;
});

it('스냅샷·전체 경로(실제 Redis·저장소·Worker 프로세스)', async () => {
  const x = await reportWorld();
  let worker: ChildProcess | undefined;
  try {
    const p = x.w.records.p1;
    await p.standard();
    const create: number[] = [];
    for (let i = 0; i < N; i++) create.push((await time(() => x.create()))[0]);
    out.createMs = stat(create);
    if (!process.env.OBJECT_STORAGE_ENDPOINT || !REDIS_URL) return;
    const storage = new StorageService(x.config, new MetricsService());
    const upload: number[] = [];
    for (let i = 0; i < N; i++) {
      const key = finalObjectKey(x.w.a.id, randomUUID());
      upload.push((await time(() => storage.putObject(key, Buffer.alloc(220_000, i), 'application/pdf')))[0]);
      await storage.delete(key);
    }
    out.upload220KbMs = stat(upload);
    worker = spawn(process.execPath, ['dist/worker.main.js'], { cwd: path.resolve(import.meta.dirname, '../../..'), env: { ...process.env, REDIS_URL, OUTBOX_POLL_INTERVAL_MS: '1000', REPORT_MAX_CONCURRENCY: '1' }, stdio: 'ignore' });
    const approve = async () => { const r = await x.create(); await x.submit(r.id); await x.decide(r.id, 'APPROVE'); return r.id; };
    const wait = async (ids: string[]) => {
      for (const until = Date.now() + 60_000; ; ) {
        if (Date.now() > until) throw new Error('worker timeout');
        const rows = await x.prisma.reportVersion.findMany({ where: { reportId: { in: ids } }, select: { status: true } });
        if (rows.every((r) => r.status === 'READY')) return;
        if (rows.some((r) => r.status === 'FAILED')) throw new Error('failed');
        await new Promise((done) => setTimeout(done, 100));
      }
    };
    await wait([await approve()]);
    const ids: string[] = [];
    for (let i = 0; i < N; i++) { const id = await approve(); await wait([id]); ids.push(id); }
    const burst = await Promise.all(Array.from({ length: N }, approve));
    await wait(burst);
    const of = async (list: string[]) => {
      const jobs = await x.prisma.aIJob.findMany({ where: { reportVersion: { reportId: { in: list } } }, include: { reportVersion: { include: { artifact: true } } } });
      const d = (a: Date, b: Date) => b.getTime() - a.getTime();
      return { waitMs: stat(jobs.map((j) => d(j.createdAt, j.startedAt!))), workMs: stat(jobs.map((j) => d(j.startedAt!, j.finishedAt!))), totalMs: stat(jobs.map((j) => d(j.createdAt, j.finishedAt!))), renderMs: stat(jobs.map((j) => j.reportVersion!.artifact!.renderMs)), uploadMs: stat(jobs.map((j) => j.reportVersion!.artifact!.uploadMs)), pages: jobs[0]!.reportVersion!.artifact!.pageCount, bytes: jobs[0]!.reportVersion!.artifact!.sizeBytes };
    };
    out.endToEnd = { outboxPollMs: 1000, oneByOne: await of(ids), burst: { requests: N, ...(await of(burst)) } };
  } finally {
    worker?.kill();
    save();
    await x.close();
  }
});
