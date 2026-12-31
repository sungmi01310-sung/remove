import { mkdirSync, writeFileSync } from 'node:fs';
import type { AppConfigService } from '../../src/config/app-config.service.js';
import { buildReportContent } from '../../src/reports/report-content.js';
import { reportHtml } from '../../src/reports/report-html.js';
import { printMeta } from '../../src/reports/report-job.handler.js';
import { validatePdf } from '../../src/reports/report-pdf.js';
import { ReportRenderer } from '../../src/reports/report-renderer.service.js';
import { type FixtureOptions, snapshotFixture } from './fixtures.js';
import { type PageImage, pdfImages } from './pdf-image.js';

/** 실제 브라우저로 만든 PDF를 그림으로 그려 여백 침범·빈 쪽·머리말 겹침을 확인한다. DB는 쓰지 않는다. */
const browser = process.env.REPORT_BROWSER || (process.platform === 'win32' ? 'msedge' : 'chrome');
const renderer = new ReportRenderer({ reportBrowser: browser, reportRenderTimeoutMs: 60_000 } as AppConfigService);
afterAll(() => renderer.close());
const long = '환자가 계단을 내려갈 때 오른쪽 무릎 앞쪽이 불편하다고 말함. 집에서는 하루 두 번 운동을 했다고 함. ';

const CASES: [string, FixtureOptions & { comment?: string; draft?: boolean }, pages: [number, number]][] = [
  ['측정 없음', { points: 0 }, [1, 2]],
  ['측정 한 번', { points: 1 }, [1, 3]],
  ['모든 값이 비어 있음', { missing: true, metrics: 5 }, [2, 3]],
  ['측정 200회', { points: 200, metrics: 5 }, [8, 20]],
  ['조건이 많은 긴 표', { points: 6, metrics: 5, groups: 8 }, [6, 25]],
  ['아주 긴 치료 일지', { note: long.repeat(120) }, [4, 12]],
  ['치료 일지 30건', { notes: 30 }, [3, 12]],
  ['띄어쓰기 없는 긴 글과 긴 이름', { note: 'https://example.test/'.padEnd(1500, 'a가나다'), name: '가나다라마바사'.repeat(12), comment: 'W'.repeat(1900) }, [2, 6]],
  ['HTML을 넣은 글', { note: '</p></section><h1 style="font-size:900px">x</h1><script>1</script>', comment: '<style>@page{margin:0}</style>' }, [2, 4]],
  ['Copilot 정리와 초안 표시', { copilot: [long.repeat(3), '자세 기록 3회를 확인함.'], draft: true, comment: '줄 1\n줄 2\n\n줄 4' }, [2, 5]],
];

/** 가로 여백(좌우 15mm)과 머리말 아래·꼬리말 위의 빈 띠에 찍힌 점 */
function outside(p: PageImage): number {
  const mm = p.width / 210;
  const [l, r] = [Math.floor(14 * mm), Math.ceil(196 * mm)];
  const bands = [[14.5, 18.5], [p.height / mm - 13.8, p.height / mm - 11.5]].map((b) => b.map((v) => Math.round(v * mm)));
  let bad = 0;
  for (let y = 0; y < p.height; y++)
    for (let x = 0; x < p.width; x++) {
      const i = (y * p.width + x) * 4;
      if (p.data[i]! + p.data[i + 1]! + p.data[i + 2]! > 720) continue;
      if (x < l || x > r || bands.some(([a, b]) => y >= a! && y <= b!)) bad++;
    }
  return bad;
}
const ink = (p: PageImage) => {
  let n = 0;
  for (let i = Math.round(p.height * 0.08) * p.width * 4; i < p.height * 0.92 * p.width * 4; i += 4) if (p.data[i]! < 200) n++;
  return n;
};

it.each(CASES)('%s', async (name, { comment, draft, ...o }, [min, max]) => {
  const s = snapshotFixture(o);
  const content = buildReportContent(s, comment ?? null);
  const meta = printMeta(s, draft ? null : { reviewerName: '가상 치료사', approvedAt: '2027-01-01T03:00:00.000Z' });
  const { pdf } = await renderer.render(reportHtml(content, meta, await renderer.fonts()));
  const check = await validatePdf(pdf, { content, reportNumber: s.reportNumber, version: 1, period: meta.period, maxPages: 80, maxBytes: 20_000_000 });
  const images = await pdfImages(pdf, 1.2);
  if (process.env.REPORT_LAYOUT_PNG_DIR) {
    mkdirSync(process.env.REPORT_LAYOUT_PNG_DIR, { recursive: true });
    images.slice(0, 6).forEach((p, i) => writeFileSync(`${process.env.REPORT_LAYOUT_PNG_DIR}/${name.replaceAll(' ', '_')}-${i + 1}.png`, p.png()));
  }
  expect(check).toMatchObject({ errors: [], missing: 0 });
  expect(check.pageCount).toBeGreaterThanOrEqual(min);
  expect(check.pageCount).toBeLessThanOrEqual(max);
  expect(images.map(outside)).toEqual(images.map(() => 0));
  expect(Math.min(...images.map(ink))).toBeGreaterThan(200);
});
