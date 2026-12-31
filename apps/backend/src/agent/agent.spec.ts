import { readFileSync } from 'node:fs';
import path from 'node:path';
import { AGENT_GRAPH_VERSION, AGENT_TOOL_NAMES } from '@remove/shared-types';
import { parseToolArguments } from './agent-gateway.service.js';
import { validAgentResponse } from './agent-job.handler.js';
import { calculate } from './agent-tools.service.js';
import { GRAPH_NODES, nodeState } from './agent-trace.service.js';
import { AGENT_ERROR_MESSAGES, agentErrorMessage, isOpen, isToolName, kstDate, periodRange, TOOL_POLICIES } from './agent.constants.js';

interface ContractTool {
  name: string;
  skill: string;
  arguments: string[];
  requiredArguments: string[];
  consents: string[];
  roles: string[];
  readOnly: boolean;
}
const contract = JSON.parse(readFileSync(path.resolve(import.meta.dirname, '..', '..', '..', '..', 'packages', 'shared-types', 'contracts', 'agent-tools.json'), 'utf8')) as { tools: ContractTool[] };

describe('조회 목록', () => {
  it('AI 서버가 모델에게 알려 주는 조회 목록과 Gateway 정책이 같다', () => {
    expect(contract.tools.map((t) => t.name).toSorted()).toEqual(AGENT_TOOL_NAMES.toSorted());
    for (const t of contract.tools) {
      const p = TOOL_POLICIES[t.name as keyof typeof TOOL_POLICIES];
      expect({ name: t.name, skill: p.skill, args: [...p.args].toSorted(), consents: [...p.consents].toSorted(), required: [...p.required] }).toEqual({
        name: t.name, skill: t.skill, args: t.arguments.toSorted(), consents: t.consents.toSorted(), required: t.requiredArguments,
      });
      expect([t.readOnly, t.roles]).toEqual([true, ['THERAPIST']]);
    }
  });

  it('쓰기·SQL·주소 접근 조회가 없고, 환자·기관을 받는 인자가 없다', () => {
    for (const name of AGENT_TOOL_NAMES) expect(name).toMatch(/^(get|compare|search)_/);
    expect(JSON.stringify(contract.tools.map((t) => t.arguments))).not.toMatch(/patient_?id|organization|role|url|sql/i);
    for (const n of ['toString', '__proto__', 'execute_sql', 'GET_PATIENT_CONTEXT']) expect(isToolName(n)).toBe(false);
  });
});

describe('조회 인자', () => {
  it('비운 값은 서버 기본값으로 채운다', () => {
    expect(parseToolArguments('get_posture_results', {})).toEqual({ period: 'LAST_30_DAYS', limit: 10, query: undefined, citationId: undefined });
    expect(parseToolArguments('search_knowledge', { query: ' 촬영 준비 ' })).toMatchObject({ limit: 5, query: '촬영 준비' });
  });

  it.each([
    ['get_posture_results', { patientId: 'x' }], ['get_posture_results', { limit: 0 }], ['get_posture_results', { limit: 1.5 }], ['get_posture_results', { limit: 21 }], ['get_posture_results', { period: 'toString' }],
    ['get_patient_context', { period: 'LAST_7_DAYS' }], ['search_knowledge', {}], ['search_knowledge', { query: 'a' }], ['search_knowledge', { query: 'a'.repeat(201) }], ['search_knowledge', { query: '촬영', limit: 6 }],
    ['get_knowledge_citation', { citationId: '../1' }], ['get_knowledge_citation', {}],
  ] as const)('%s %j 거부', (name, args) => {
    expect(() => parseToolArguments(name, args)).toThrow(expect.objectContaining({ code: 'AGENT_TOOL_ARGUMENT_INVALID' }));
  });
});

describe('계산', () => {
  const at = new Date('2026-12-01T00:00:00Z');
  it('차이는 최신 − 이전이고, 각도·비율·기준값 0은 변화율을 만들지 않는다', () => {
    expect(calculate('TILT', 'deg', 5.2, 3.4, at, 'COMPARABLE', [])).toMatchObject({ delta: -1.8, relativeChange: null });
    expect(calculate('CADENCE', 'steps_per_min', 100, 110, at, 'COMPARABLE', ['A', 'A'])).toMatchObject({ delta: 10, relativeChange: 0.1, reasons: ['A'] });
    expect(calculate('COUNT', 'count', 0, 3, at, 'COMPARABLE', []).relativeChange).toBeNull();
    // 부동소수점 찌꺼기를 남기지 않는다
    expect(calculate('X', 'ms', 0.1, 0.3, at, 'COMPARABLE', []).delta).toBe(0.2);
  });

  it('기간은 한국 시간 하루 단위이고 오늘을 포함한다', () => {
    const now = new Date('2026-12-31T16:00:00Z');
    expect(kstDate(now)).toBe('2027-01-01');
    const r = periodRange('LAST_7_DAYS', now);
    expect([r.start.toISOString(), r.end.toISOString()]).toEqual(['2026-12-25T15:00:00.000Z', '2027-01-01T15:00:00.000Z']);
  });
});

describe('AI 서버 응답 확인', () => {
  const run = { id: 'r', threadId: 't' };
  const ok = {
    schemaVersion: '1.0', runId: 'r', threadId: 't', graphVersion: AGENT_GRAPH_VERSION, status: 'COMPLETED', outcome: 'ANSWERED', errorCode: null, intent: 'PATIENT_OVERVIEW', intentSource: 'RULE', route: 'FAST_PATH',
    draft: { draftId: 'd', version: 1, contentSha256: 'a', evidenceSnapshotHash: 'b' }, usage: { graphSteps: 1, toolCalls: 1, llmCalls: 0, schemaRetries: 0, repairs: 0, promptTokens: null, completionTokens: null, llmMs: 0 }, promptHashes: {}, provider: null,
  };
  it('계약과 정확히 같은 응답만 받는다', () => {
    expect(validAgentResponse(ok, run)).toBe(true);
    expect(validAgentResponse({ ...ok, status: 'FAILED', draft: null, errorCode: 'AGENT_PLAN_INVALID' }, run)).toBe(true);
    for (const bad of [null, [], {}, { ...ok, runId: 'x' }, { ...ok, threadId: 'x' }, { ...ok, graphVersion: '0' }, { ...ok, reasoning: '…' }, { ...ok, status: 'REJECTED' }, { ...ok, draft: null }, { ...ok, errorCode: 'X' }, { ...ok, status: 'FAILED' }, { ...ok, intent: 'DIAGNOSE' }, { ...ok, usage: {} }])
      expect(validAgentResponse(bad, run)).toBe(false);
  });
});

describe('타임라인 상태', () => {
  const node = (name: string) => GRAPH_NODES.find((n) => n.name === name)!;
  const s = (status: string) => [{ status }] as never;
  it('기록이 있는 만큼만 실행된 것으로 보여 준다', () => {
    const open = { status: 'EXECUTING', skills: ['CONSULTATION'] };
    expect(nodeState(open, node('classify_intent'), s('COMPLETED'), true)).toBe('COMPLETED');
    expect(nodeState(open, node('consultation_agent'), s('RUNNING'), false)).toBe('RUNNING');
    expect(nodeState(open, node('motion_analysis_agent'), [], false)).toBe('SKIPPED');
    expect(nodeState(open, node('synthesize_response'), [], false)).toBe('PENDING');
    expect(nodeState(open, node('supervisor_plan'), [], true)).toBe('SKIPPED');
    expect(nodeState({ status: 'FAILED', skills: null }, node('consultation_agent'), s('RUNNING'), false)).toBe('FAILED');
    expect(nodeState({ status: 'FAILED', skills: null }, node('finalize'), [], false)).toBe('SKIPPED');
    expect(nodeState({ status: 'WAITING_FOR_REVIEW', skills: [] }, node('human_review'), s('INTERRUPTED'), false)).toBe('WAITING_FOR_REVIEW');
    expect(nodeState({ status: 'COMPLETED', skills: [] }, node('human_review'), s('INTERRUPTED'), false)).toBe('COMPLETED');
  });
});

describe('상태·문구', () => {
  it('끝난 상태는 열린 상태가 아니고, 모르는 코드에도 고정 문구를 쓴다', () => {
    expect(['COMPLETED', 'PARTIAL', 'FAILED', 'CANCELLED', 'EXPIRED', 'REJECTED'].some(isOpen)).toBe(false);
    expect(isOpen('WAITING_FOR_REVIEW')).toBe(true);
    expect(agentErrorMessage(null)).toBeNull();
    expect(agentErrorMessage('SOMETHING_ELSE')).toBe('실행에 실패했습니다. 잠시 후 다시 요청해 주세요.');
    for (const m of Object.values(AGENT_ERROR_MESSAGES)) expect(m).toMatch(/[.]$/);
  });
});
