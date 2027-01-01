import { createInterface } from 'node:readline';
import type { AppConfigService } from '../../src/config/app-config.service.js';
import { buildReportContent } from '../../src/reports/report-content.js';
import { reportHtml } from '../../src/reports/report-html.js';
import { printMeta } from '../../src/reports/report-job.handler.js';
import { ReportRenderer } from '../../src/reports/report-renderer.service.js';
import { snapshotFixture } from '../reports/fixtures.js';

/** 동시 실행 측정용 PDF 작업자. 준비되면 READY를 쓰고, 표준입력으로 초를 받을 때마다 그동안 문서를 그려 걸린 시간을 JSON으로 쓴다. */
const cfg = { reportBrowser: process.env.REPORT_BROWSER || (process.platform === 'win32' ? 'msedge' : 'chrome'), reportRenderTimeoutMs: 120_000 } as AppConfigService;
const r = new ReportRenderer(cfg);
const s = snapshotFixture({ points: 30, metrics: 5 });
const html = reportHtml(buildReportContent(s, '의견'), printMeta(s, { reviewerName: '가상 치료사', approvedAt: '2027-01-01T03:00:00.000Z' }), await r.fonts());
await r.render(html);
console.log('READY');
for await (const line of createInterface({ input: process.stdin })) {
  const end = performance.now() + Number(line) * 1000;
  const ms: number[] = [];
  while (performance.now() < end) {
    const t = performance.now();
    await r.render(html);
    ms.push(Math.round((performance.now() - t) * 10) / 10);
  }
  console.log(JSON.stringify(ms));
}
await r.close();
process.exit(0);
