import { createHash } from 'node:crypto';
import { type MeasurementAnalytics, type MyReport, REPORT_KINDS, type ReportDetail, type ReportElement } from '@remove/shared-types';
import { expectedTexts, readPdf, squash } from '../../src/reports/report-pdf.js';
import { daysAgo, get, reanalyse, reportWorld, type ReportWorld } from './helpers.js';

let x: ReportWorld;
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
beforeAll(async () => {
  x = await reportWorld();
  await x.w.records.p1.standard();
});
afterAll(() => x.close());

describe('초안 → 검토 → 실제 PDF → 공개', () => {
  let id: string;
  it('초안은 확정 기록의 스냅샷이고, 같은 요청을 다시 보내도 하나만 만든다', async () => {
    const body = x.request({ comment: '  다음 방문 때 다시 촬영합니다.  ' });
    const [a, b] = await Promise.all([x.w.c.lead.post('/reports', body), x.w.c.lead.post('/reports', body)]);
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(b.body.data.id).toBe(a.body.data.id);
    id = a.body.data.id;
    const d = a.body.data as ReportDetail;
    expect(d.reportNumber).toMatch(/^RM-\d{4}-[0-9A-HJKMNP-TV-Z]{8}$/);
    expect(d.latest).toMatchObject({ version: 1, status: 'DRAFT', artifact: null });
    expect(d.publication).toBe('NOT_PUBLISHED');
    const v = await x.version(id);
    expect(v.comment).toBe('다음 방문 때 다시 촬영합니다.');
    expect(v.containsSyntheticRecords).toBe(true);
    expect(v.changedReferences).toEqual([]);
    expect(v.content.sections.map((s) => s.type)).toEqual(['OVERVIEW', 'POSTURE', 'MOTION', 'GAIT', 'EXERCISE', 'CONSULTATION', 'DATA_QUALITY', 'THERAPIST_COMMENT', 'LIMITATIONS', 'EVIDENCE_REFERENCES']);
    expect(await x.prisma.aIJob.count({ where: { jobType: 'REPORT_GENERATION' } })).toBe(0);
  });
  it('문서 값은 통계 화면(API) 값과 같다', async () => {
    const v = await x.version(id);
    let compared = 0;
    for (const [type, tab] of [['POSTURE', 'posture'], ['MOTION', 'motion'], ['GAIT', 'gait']] as const) {
      const api = await get<MeasurementAnalytics>(x.w.c.lead, `/patients/${x.w.m.p1.patientId}/analytics/${tab}?period=LAST_30_DAYS`);
      const charts = v.content.sections.find((s) => s.type === type)!.elements.filter((e): e is Extract<ReportElement, { type: 'LINE_CHART' }> => e.type === 'LINE_CHART');
      for (const c of charts) {
        const s = api.series.find((q) => q.metricId === c.metricId && q.group.label === c.subtitle)!;
        expect(c.points.map((p) => p.value)).toEqual(s.points.map((p) => p.value));
        compared += c.points.length;
      }
    }
    expect(compared).toBeGreaterThan(6);
  });
  it('의견은 초안에서만 고치고, 오래된 화면에서는 저장되지 않는다', async () => {
    const v = await x.version(id);
    const r = await x.w.c.lead.patch(`/reports/${id}/versions/1`, { comment: '수정한 의견', contentHash: v.contentHash });
    expect(r.status).toBe(200);
    expect(r.body.data.contentHash).not.toBe(v.contentHash);
    expect(r.body.data.snapshotHash).toBe(v.snapshotHash);
    expect((await x.w.c.lead.patch(`/reports/${id}/versions/1`, { comment: '늦은 저장', contentHash: v.contentHash })).body.error.code).toBe('REPORT_REVIEW_CONFLICT');
  });
  it('수정 요청은 사유가 있어야 하고 초안으로 돌아간다', async () => {
    await x.submit(id);
    const v = await x.version(id);
    const body = { decision: 'REQUEST_CHANGES', contentHash: v.contentHash, snapshotHash: v.snapshotHash };
    expect((await x.w.c.lead.post(`/reports/${id}/versions/1/review`, body)).status).toBe(400);
    expect((await x.w.c.lead.patch(`/reports/${id}/versions/1`, { comment: 'x', contentHash: v.contentHash })).body.error.code).toBe('REPORT_INVALID_STATE');
    expect((await x.decide(id, 'REQUEST_CHANGES', 1, '의견을 보완해 주세요')).status).toBe('DRAFT');
    await x.submit(id);
  });
  it('동시에 승인해도 PDF 작업은 하나다', async () => {
    const v = await x.version(id);
    const body = { decision: 'APPROVE', contentHash: v.contentHash, snapshotHash: v.snapshotHash };
    expect((await x.w.c.lead.post(`/reports/${id}/versions/1/review`, { ...body, contentHash: '0'.repeat(64) })).body.error.code).toBe('REPORT_REVIEW_CONFLICT');
    const rs = await Promise.all([1, 2, 3].map(() => x.w.c.lead.post(`/reports/${id}/versions/1/review`, body)));
    expect(rs.map((r) => r.status).toSorted((a, b) => a - b)).toEqual([200, 409, 409]);
    expect((await x.version(id)).status).toBe('QUEUED');
    expect(await x.prisma.aIJob.count({ where: { reportVersion: { reportId: id } } })).toBe(1);
    expect((await x.w.c.lead.get(`/reports/${id}/versions/1/download`)).body.error.code).toBe('REPORT_NOT_READY');
    expect((await x.w.c.lead.post(`/reports/${id}/publish`, { version: 1 })).body.error.code).toBe('REPORT_NOT_READY');
    const q = await x.publishOutbox();
    expect([q.main.added.length, q.report.added.length]).toEqual([0, 1]);
  });
  it('Worker가 만든 PDF에 승인한 내용이 모두 있고, 받은 파일이 기록한 해시와 같다', async () => {
    expect(await x.run(id)).toBe('succeeded');
    expect(await x.run(id)).toBe('skipped_terminal');
    const v = await x.version(id);
    expect(v.status).toBe('READY');
    const r = await x.download(x.w.c.lead, `/reports/${id}/versions/1/download`);
    expect(r.status).toBe(200);
    const pdf = r.body as Buffer;
    expect(r.headers).toMatchObject({ 'content-type': 'application/pdf', 'content-length': String(pdf.byteLength), 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' });
    expect(r.headers['content-disposition']).toBe(`attachment; filename="remove-report-${v.reportNumber}-v1.pdf"`);
    expect(sha(pdf)).toBe(v.artifact!.sha256);
    const { pages } = await readPdf(pdf);
    expect(pages).toHaveLength(v.artifact!.pageCount);
    const text = squash(pages.join(''));
    for (const s of expectedTexts(v.content).flatMap((q) => q.split('\n'))) expect(text).toContain(squash(s).slice(0, 24));
    expect(text).toContain('가상기록');
    expect(text).not.toContain('검토전초안');
    expect(text).not.toContain(x.w.m.p1.patientId!);
    expect(text).not.toContain(x.w.m.p1.email);
    const [file] = await x.prisma.mediaAsset.findMany({ where: { purpose: 'REPORT' } });
    expect(file).toMatchObject({ status: 'READY', stagingKey: null, mimeType: 'application/pdf' });
    expect(file!.storageKey).not.toContain(v.reportNumber);
    expect(await x.prisma.auditLog.count({ where: { resourceId: id, action: 'REPORT_DOWNLOADED' } })).toBe(1);
  });
  it('자동으로 공개되지 않는다. 공개한 버전만 환자가 받고, 거두면 바로 막힌다', async () => {
    const mine = () => get<MyReport[]>(x.w.c.p1, '/patients/me/reports');
    const path = `/patients/me/reports/${id}/download`;
    expect(await mine()).toEqual([]);
    expect((await x.w.c.p1.get(path)).status).toBe(404);
    expect((await x.post<ReportDetail>(x.w.c.lead, `/reports/${id}/publish`, { version: 1 })).publishedVersion).toBe(1);
    expect((await mine()).map((r) => r.id)).toEqual([id]);
    expect((await mine())[0]).not.toHaveProperty('patient');
    expect(sha((await x.download(x.w.c.p1, path)).body as Buffer)).toBe((await x.version(id)).artifact!.sha256);
    const d = await x.post<ReportDetail>(x.w.c.lead, `/reports/${id}/unpublish`);
    expect(d.publication).toBe('REVOKED');
    expect(d.publications.map((p) => p.status)).toEqual(['REVOKED', 'PUBLISHED']);
    expect(await mine()).toEqual([]);
    expect((await x.w.c.p1.get(path)).status).toBe(404);
  });
  it('새 버전은 지금 기록으로 만들고 앞 버전의 내용·파일은 그대로다', async () => {
    const before = await x.version(id);
    await x.w.records.p1.posture(daysAgo(1), { SHOULDER_TILT_DEG: 1.7 });
    const d = await x.post<ReportDetail>(x.w.c.lead, `/reports/${id}/versions`, {}, 201);
    expect(d.versions.map((v) => [v.version, v.status])).toEqual([[2, 'DRAFT'], [1, 'READY']]);
    expect((await x.w.c.lead.post(`/reports/${id}/versions`)).body.error.code).toBe('REPORT_INVALID_STATE');
    const v2 = await x.version(id, 2);
    expect(v2.snapshotHash).not.toBe(before.snapshotHash);
    expect(v2.comment).toBe('수정한 의견');
    expect(JSON.stringify(v2.content)).toContain('1.7');
    const after = await x.version(id, 1);
    expect([after.contentHash, after.snapshotHash, after.artifact]).toEqual([before.contentHash, before.snapshotHash, before.artifact]);
    expect((await x.submit(id, 2)).status).toBe('WAITING_FOR_REVIEW');
    expect((await x.decide(id, 'REJECT', 2, '필요하지 않음')).status).toBe('REVOKED');
  });
});

describe('종류와 자료', () => {
  it.each(REPORT_KINDS)('%s를 실제 PDF로 만든다', async (kind) => {
    const id = await x.ready({ kind });
    const v = await x.version(id);
    expect(v.artifact!.pageCount).toBeGreaterThan(0);
    const charts = v.content.sections.flatMap((s) => s.elements).filter((e) => e.type === 'LINE_CHART').length;
    if (kind === 'CONSULTATION_BRIEF' || kind === 'PERIODIC_SUMMARY') expect(charts).toBe(0);
    if (kind === 'POSTURE_REPORT') expect(charts).toBeGreaterThan(0);
  });
  it('승인된 치료 일지를 그대로 옮기고, 비어 있는 항목은 기록 없음으로 둔다', async () => {
    const r = await x.create({ kind: 'CONSULTATION_REPORT' });
    const els = (await x.version(r.id)).content.sections.find((s) => s.type === 'CONSULTATION')!.elements;
    const text = els.map((e) => ('text' in e ? e.text : '')).join('|');
    expect(text).toContain('팔을 들 때 어깨가 뻐근하다고 말함.');
    expect(text).toContain('팔을 들기가 편해졌다고 말함.\n운동을 하루 한 번 했다고 말함.');
    expect(els.filter((e) => e.type === 'PARAGRAPH' && e.label?.startsWith('A ') && e.text === '기록 없음')).toHaveLength(2);
  });
  it('기간에 확정 기록이 없으면 빈 문서를 만들지 않는다', async () => {
    const r = await x.w.c.lead.post('/reports', x.request({ kind: 'GAIT_REPORT', period: 'LAST_7_DAYS', patientId: x.w.m.p1.patientId! }));
    expect([200, 201]).toContain(r.status);
    const e = await x.w.c.other.post('/reports', x.request({ kind: 'GAIT_REPORT', patientId: x.w.m.p2.patientId! }));
    expect([e.status, e.body.error.code]).toEqual([422, 'REPORT_NO_DATA']);
    expect(await x.prisma.report.count({ where: { patientId: x.w.m.p2.patientId! } })).toBe(0);
  });
  it('검토 전 재분석이 끝나 근거가 바뀌면 승인할 수 없고, 다시 확정된 값만 새 버전에 들어간다', async () => {
    const p = await x.w.records.p1.posture(daysAgo(2), { SHOULDER_TILT_DEG: 4.1 });
    const r = await x.create({ kind: 'POSTURE_REPORT' });
    await x.submit(r.id);
    const again = await reanalyse(x.prisma, p.id, () => undefined);
    expect((await x.version(r.id)).changedReferences).toEqual([]);
    await x.prisma.analysisResultReview.create({ data: { organizationId: x.w.a.id, analysisResultId: again.id, reviewerMembershipId: x.w.m.lead.membershipId, decision: 'REVIEWED' } });
    const v = await x.version(r.id);
    expect(v.changedReferences).toHaveLength(1);
    const res = await x.w.c.lead.post(`/reports/${r.id}/versions/1/review`, { decision: 'APPROVE', contentHash: v.contentHash, snapshotHash: v.snapshotHash });
    expect([res.status, res.body.error.code]).toEqual([409, 'REPORT_SOURCE_CHANGED']);
    expect((await x.version(r.id)).status).toBe('WAITING_FOR_REVIEW');
    await x.decide(r.id, 'REJECT', 1, '근거가 바뀜');
    await x.post(x.w.c.lead, `/reports/${r.id}/versions`, {}, 201);
    expect((await x.version(r.id, 2)).changedReferences).toEqual([]);
  });
});
