/** 성능 분석 보조(테스트 DB 전용): 치료사 환자 목록 쿼리 단계별 시간·실행 계획 확인 */
import { createTestClient } from '../database/test-db.js';

const p = createTestClient();
const t = await p.therapist.findFirstOrThrow({ where: { therapistCode: 'T-a-0' } });
const where = { organizationId: t.organizationId, deletedAt: null, careAssignments: { some: { therapistId: t.id, status: 'ACTIVE' as const } } };
const time = async (label: string, fn: () => Promise<unknown>) => { const s = performance.now(); for (let i = 0; i < 5; i++) await fn(); console.log(label, ((performance.now() - s) / 5).toFixed(1), 'ms'); };
await time('count', () => p.patient.count({ where }));
const rows = await p.patient.findMany({ where, take: 20, orderBy: [{ registeredAt: 'desc' }, { id: 'asc' }], select: { id: true } });
await time('findMany', () => p.patient.findMany({ where, take: 20, orderBy: [{ registeredAt: 'desc' }, { id: 'asc' }], select: { id: true, careAssignments: { where: { status: 'ACTIVE' }, select: { therapist: { select: { id: true, displayName: true } } } } } }));
const ids = rows.map((r) => r.id);
await time('plans groupBy', () => p.rehabPlan.groupBy({ by: ['patientId'], where: { organizationId: t.organizationId, patientId: { in: ids }, status: { in: ['ACTIVE', 'PAUSED'] } }, _count: { _all: true } }));
await time('sessions groupBy', () => p.exerciseSession.groupBy({ by: ['patientId'], where: { organizationId: t.organizationId, patientId: { in: ids } }, _max: { startedAt: true } }));
await time('checkins groupBy', () => p.patientCheckIn.groupBy({ by: ['patientId'], where: { organizationId: t.organizationId, patientId: { in: ids } }, _max: { recordedAt: true } }));
const plan = await p.$queryRawUnsafe<Array<{ 'QUERY PLAN': string }>>(`EXPLAIN ANALYZE SELECT count(*) FROM patients p WHERE p.organization_id = '${t.organizationId}' AND p.deleted_at IS NULL AND EXISTS (SELECT 1 FROM care_assignments c WHERE c.patient_id = p.id AND c.therapist_id = '${t.id}' AND c.status = 'ACTIVE')`);
console.log(plan.map((r) => r['QUERY PLAN']).join('\n'));
await p.$disconnect();
