import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { layoutLineChart, niceTicks, refText, type ReportSnapshot } from '@remove/shared-types';
import { buildReportContent, hashOf, plain, verifyReport } from './report-content.js';
import { esc, reportHtml, type ReportPrintMeta } from './report-html.js';
import { validatePdf } from './report-pdf.js';
import { REPORT_FONT_VERSION } from './report-renderer.service.js';
import { REPORT_ERROR_MESSAGES, reportErrorMessage } from './reports.constants.js';
import { snapshotFixture } from '../../test/reports/fixtures.js';

const meta: ReportPrintMeta = { reportNumber: 'RM-2027-ABCDEFGH', version: 1, kindLabel: '종합 리포트', organizationName: '기관', patientCode: 'P-1', patientName: '환자', period: '2026.12.01 ~ 2026.12.30', createdAt: '2027.01.01', authorName: '치료사', approval: null, containsSyntheticRecords: false };
const make = (s: ReportSnapshot, comment: string | null = null) => {
  const content = buildReportContent(s, comment);
  return { snapshot: s, snapshotHash: hashOf(s), content, contentHash: hashOf(content), comment };
};

describe('문서 내용', () => {
  it('같은 스냅샷이면 언제나 같은 내용이고, 항목 순서가 달라도 해시가 같다', () => {
    const s = snapshotFixture();
    expect(hashOf(buildReportContent(s, null))).toBe(hashOf(buildReportContent(structuredClone(s), null)));
    expect(hashOf({ a: 1, b: [1, 2] })).toBe(hashOf({ b: [1, 2], a: 1 }));
    expect(verifyReport(make(s))).toEqual([]);
  });
  it('숫자·의견·스냅샷 중 하나라도 바뀌면 확인에서 걸린다', () => {
    const v = make(snapshotFixture());
    const t = structuredClone(v.content);
    t.title = 'x';
    expect(verifyReport({ ...v, content: t })).toContain('CONTENT_HASH');
    expect(verifyReport({ ...v, content: t, contentHash: hashOf(t) })).toEqual(['CONTENT_NOT_FROM_SNAPSHOT']);
    expect(verifyReport({ ...v, comment: '몰래 넣은 의견' })).toEqual(['CONTENT_NOT_FROM_SNAPSHOT']);
    expect(verifyReport({ ...v, snapshotHash: '0' })).toContain('SNAPSHOT_HASH');
  });
  it('빠진 값은 0이 아니라 측정값 없음이고, 바뀐 정도를 좋고 나쁨으로 말하지 않는다', () => {
    const text = JSON.stringify(buildReportContent(snapshotFixture({ missing: true }), null));
    expect(text).toContain('측정값 없음');
    expect(text).not.toMatch(/개선|악화|호전|회복률|정상 범위|위험/);
  });
  it('승인된 Copilot 정리가 없으면 없다고만 적는다', () => {
    const c = buildReportContent({ ...snapshotFixture(), aiOverviewRequested: true }, null);
    expect(c.sections.find((s) => s.type === 'AI_OVERVIEW')!.elements).toEqual([{ type: 'NOTE', text: '이 기간에 승인된 Copilot 정리가 없어 넣지 않았습니다.' }]);
  });
  it('제어 문자와 방향 바꿈 문자를 지우고 줄바꿈은 남긴다', () => {
    expect(plain(' a\u202Eb\u0000c\r\nd\u200B ')).toBe('abc\nd');
  });
});

describe('인쇄용 HTML', () => {
  it('모든 글이 글자로만 들어간다', () => {
    const evil = `<script>alert(1)</script>"><img src=x onerror=1>`;
    const s = snapshotFixture({ note: evil });
    s.patient.name = evil;
    const html = reportHtml(buildReportContent(s, evil), { ...meta, patientName: evil, organizationName: `";}</style>${evil}` }, { regular: '', bold: '' });
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<img');
    expect(html.match(/<\/style>/g)).toHaveLength(1);
    expect(html).toContain(esc(evil));
  });
  it('외부 주소를 불러오지 않고, 승인 전이면 초안이라고 적는다', () => {
    const html = reportHtml(buildReportContent(snapshotFixture(), null), meta, { regular: 'AA', bold: 'BB' });
    expect(html.replaceAll('http://www.w3.org/2000/svg', '')).not.toMatch(/https?:|file:|@import/);
    expect(html).toContain("default-src 'none'");
    expect(html).toContain('검토 전 초안');
    expect(reportHtml(buildReportContent(snapshotFixture(), null), { ...meta, approval: { reviewerName: '치료사', approvedAt: '2027.01.01' } }, { regular: '', bold: '' })).not.toContain('검토 전 초안');
  });
  it('숫자가 글자로 읽히지 않게 되는 글꼴 기능을 쓰지 않는다', () => {
    expect(reportHtml(buildReportContent(snapshotFixture(), null), meta, { regular: '', bold: '' })).not.toContain('tabular-nums');
  });
  it('글꼴 버전 표기가 실제 패키지와 같고 라이선스 파일이 있다', () => {
    const require = createRequire(import.meta.url);
    const p = require.resolve('pretendard/package.json');
    expect(`Pretendard ${(JSON.parse(readFileSync(p, 'utf8')) as { version: string }).version}`).toBe(REPORT_FONT_VERSION);
    expect(readFileSync(p.replace('package.json', 'dist/LICENSE.txt'), 'utf8')).toContain('SIL OPEN FONT LICENSE');
  });
});

describe('그래프', () => {
  const at = (i: number) => ({ at: `2026-12-0${i}T00:00:00Z`, day: `2026-12-0${i}`, limited: false });
  it('눈금은 표시 자릿수보다 잘게 나누지 않고 −0을 적지 않는다', () => {
    const c = layoutLineChart([{ ...at(1), value: -0.0003 }, { ...at(2), value: -0.0003 }], (v) => v.toFixed(3), 3);
    const ticks = c.primitives.filter((p) => p.t === 'text' && p.role === 'tick' && p.anchor === 'end' && p.x < 40).map((p) => (p.t === 'text' ? p.text : ''));
    expect(new Set(ticks).size).toBe(ticks.length);
    expect(ticks).not.toContain('-0.000');
    expect(niceTicks(0, 10)).toEqual([0, 2.5, 5, 7.5, 10]);
  });
  it('값이 없는 곳에서 선을 끊는다', () => {
    const c = layoutLineChart([{ ...at(1), value: 1 }, { ...at(2), value: 2 }, { ...at(3), value: null }, { ...at(4), value: 3 }], String);
    const d = c.primitives.find((p) => p.t === 'path')!;
    expect(d.t === 'path' && d.d.match(/M/g)).toHaveLength(2);
    expect(c.primitives.filter((p) => p.t === 'circle')).toHaveLength(3);
    expect(layoutLineChart([{ ...at(1), value: null }], String).primitives).toEqual([]);
  });
  it('출처 번호를 묶어 적는다', () => {
    expect(refText([3, 1, 2, 5, 7, 8])).toBe('1–3, 5, 7, 8');
  });
});

describe('PDF 확인과 오류 문구', () => {
  it('PDF가 아니거나 깨진 파일을 걸러 낸다', async () => {
    const x = { content: buildReportContent(snapshotFixture(), null), reportNumber: meta.reportNumber, version: 1, period: meta.period, maxPages: 10, maxBytes: 1e6 };
    expect((await validatePdf(Buffer.from('<html>'), x)).errors).toEqual(['PDF_SIGNATURE']);
    expect((await validatePdf(Buffer.from('%PDF-1.7\nbroken\n%%EOF'), x)).errors).toEqual(['PDF_PARSE']);
  });
  it('모르는 코드도 내부 정보 없이 안내한다', () => {
    expect(reportErrorMessage('SOMETHING /etc/passwd')).toBe('PDF를 만들지 못했습니다.');
    for (const m of Object.values(REPORT_ERROR_MESSAGES)) expect(m).toMatch(/니다\.$|세요\.$/);
  });
});
