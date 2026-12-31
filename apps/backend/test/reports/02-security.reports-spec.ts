import { randomUUID } from 'node:crypto';
import type { AdminReportOperations, ReportDetail } from '@remove/shared-types';
import { readPdf, squash } from '../../src/reports/report-pdf.js';
import { Client, get, reportWorld, type ReportWorld } from './helpers.js';

let x: ReportWorld;
let id: string;
beforeAll(async () => {
  x = await reportWorld();
  for (const r of Object.values(x.w.records)) await r.standard();
  id = await x.ready();
});
afterAll(() => x.close());
const code = (r: { status: number; body: { error?: { code: string } } }) => [r.status, r.body.error?.code];

describe('역할·기관·담당 관계', () => {
  it('담당 치료사만 다룬다. 비담당·다른 기관은 없는 리포트, 환자·관리자는 역할로 막는다', async () => {
    const v = await x.version(id);
    const calls: [string, (c: Client) => PromiseLike<{ status: number }>][] = [
      ['get', (c) => c.get(`/reports/${id}`)],
      ['version', (c) => c.get(`/reports/${id}/versions/1`)],
      ['download', (c) => c.get(`/reports/${id}/versions/1/download`)],
      ['newVersion', (c) => c.post(`/reports/${id}/versions`)],
      ['submit', (c) => c.post(`/reports/${id}/versions/1/submit`, { contentHash: v.contentHash })],
      ['review', (c) => c.post(`/reports/${id}/versions/1/review`, { decision: 'APPROVE', contentHash: v.contentHash, snapshotHash: v.snapshotHash })],
      ['retry', (c) => c.post(`/reports/${id}/versions/1/retry`)],
      ['publish', (c) => c.post(`/reports/${id}/publish`, { version: 1 })],
      ['unpublish', (c) => c.post(`/reports/${id}/unpublish`)],
      ['delete', (c) => c.del(`/reports/${id}`)],
      ['create', (c) => c.post('/reports', x.request())],
    ];
    for (const [name, call] of calls)
      for (const [who, status] of [['other', 404], ['bLead', 404], ['p1', 403], ['admin', 403]] as const) expect([name, who, (await call(x.w.c[who])).status]).toEqual([name, who, status]);
    expect((await new Client(x.t.app).get(`/reports/${id}`)).status).toBe(401);
    expect((await get<ReportDetail>(x.w.c.lead, `/reports/${id}`)).publication).toBe('NOT_PUBLISHED');
    expect((await x.w.c.other.get('/reports')).body.data.total).toBe(0);
    expect((await x.w.c.lead.get('/reports')).body.data.total).toBe(1);
  });
  it('요청에 끼워 넣은 기관·상태·본문은 거부한다', async () => {
    for (const extra of [{ organizationId: x.w.b.id }, { status: 'READY' }, { content: {} }, { therapistId: x.w.m.other.therapistId }, { sections: ['COPILOT'] }, { sections: ['X; DROP'] }, { period: 'CUSTOM' }])
      expect([extra, (await x.w.c.lead.post('/reports', { ...x.request(), ...extra })).status]).toEqual([extra, 400]);
    expect((await x.w.c.lead.post('/reports', x.request({ kind: 'GAIT_REPORT', sections: ['POSTURE'] }))).status).toBe(400);
  });
  it('범용 파일 API로는 리포트 PDF를 받을 수 없다', async () => {
    const f = await x.prisma.mediaAsset.findFirstOrThrow({ where: { purpose: 'REPORT' } });
    for (const who of ['lead', 'p1', 'admin', 'other'] as const) for (const p of [`/files/${f.id}`, `/files/${f.id}/download`]) expect([who, p, (await x.w.c[who].get(p)).status]).not.toEqual([who, p, 200]);
  });
  it('관리자는 운영 수치만 본다. 환자·리포트를 알아볼 수 있는 값이 없다', async () => {
    const o = await get<AdminReportOperations>(x.w.c.admin, '/admin/reports/operations?period=ALL');
    expect(o.jobs.succeeded).toBe(1);
    expect(o.files.count).toBe(1);
    expect(o.render.p50Ms).toBeGreaterThan(0);
    const { reportNumber } = await x.version(id);
    for (const s of [id, reportNumber, x.w.m.p1.patientId!, x.w.m.lead.therapistId!, '뻐근', 'SHOULDER']) expect(JSON.stringify(o)).not.toContain(s);
    for (const who of ['lead', 'p1'] as const) expect((await x.w.c[who].get('/admin/reports/operations')).status).toBe(403);
  });
});

describe('동의와 근거', () => {
  it('동의를 철회하면 만들기·보기·받기가 모두 막히고 환자 목록에서도 빠진다', async () => {
    await x.post(x.w.c.lead, `/reports/${id}/publish`, { version: 1 });
    const path = `/patients/me/reports/${id}/download`;
    expect((await x.w.c.p1.get(path)).status).toBe(200);
    await x.w.revoke('p1', 'LANDMARK_DATA_STORAGE');
    expect(code(await x.w.c.p1.get(path))).toEqual([403, 'REPORT_SOURCE_WITHDRAWN']);
    expect((await x.w.c.p1.get('/patients/me/reports')).body.data).toEqual([]);
    expect(code(await x.w.c.lead.get(`/reports/${id}/versions/1`))).toEqual([403, 'REPORT_SOURCE_WITHDRAWN']);
    expect((await x.w.c.lead.get(`/reports/${id}/versions/1/download`)).status).toBe(403);
    expect((await x.w.c.lead.post('/reports', x.request())).status).toBe(403);
    expect((await get<ReportDetail>(x.w.c.lead, `/reports/${id}`)).id).toBe(id);
    await x.w.records.p1.consent('LANDMARK_DATA_STORAGE');
    expect((await x.w.c.p1.get(path)).status).toBe(200);
  });
  it('승인 뒤 동의를 철회하면 Worker가 PDF를 만들지 않는다', async () => {
    const r = await x.create({ kind: 'POSTURE_REPORT' });
    await x.submit(r.id);
    await x.decide(r.id, 'APPROVE');
    await x.w.revoke('p1', 'AI_PROCESSING');
    expect(await x.run(r.id)).toBe('error:CONSENT_REVOKED');
    await x.w.records.p1.consent('AI_PROCESSING');
    const v = await x.version(r.id);
    expect([v.status, v.artifact]).toEqual(['FAILED', null]);
    await x.post(x.w.c.lead, `/reports/${r.id}/versions/1/retry`);
    expect(await x.run(r.id)).toBe('succeeded');
  });
  it('근거가 검토에서 제외되면 이미 만든 PDF도 받을 수 없다', async () => {
    const own = await x.w.records.p2.posture(new Date(Date.now() - 86_400_000), { SHOULDER_TILT_DEG: 9.9 });
    const r = await x.post<ReportDetail>(x.w.c.other, '/reports', x.request({ patientId: x.w.m.p2.patientId!, kind: 'POSTURE_REPORT' }), 201);
    expect((await x.w.c.other.get(`/reports/${r.id}/versions/1`)).status).toBe(200);
    await x.prisma.analysisResultReview.create({ data: { organizationId: x.w.a.id, analysisResultId: own.id, reviewerMembershipId: x.w.m.other.membershipId, decision: 'REJECTED' } });
    expect(code(await x.w.c.other.get(`/reports/${r.id}/versions/1`))).toEqual([403, 'REPORT_SOURCE_WITHDRAWN']);
  });
  it('담당이 끝나면 바로 볼 수 없다', async () => {
    await x.w.f.assign(x.w.a.id, x.w.m.other.therapistId!, x.w.m.p1.patientId!);
    expect((await x.w.c.other.get(`/reports/${id}`)).status).toBe(200);
    await x.prisma.careAssignment.updateMany({ where: { therapistId: x.w.m.other.therapistId!, patientId: x.w.m.p1.patientId! }, data: { status: 'ENDED', endedAt: new Date() } });
    expect((await x.w.c.other.get(`/reports/${id}`)).status).toBe(404);
  });
});

describe('문서 안의 글은 글자일 뿐이다', () => {
  it('HTML·스크립트·외부 주소·CSS를 넣어도 실행하거나 불러오지 않고 그대로 찍는다', async () => {
    const evil = `<script>document.body.innerHTML='해킹됨'</script><img src="http://127.0.0.1:9/x.png" onerror=alert(1)><style>*{display:none}</style><iframe src="file:///C:/Windows/win.ini"></iframe>{{7*7}} </section>끝`;
    const rid = await x.ready({ kind: 'POSTURE_REPORT', comment: evil });
    const r = await x.download(x.w.c.lead, `/reports/${rid}/versions/1/download`);
    const text = squash((await readPdf(r.body as Buffer)).pages.join(''));
    for (const s of ['<script>document.body', '<imgsrc="http://127.0.0.1:9/x.png"', '<style>*{display:none}</style>', '<iframesrc="file:///C:/Windows/win.ini">', '{{7*7}}</section>끝', '어깨']) expect(text).toContain(squash(s));
  });
  it('렌더러는 외부 요청이 하나라도 있으면 문서를 만들지 않는다', async () => {
    await expect(x.renderer.render('<!doctype html><body><img src="http://127.0.0.1:14000/api/v1/health">x</body>')).rejects.toMatchObject({ code: 'REPORT_EXTERNAL_REQUEST_BLOCKED' });
  });
});

describe('DB가 직접 막는 것', () => {
  const sql = (s: string) => x.prisma.$executeRawUnsafe(s);
  it('승인 없는 승인 상태·완성본 수정·파일 없는 완료·이력 수정은 저장되지 않는다', async () => {
    const d = await x.create({ kind: 'GAIT_REPORT' });
    await x.submit(d.id);
    await expect(sql(`UPDATE report_versions SET status = 'APPROVED' WHERE report_id = '${d.id}'`)).rejects.toThrow('REMOVE_REPORT_NOT_REVIEWED');
    await expect(sql(`UPDATE report_versions SET status = 'READY' WHERE report_id = '${d.id}'`)).rejects.toThrow('REMOVE_REPORT_TRANSITION');
    await expect(sql(`UPDATE report_versions SET content = '{}' WHERE report_id = '${id}'`)).rejects.toThrow('REMOVE_REPORT_IMMUTABLE');
    await expect(sql(`UPDATE report_versions SET snapshot = '{}' WHERE report_id = '${id}'`)).rejects.toThrow('REMOVE_REPORT_IMMUTABLE');
    await expect(sql(`UPDATE reports SET published_version_id = (SELECT id FROM report_versions WHERE report_id = '${d.id}'), publication_status = 'PUBLISHED' WHERE id = '${d.id}'`)).rejects.toThrow('REMOVE_REPORT_NOT_READY');
    for (const s of [`UPDATE report_reviews SET comment = 'x'`, 'DELETE FROM report_reviews', 'DELETE FROM report_publication_history', `UPDATE report_artifacts SET sha256 = repeat('0', 64)`]) await expect(sql(s)).rejects.toThrow('REMOVE_REPORT_APPEND_ONLY');
    await expect(sql(`UPDATE reports SET patient_id = '${randomUUID()}' WHERE id = '${id}'`)).rejects.toThrow('REMOVE_REPORT_IMMUTABLE');
  });
});
