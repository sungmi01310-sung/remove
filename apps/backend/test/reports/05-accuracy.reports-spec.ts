import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ReportKind } from '@remove/shared-types';
import { daysAgo, reportWorld, type ReportWorld } from './helpers.js';
import { pdfTables } from './pdf-table.js';

/**
 * PDF 내용 정확성. 정답은 이 파일이 넣은 입력값에서 여기서 직접 계산한다(제품의 집계·표시 함수를 쓰지 않는다).
 * 완성된 PDF를 내려받아 표를 칸 단위로 읽고 값·단위·날짜·건수·출처를 비교한다. 모두 가상 기록이다.
 */
const DAY = 86_400_000;
const WINDOWS = [0, 60, 120];
/** 검토하지 않았거나 제외한 측정에만 넣는 값. 문서에 나오면 안 된다 */
const EXCLUDED = 777;
const DEG = ['SHOULDER_TILT_DEG', 'HIP_LINE_TILT_DEG'] as const;
type Point = { at: Date; v: number | null };
type Check = 'numeric' | 'unit' | 'date' | 'count' | 'source';

let x: ReportWorld;
const score = Object.fromEntries((['numeric', 'unit', 'date', 'count', 'source'] as const).map((k) => [k, { matched: 0, total: 0 }])) as Record<Check, { matched: number; total: number }>;
const wrong: string[] = [];
let documents = 0;
let leaked = 0;

const check = (kind: Check, where: string, actual: unknown, expected: unknown) => {
  score[kind].total += 1;
  if (JSON.stringify(actual) === JSON.stringify(expected)) score[kind].matched += 1;
  else wrong.push(`${kind} ${where}: ${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`);
};
// 난수지만 실행할 때마다 같은 값
let seed = 20270101;
const random = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const between = (lo: number, hi: number, digits: number) => Number((lo + random() * (hi - lo)).toFixed(digits));

const kst = (d: Date) => new Date(d.getTime() + 9 * 3_600_000).toISOString().slice(0, 10);
const dotted = (d: Date) => kst(d).replaceAll('-', '.');
/** 이진 소수 계산에서 생기는 끝자리 오차를 없앤다(−15.950000000000001 → −15.95) */
const exact = (v: number) => Number(v.toFixed(6));
const grouped = (s: string) => s.replace(/\B(?=(\d{3})+(?!\d))/, ',');
const fixed = (v: number, digits: number) => {
  const [i, f] = Math.abs(v).toFixed(digits).split('.');
  const s = grouped(i!) + (f ? `.${f}` : '');
  return v < 0 && Number(s.replace(',', '')) !== 0 ? `-${s}` : s;
};
/** "4.8° (3.4 ~ 5.9)" → 숫자들과 단위 */
const split = (cell: string) => ({ numbers: cell.match(/[+-]?\d[\d,]*(?:\.\d+)?/g) ?? [], units: cell.replace(/[+-]?\d[\d,]*(?:\.\d+)?|[()~\s]/g, '') });

function checkRow(tables: string[][][], label: string, unit: string, digits: number, points: Point[], first: number, percent = false) {
  const row = tables.flat().find((r) => r[0] === label);
  if (!row) throw new Error(`표에 ${label} 행이 없습니다`);
  const [, , count, latest, spread, delta, refs] = row;
  const known = points.flatMap((p, i) => (p.v === null ? [] : [{ v: p.v, no: first + i }]));
  const sorted = known.map((k) => k.v).toSorted((a, b) => a - b);
  const mid = sorted.length / 2;
  const median = sorted.length % 2 ? sorted[Math.floor(mid)]! : exact((sorted[mid - 1]! + sorted[mid]!) / 2);
  const [prev, last] = [known.at(-2)!.v, known.at(-1)!.v];
  check('count', label, count, String(known.length));
  check('numeric', `${label} 최근`, split(latest!).numbers, [fixed(last, digits)]);
  check('unit', `${label} 최근`, split(latest!).units, unit);
  const numbers = split(spread!.replaceAll('−', '-')).numbers;
  // 횟수 지표는 중앙값 없이 범위만 적는다
  check('numeric', `${label} 중앙값·범위`, numbers, [...(unit === '회' ? [] : [fixed(median, digits)]), fixed(sorted[0]!, digits), fixed(sorted.at(-1)!, digits)]);
  check('unit', `${label} 중앙값·범위`, split(spread!).units, unit);
  const d = exact(last - prev);
  const sign = (v: number, k: number) => (Number(v.toFixed(k)) > 0 ? '+' : '') + fixed(v, k);
  check('numeric', `${label} 직전 차이`, split(delta!).numbers, [sign(d, digits), ...(percent ? [sign((d / prev) * 100, 1)] : [])]);
  check('unit', `${label} 직전 차이`, split(delta!).units, unit + (percent ? '%' : ''));
  // "1–3, 5" → 1,2,3,5
  const nos = refs!.split(',').flatMap((q) => {
    const [a, b = a] = q.trim().split('–').map(Number);
    return Array.from({ length: b! - a! + 1 }, (_, i) => a! + i);
  });
  check('source', label, nos, known.map((k) => k.no));
}

async function document(kind: ReportKind, base: number, dates: Date[], name: string, caption: string, extra: { pending: number; rejected: number }) {
  const id = await x.ready({ kind, period: 'CUSTOM', from: kst(daysAgo(base + 40)), to: kst(daysAgo(base + 1)) });
  const pdf = (await x.download(x.w.c.lead, `/reports/${id}/versions/1/download`)).body as Buffer;
  const tables = await pdfTables(pdf);
  documents += 1;
  const cells = tables.flat(2);
  leaked += cells.filter((c) => c.includes(String(EXCLUDED))).length;
  const captures = tables.filter((t) => t[0]?.[0] === '촬영일').flatMap((t) => t.slice(1));
  check('date', `${kind} 촬영일`, captures.map((r) => r[0]), dates.map(dotted));
  const sources = tables.filter((t) => t[0]?.[0] === '번호').flatMap((t) => t.slice(1));
  check('source', `${kind} 출처 번호`, sources.map((r) => r[0]), dates.map((_, i) => String(i + 1)));
  check('date', `${kind} 출처 날짜`, sources.map((r) => r[2]), dates.map(dotted));
  const quality = tables.find((t) => t[0]?.[0] === '구분')!.find((r) => r[0] === name)!;
  check('count', `${kind} 촬영 현황`, quality.slice(1, 5), [dates.length + extra.pending + extra.rejected, dates.length, extra.pending, extra.rejected].map(String));
  expect(caption && cells.length).toBeGreaterThan(0);
  return tables;
}

beforeAll(async () => {
  x = await reportWorld();
});
afterAll(async () => {
  await mkdir(path.resolve(import.meta.dirname, '../../test-results'), { recursive: true });
  await writeFile(path.resolve(import.meta.dirname, '../../test-results/report-accuracy.json'), `${JSON.stringify({ measuredAt: new Date().toISOString(), documents, score, excludedValuesFound: leaked, wrong }, null, 2)}\n`);
  await x.close();
});

describe('PDF 표와 입력값 대조', () => {
  it.each(WINDOWS)('자세·운동 동작·보행 (%i일 전 구간)', async (base) => {
    const r = x.w.records.p1;
    const days = (n: number) => Array.from({ length: n }, () => Math.floor(random() * 37)).reduce<number[]>((a, d) => (a.includes(d) ? a : [...a, d]), []).toSorted((a, b) => b - a).map((d) => daysAgo(base + 2 + d));
    const posture = days(9 + Math.floor(random() * 6));
    const tilt = DEG.map(() => posture.map((at, i): Point => ({ at, v: random() < 0.15 && i < posture.length - 1 && i > 1 ? null : between(-9, 9, 2) })));
    for (const [i, at] of posture.entries()) await r.posture(at, { [DEG[0]]: tilt[0]![i]!.v, [DEG[1]]: tilt[1]![i]!.v });
    await r.posture(new Date(posture[2]!.getTime() + DAY / 24), { [DEG[0]]: EXCLUDED }, { review: null });
    await r.posture(new Date(posture[1]!.getTime() + DAY / 24), { [DEG[0]]: EXCLUDED }, { review: 'REJECTED' });
    const motion = days(7).map((at) => ({ at, reps: Math.floor(between(3, 15, 0)), max: between(90, 140, 2) }));
    for (const m of motion) await r.motion(m.at, { repetitions: m.reps, maximumAngle: m.max });
    const gait = days(8).map((at) => ({ at, cadence: between(70, 120, 2), steps: Math.floor(between(8, 30, 0)) }));
    for (const g of gait) await r.gait(g.at, { cadence: g.cadence, steps: g.steps });
    await r.gait(new Date(gait[0]!.at.getTime() + DAY / 24), { cadence: EXCLUDED }, { review: null });

    const p = await document('POSTURE_REPORT', base, posture, '자세', '자세 측정값 요약', { pending: 1, rejected: 1 });
    checkRow(p, '어깨선 기울기', '°', 1, tilt[0]!, 1);
    checkRow(p, '엉덩이선 기울기', '°', 1, tilt[1]!, 1);
    const m = await document('MOTION_REPORT', base, motion.map((q) => q.at), '운동 동작', '운동 동작 측정값 요약', { pending: 0, rejected: 0 });
    checkRow(m, '반복 횟수', '회', 0, motion.map((q) => ({ at: q.at, v: q.reps })), 1);
    checkRow(m, '최대 관절 각도(영상 추정)', '°', 1, motion.map((q) => ({ at: q.at, v: q.max })), 1);
    const g = await document('GAIT_REPORT', base, gait.map((q) => q.at), '보행', '보행 측정값 요약', { pending: 1, rejected: 0 });
    checkRow(g, '추정 걸음 수', '회', 0, gait.map((q) => ({ at: q.at, v: q.steps })), 1);
    checkRow(g, '분당 걸음 수', '걸음/분', 1, gait.map((q) => ({ at: q.at, v: q.cadence })), 1, true);
    checkRow(g, '평균 걸음 시간', 'ms', 0, gait.map((q) => ({ at: q.at, v: Math.round(60_000 / q.cadence) })), 1, true);
  });
  it('어긋난 칸이 없고, 제외한 측정의 값이 문서에 없다', () => {
    expect(wrong).toEqual([]);
    expect(leaked).toBe(0);
    expect(documents).toBe(WINDOWS.length * 3);
    for (const s of Object.values(score)) expect(s.total).toBeGreaterThan(5);
  });
});
