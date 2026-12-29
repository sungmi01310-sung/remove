import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { Client, fixtures, type TestApp } from '../auth/helpers.js';

export { Client, createApp, setTestEnv } from '../auth/helpers.js';
export type { TestApp } from '../auth/helpers.js';

/** 테스트 고정 시각: 2027-01-13(수) 12:00 KST. 서버 ClockService가 APP_FIXED_NOW로 이 값을 쓴다. */
export const FIXED_NOW = '2027-01-13T03:00:00.000Z';
export const TODAY = '2027-01-13';

export const rid = () => randomUUID();

/** 운동 헤드 + 발행 버전(기관별). status='ARCHIVED'면 보관된 운동 */
export async function publishedExercise(prisma: PrismaClient, organizationId: string, createdByUserId: string, opts: { status?: 'PUBLISHED' | 'ARCHIVED'; title?: string } = {}) {
  const code = `T_${randomUUID().slice(0, 8).toUpperCase().replace(/[^A-Z0-9]/g, 'X')}`;
  const head = await prisma.exercise.create({
    data: {
      organizationId,
      code,
      title: opts.title ?? `테스트 운동 ${code}`,
      category: 'STRENGTHENING',
      bodyRegion: 'KNEE',
      status: opts.status ?? 'PUBLISHED',
      latestPublishedVersion: 1,
      archivedAt: opts.status === 'ARCHIVED' ? new Date() : null,
    },
  });
  const version = await prisma.exerciseTemplate.create({
    data: {
      organizationId,
      exerciseId: head.id,
      createdByUserId,
      exerciseCode: code,
      version: 1,
      name: head.title,
      category: 'STRENGTHENING',
      analysisType: 'REPETITION_COUNT',
      requiredLandmarks: [],
      analysisConfig: {},
      versionStatus: 'PUBLISHED',
      publishedAt: new Date(),
    },
  });
  return { exerciseId: head.id, versionId: version.id };
}

/**
 * 기관 A: ADMIN, T1(P1 담당), T2(P2 담당), P1·P2·P3(비담당) / 기관 B: ADMIN, TB(PB 담당)
 * 각 기관에 발행 운동 2개 + 보관 운동 1개
 */
export async function world(t: TestApp) {
  const f = fixtures(t.prisma);
  async function org() {
    const o = await f.org();
    const admin = await f.member(o.id, 'ADMIN');
    const t1 = await f.member(o.id, 'THERAPIST');
    const t2 = await f.member(o.id, 'THERAPIST');
    const p1 = await f.member(o.id, 'PATIENT');
    const p2 = await f.member(o.id, 'PATIENT');
    const p3 = await f.member(o.id, 'PATIENT');
    await f.assign(o.id, t1.therapistId!, p1.patientId!);
    await f.assign(o.id, t2.therapistId!, p2.patientId!);
    const ex1 = await publishedExercise(t.prisma, o.id, t1.user.id);
    const ex2 = await publishedExercise(t.prisma, o.id, t1.user.id);
    const archived = await publishedExercise(t.prisma, o.id, t1.user.id, { status: 'ARCHIVED' });
    return { org: o, admin, t1, t2, p1, p2, p3, ex1, ex2, archived };
  }
  return { A: await org(), B: await org(), f };
}

export async function as(t: TestApp, email: string) {
  const c = new Client(t.app);
  const r = await c.login(email);
  if (r.status !== 200) throw new Error(`login failed ${r.status}`);
  return c;
}

/** 담당 치료사로 계획 생성(+선택적으로 활성화). 2027-01-11(월) ~ 2027-01-24(일) */
export async function createPlan(c: Client, patientId: string, versionIds: string[], opts: { activate?: boolean; scheduleDays?: number[][]; startDate?: string; endDate?: string } = {}) {
  const r = await c.post(`/patients/${patientId}/rehab-plans`, {
    title: '테스트 프로그램',
    startDate: opts.startDate ?? '2027-01-11',
    endDate: opts.endDate ?? '2027-01-24',
    exercises: versionIds.map((v, i) => ({ exerciseVersionId: v, targetSets: 2, targetRepetitions: 10, scheduleDays: opts.scheduleDays?.[i] ?? [1, 2, 3, 4, 5, 6, 7] })),
  });
  if (r.status !== 201) throw new Error(`create plan ${r.status} ${JSON.stringify(r.body.error)}`);
  let plan = r.body.data;
  if (opts.activate) {
    const a = await c.post(`/rehab-plans/${plan.id}/activate`, { revision: plan.revision });
    if (a.status !== 201) throw new Error(`activate ${a.status} ${JSON.stringify(a.body.error)}`);
    plan = a.body.data;
  }
  return plan as { id: string; revision: number; version: number; status: string; exercises: Array<{ id: string; exerciseVersionId: string }> };
}

export async function todaySchedule(c: Client) {
  const r = await c.get('/patients/me/schedules/today');
  return r.body.data as { schedules: Array<{ id: string; status: string; exercises: Array<{ itemId: string }> }>; state: string };
}
