import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ReportKind } from '@remove/shared-types';
import { pdfImages } from './pdf-image.js';
import { daysAgo, reportWorld } from './helpers.js';

/** 실제 서비스(만들기 → 검토 → 승인 → Worker → 내려받기)로 공개용 샘플 PDF를 만든다. 모두 가상 기록이다. */
const OUT = path.resolve(import.meta.dirname, process.env.REPORT_SAMPLE_DIR ?? '../../../../docs/assets/step19/sample-reports');
const SAMPLES: [string, ReportKind][] = [['comprehensive', 'COMPREHENSIVE_REPORT'], ['posture', 'POSTURE_REPORT'], ['motion', 'MOTION_REPORT'], ['gait', 'GAIT_REPORT'], ['consultation', 'CONSULTATION_REPORT']];

it('샘플 PDF 5종', async () => {
  const x = await reportWorld();
  try {
    const { m, records, a } = x.w;
    await x.prisma.organization.update({ where: { id: a.id }, data: { name: '[DEMO] 리무브 재활센터' } });
    await x.prisma.patient.update({ where: { id: m.p1.patientId! }, data: { displayName: '가상 환자', patientCode: 'DEMO-001' } });
    await x.prisma.therapist.update({ where: { id: m.lead.therapistId! }, data: { displayName: '가상 치료사' } });
    const r = records.p1;
    await r.standard();
    for (const [d, v] of [[27, 5.9], [24, 5.6], [15, 4.4], [11, null], [7, 3.9]] as const) await r.posture(daysAgo(d), { SHOULDER_TILT_DEG: v });
    for (const [d, cadence] of [[25, 92], [13, 99], [9, 101]] as const) await r.gait(daysAgo(d), { cadence });
    for (const [d, repetitions, maximumAngle] of [[22, 6, 104], [16, 7, 109], [10, 9, 112]] as const) await r.motion(daysAgo(d), { repetitions, maximumAngle });
    await mkdir(OUT, { recursive: true });
    for (const [name, kind] of SAMPLES) {
      const id = await x.ready({ kind, comment: kind === 'CONSULTATION_REPORT' ? undefined : '다음 방문 때 같은 조건으로 다시 촬영해 비교합니다. (시연용 문장)' });
      const pdf = (await x.download(x.w.c.lead, `/reports/${id}/versions/1/download`)).body as Buffer;
      await writeFile(path.join(OUT, `remove-demo-${name}-report.pdf`), pdf);
      if (process.env.REPORT_SAMPLE_PNG_DIR) for (const [i, p] of (await pdfImages(pdf)).entries()) await writeFile(path.join(process.env.REPORT_SAMPLE_PNG_DIR, `${name}-${i + 1}.png`), p.png());
    }
  } finally {
    await x.close();
  }
});
