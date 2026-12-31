import type { AgentToolName, AgentToolResult, AgentTraceView } from '@remove/shared-types';
import { docs, type KnowledgeApp } from '../knowledge/helpers.js';
import { createAgentApp, daysAgo, draftContent, response, setAgentEnv, simpleScript, work, world, type AgentApp, type Gateway, type World } from './helpers.js';

setAgentEnv();
let t: AgentApp;
let w: World;

/** 조회만 하고 실패 코드로 끝내는 실행에서 Tool 결과를 받아 온다 */
async function query(names: [AgentToolName, object?][], o: { patient?: 'p1' | 'p2' | null; who?: 'lead' | 'other'; body?: (gw: Gateway) => Promise<void> } = {}): Promise<Record<string, AgentToolResult>> {
  const patient = o.patient === undefined ? 'p1' : o.patient;
  const out: Record<string, AgentToolResult> = {};
  t.ai.script = async (gw, req) => {
    await gw.plan(patient ? 'COMBINED_REVIEW' : 'GENERAL_KNOWLEDGE_SEARCH', names.map(([n]) => n));
    for (const [n, a] of names) out[n] = await gw.tool(n, a ?? {});
    await o.body?.(gw);
    return response(req, { draft: await gw.draft(draftContent([...gw.evidence.values()].slice(0, 5))) });
  };
  const runId = await w.start(w.c[o.who ?? 'lead'], patient ? w.m[patient].patientId : null, patient ? '최근 기록을 정리해 줘.' : '촬영 준비 방법을 찾아 줘.');
  expect(await work(t, runId)).toBe('succeeded');
  return out;
}

beforeAll(async () => {
  t = await createAgentApp();
  w = await world(t);
  await w.records.p1.standard();
});
afterAll(() => t.close());

describe('측정 기록', () => {
  it('자세 비교는 저장된 두 결과의 차이를 서버가 계산하고 근거·계산식을 함께 준다(시나리오 A)', async () => {
    const { compare_posture_results: r } = await query([['compare_posture_results']]);
    const tilt = r!.evidence.find((e) => e.metricId === 'SHOULDER_TILT_DEG')!;
    expect(tilt).toMatchObject({ type: 'POSTURE_MEASUREMENT', value: 3.4, unit: 'deg', attribution: 'MEASURED_RESULT', reviewStatus: 'REVIEWED', label: '어깨선 기울기 · 정면' });
    expect(tilt.calculation).toMatchObject({ previousValue: 5.2, latestValue: 3.4, delta: -1.8, relativeChange: null, comparability: 'COMPARABLE' });
    expect(tilt.recordedAt).toBe(daysAgo(3).toISOString());
    expect(r!.missing).toEqual([]);
    // 환자 식별 정보는 AI 서버로 가지 않는다
    expect(JSON.stringify(r)).not.toContain(w.m.p1.patientId!);
    expect(JSON.stringify(r)).not.toContain('테스트 환자');
  });

  it('보행 비교는 비율이 뜻을 갖는 단위에만 변화율을 계산한다(시나리오 B)', async () => {
    const { compare_gait_results: r } = await query([['compare_gait_results']]);
    const cadence = r!.evidence.find((e) => e.metricId === 'CADENCE_STEPS_PER_MIN')!;
    expect(cadence.calculation).toMatchObject({ previousValue: 96, latestValue: 104, delta: 8, relativeChange: 0.083333 });
    const knee = r!.evidence.find((e) => e.metricId === 'LEFT_KNEE_FLEXION_PROXY_RANGE_DEG');
    if (knee) expect(knee.calculation!.relativeChange).toBeNull();
    expect(r!.evidence.some((e) => e.metricId === 'OBSERVED_FPS')).toBe(false);
  });

  it('검토 전·반려·품질 부족 결과는 빼고 이유별 건수를 알린다', async () => {
    const r = w.records.p2;
    await r.posture(daysAgo(1), { SHOULDER_TILT_DEG: 9 }, { review: null });
    await r.posture(daysAgo(2), { SHOULDER_TILT_DEG: 8 }, { review: 'REJECTED' });
    await r.posture(daysAgo(3), { SHOULDER_TILT_DEG: 7 }, { quality: 'INSUFFICIENT_DATA' });
    await r.posture(daysAgo(4), { SHOULDER_TILT_DEG: 6, HEAD_TILT_2D_DEG: null });
    const q = await query([['get_posture_results'], ['compare_posture_results']], { patient: 'p2', who: 'other' });
    const values = q.get_posture_results!.evidence.filter((e) => e.metricId === 'SHOULDER_TILT_DEG').map((e) => e.value);
    expect(values).toEqual([6]);
    // 측정하지 못한 지표는 0이 아니라 없는 값이다
    expect(q.get_posture_results!.evidence.some((e) => e.metricId === 'HEAD_TILT_2D_DEG')).toBe(false);
    expect(q.get_posture_results!.excluded).toMatchObject({ NOT_REVIEWED: 1, REJECTED_BY_REVIEW: 1, LOW_QUALITY: 1, METRIC_UNAVAILABLE: 1 });
    expect(q.compare_posture_results!.missing).toEqual([{ kind: 'POSTURE', reason: 'ONLY_ONE_RECORD', detail: null }]);
    expect(q.compare_posture_results!.evidence.every((e) => e.calculation === null)).toBe(true);
  });

  it('촬영 방향이나 보행 환경이 다른 기록끼리는 비교하지 않는다', async () => {
    const r = w.records.p2;
    await r.gait(daysAgo(6), { cadence: 90 });
    await r.gait(daysAgo(5), { cadence: 120, mode: 'TREADMILL' });
    const { compare_gait_results: g } = await query([['compare_gait_results']], { patient: 'p2', who: 'other' });
    expect(g!.evidence.every((e) => e.calculation === null)).toBe(true);
    expect(g!.missing).toEqual([{ kind: 'GAIT', reason: 'ONLY_ONE_RECORD', detail: null }]);
  });

  it('실험용 운동 분류는 치료사가 켰을 때만 따로 표시한다', async () => {
    await w.records.p1.classification(daysAgo(2));
    const { get_motion_results: off } = await query([['get_motion_results']]);
    expect(off!.evidence.some((e) => e.experimental)).toBe(false);
    expect(off!.excluded.EXPERIMENTAL_MODEL).toBe(1);
    t.ai.script = simpleScript([['get_motion_results']]);
    const r = await w.c.lead.post('/agent/runs', { threadId: await w.thread(w.c.lead), request: '운동 동작 기록을 정리해 줘.', includeExperimental: true });
    expect(await work(t, r.body.data.runId)).toBe('succeeded');
    const { body } = await w.c.lead.get(`/agent/runs/${r.body.data.runId}/result`);
    expect(body.data.evidence.find((e: { experimental: boolean }) => e.experimental)).toMatchObject({ limitations: ['EXPERIMENTAL_MODEL'], label: '운동 종류 자동 분류(실험용)' });
  });

  it('관절 각도·반복 횟수·품질·분석 도구 조회', async () => {
    const q = await query([['get_joint_angle_metrics'], ['get_exercise_rep_summary'], ['get_measurement_quality'], ['get_analysis_provenance']]);
    expect(q.get_exercise_rep_summary!.evidence.find((e) => e.metricId === 'REPETITION_COUNT')).toMatchObject({ value: 8, unit: 'count', label: '팔꿈치 굽힘·폄 왼쪽 반복 횟수' });
    expect(q.get_joint_angle_metrics!.limitations).toEqual(['PROJECTED_2D_ANGLE']);
    expect(q.get_measurement_quality!.evidence).toHaveLength(5);
    expect(q.get_analysis_provenance!.evidence[0]!.quote).toContain('알고리즘 1.0.0');
  });
});

describe('환자 기록', () => {
  it('요약·일정·수행·누락 확인', async () => {
    const q = await query([['get_patient_context'], ['get_patient_record_summary'], ['get_available_analysis_results'], ['get_exercise_plan_history'], ['get_exercise_session_history'], ['get_record_coverage'], ['get_unresolved_review_items'], ['get_consultation_history']]);
    const count = (id: string) => q.get_patient_record_summary!.evidence.find((e) => e.metricId === id)!.value;
    expect([count('COUNT_CONSULTATION'), count('COUNT_TRANSCRIPT'), count('COUNT_SOAP'), count('COUNT_EXERCISE_SESSION'), count('COUNT_POSTURE'), count('COUNT_GAIT'), count('COUNT_MOTION')]).toEqual([2, 2, 2, 2, 2, 2, 1]);
    expect(q.get_exercise_session_history!.evidence.map((e) => [e.value, e.attribution, e.quote])).toEqual([[20, 'PATIENT_REPORTED', '2세트, 완료'], [18, 'PATIENT_REPORTED', '2세트, 완료']]);
    expect(q.get_exercise_plan_history!.evidence[0]!.quote).toContain('진행 중, 운동 1개');
    expect(q.get_record_coverage!.missing).toEqual([]);
    expect(q.get_unresolved_review_items!.evidence.map((e) => e.value)).toEqual([0, 0, 0]);
    expect(q.get_consultation_history!.evidence).toHaveLength(2);
    expect(q.get_available_analysis_results!.evidence.find((e) => e.metricId === 'COUNT_POSTURE_REVIEWED')!.value).toBe(2);
  });

  it('기록이 없으면 정상으로 해석하지 않고 없는 이유를 준다', async () => {
    const q = await query([['get_record_coverage'], ['get_motion_results'], ['get_exercise_session_history']], { patient: 'p2', who: 'other' });
    expect(q.get_record_coverage!.missing).toEqual(expect.arrayContaining([{ kind: 'MOTION', reason: 'NO_RECORD', detail: null }, { kind: 'SOAP', reason: 'NO_RECORD', detail: null }, { kind: 'EXERCISE_PLAN', reason: 'NO_RECORD', detail: null }]));
    expect(q.get_exercise_session_history!.missing).toEqual([{ kind: 'EXERCISE_LOG', reason: 'NO_RECORD', detail: null }]);
  });

  it('기간 밖 기록은 넣지 않는다', async () => {
    const { get_posture_results: r } = await query([['get_posture_results', { period: 'LAST_7_DAYS' }]]);
    expect(r!.evidence.filter((e) => e.metricId === 'SHOULDER_TILT_DEG').map((e) => e.value)).toEqual([3.4]);
  });
});

describe('상담 기록', () => {
  it('확정한 전사본과 승인한 일지만 원문 그대로 인용한다(시나리오 C)', async () => {
    const r = w.records.p2;
    await r.consultation(daysAgo(5), { lines: [['PATIENT', '확정하지 않은 전사 문장입니다.']], finalized: false, note: { subjective: ['승인하지 않은 일지 문장.'] }, approved: false });
    await r.consultation(daysAgo(6), { lines: [['PATIENT', '무릎을 펼 때 당긴다고 느꼈어요.'], ['UNKNOWN', '네.']], note: { subjective: ['무릎을 펼 때 당긴다고 말함.'], assessment: ['치료사가 적은 평가 문장.'] } });
    const q = await query([['get_reviewed_transcript'], ['get_confirmed_soap_notes']], { patient: 'p2', who: 'other' });
    expect(q.get_reviewed_transcript!.evidence.map((e) => [e.quote, e.attribution, e.speaker, e.segmentIndex])).toEqual([['무릎을 펼 때 당긴다고 느꼈어요.', 'PATIENT_REPORTED', 'PATIENT', 0], ['네.', 'UNKNOWN_SOURCE', 'UNKNOWN', 1]]);
    expect(q.get_reviewed_transcript!.excluded).toEqual({ NOT_REVIEWED: 1 });
    expect(q.get_confirmed_soap_notes!.evidence.map((e) => [e.quote, e.sectionPath[0], e.attribution])).toEqual([['무릎을 펼 때 당긴다고 말함.', 'SUBJECTIVE', 'PATIENT_REPORTED'], ['치료사가 적은 평가 문장.', 'ASSESSMENT', 'THERAPIST_DOCUMENTED']]);
    expect(JSON.stringify(q)).not.toContain('확정하지 않은');
    expect(JSON.stringify(q)).not.toContain('승인하지 않은 일지');
  });

  it('인용 확인은 이 실행이 이미 읽은 근거만, 종류가 맞을 때만 돌려준다', async () => {
    await query([['get_reviewed_transcript'], ['get_posture_results']], {
      body: async (gw) => {
        const id = [...gw.evidence.values()].find((e) => e.type === 'REVIEWED_TRANSCRIPT')!.evidenceId;
        const posture = [...gw.evidence.values()].find((e) => e.type === 'POSTURE_MEASUREMENT')!.evidenceId;
        const get = async (citationId: string, k: string) => (await gw.tool('get_consultation_record_evidence', { citationId }, k));
        expect((await get(id, 'cite-1')).evidence.map((e) => e.evidenceId)).toEqual([id]);
        for (const [i, bad] of [posture, 'E999'].entries()) expect(await get(bad, `cite-bad-${i}`)).toMatchObject({ evidence: [], limitations: ['CITATION_UNAVAILABLE'] });
      },
    });
  });
});

describe('업무 문서(시나리오 D)', () => {
  it('실제 pgvector 검색으로 공개 문서만 찾고 다른 기관 문서는 나오지 않는다', async () => {
    const k = docs(t as unknown as KnowledgeApp);
    for (const who of ['lead', 'bLead'] as const) await t.prisma.knowledgePermission.create({ data: { membershipId: w.m[who].membershipId, canManage: true, canPublish: true } });
    await k.published(w.c.lead, '촬영 안내', '자세 촬영 준비: 카메라를 허리 높이에 두고 2미터 떨어진 곳에 섭니다.');
    await k.published(w.c.bLead, '다른 기관 촬영 안내', '자세 촬영 준비: 다른 기관 전용 문장입니다.');
    await k.ready(w.c.lead, '공개 전 문서', '자세 촬영 준비: 아직 공개하지 않은 문장입니다.');
    const { search_knowledge: r } = await query([['search_knowledge', { query: '자세 촬영 준비 카메라 높이' }]], { patient: null });
    expect(r!.evidence.map((e) => e.label)).toEqual(['촬영 안내']);
    expect(r!.evidence[0]).toMatchObject({ type: 'KNOWLEDGE_DOCUMENT', reviewStatus: 'PUBLISHED', sectionPath: ['본문'] });
    expect(r!.evidence[0]!.quote).toContain('허리 높이');
    expect(r!.evidence[0]!.chunkId).toBeTruthy();
  });

  it('환자 이름은 검색어에서 지우고, 연락처가 있으면 거부한다', async () => {
    t.ai.calls = [];
    await query([['search_knowledge', { query: '테스트 환자 자세 촬영 준비' }]]);
    const sent = JSON.stringify(t.ai.calls.filter((c) => c.path === 'embeddings' || c.path === 'rank').map((c) => c.body));
    expect(sent).toContain('촬영 준비');
    expect(sent).not.toContain('테스트 환자');
    await query([['get_patient_context'], ['search_knowledge', { query: '자세 촬영' }]], {
      body: async (gw) => {
        const r = await gw.rawTool('search_knowledge', { query: '010-1234-5678 촬영 준비' }, 'phone');
        expect([r.status, r.body.error.code]).toEqual([400, 'AGENT_TOOL_ARGUMENT_INVALID']);
      },
    });
  });
});

describe('복합 요청·부분 결과', () => {
  it('여러 담당의 조회를 병렬로 해도 근거 번호가 겹치지 않고 실행 기록이 남는다(시나리오 E)', async () => {
    const names: AgentToolName[] = ['get_patient_record_summary', 'compare_posture_results', 'compare_gait_results', 'get_reviewed_transcript', 'get_confirmed_soap_notes'];
    let ids: string[] = [];
    t.ai.script = async (gw, req) => {
      await gw.plan('COMBINED_REVIEW', names, { route: 'SUPERVISOR' });
      const results = await Promise.all(names.map((n) => gw.tool(n)));
      ids = results.flatMap((r) => r.evidence.map((e) => e.evidenceId));
      const at = new Date().toISOString();
      await gw.call('post', '/events', { status: 'VALIDATING', plan: null, spans: [{ spanKey: 'n1', kind: 'NODE', name: 'consultation_agent', status: 'COMPLETED', startedAt: at, endedAt: at, durationMs: 5, resultCount: 9 }] });
      return response(req, { intent: 'COMBINED_REVIEW', status: 'WAITING_FOR_REVIEW', draft: await gw.draft(draftContent([...gw.evidence.values()].slice(0, 20), { reviewRequired: true })) });
    };
    const runId = await w.start();
    expect(await work(t, runId)).toBe('succeeded');
    expect(new Set(ids).size).toBe(ids.length);
    expect(await t.prisma.agentEvidenceReference.count({ where: { runId } })).toBe(ids.length);
    const trace = (await w.c.lead.get(`/agent/runs/${runId}/trace`)).body.data as AgentTraceView;
    const node = (n: string) => trace.nodes.find((x) => x.name === n)!;
    expect(node('consultation_agent')).toMatchObject({ state: 'COMPLETED', kind: 'TOOL_AGENT' });
    expect(node('consultation_agent').tools.map((x) => x.toolName).toSorted()).toEqual(['get_confirmed_soap_notes', 'get_reviewed_transcript']);
    expect(node('knowledge_rag_agent').state).toBe('SKIPPED');
    // 타임라인에는 기록 내용이 없다
    expect(JSON.stringify(trace)).not.toContain('뻐근');
  });

  it('조회 하나가 실패해도 나머지로 부분 결과를 만들고 실패를 남긴다(시나리오 F)', async () => {
    t.ai.hooks.embeddings = () => {
      throw new Error('embedding down');
    };
    t.ai.script = async (gw, req) => {
      await gw.plan('COMBINED_REVIEW', ['get_posture_results', 'search_knowledge']);
      await gw.tool('get_posture_results');
      const bad = await gw.rawTool('search_knowledge', { query: '촬영 준비' });
      expect([bad.status, bad.body.error.code]).toEqual([503, 'AGENT_TOOL_FAILED']);
      expect(JSON.stringify(bad.body)).not.toContain('embedding down');
      return response(req, { status: 'PARTIAL', outcome: 'PARTIAL', draft: await gw.draft(draftContent([...gw.evidence.values()], { toolFailures: [{ toolName: 'search_knowledge', errorCode: 'AGENT_TOOL_FAILED' }] })) });
    };
    const runId = await w.start();
    expect(await work(t, runId)).toBe('succeeded');
    t.ai.hooks = {};
    const run = (await w.c.lead.get(`/agent/runs/${runId}`)).body.data;
    expect(run).toMatchObject({ status: 'PARTIAL', outcome: 'PARTIAL' });
    expect(await t.prisma.agentToolExecution.findMany({ where: { runId }, orderBy: { toolName: 'asc' }, select: { toolName: true, status: true, errorCode: true } })).toEqual([
      { toolName: 'get_posture_results', status: 'SUCCEEDED', errorCode: null },
      { toolName: 'search_knowledge', status: 'FAILED', errorCode: 'AGENT_TOOL_FAILED' },
    ]);
  });
});
