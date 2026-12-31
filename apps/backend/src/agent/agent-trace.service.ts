import { Injectable } from '@nestjs/common';
import type { AgentNodeState, AgentRunStatus, AgentTraceView } from '@remove/shared-types';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { PrismaService } from '../database/prisma.service.js';
import type { AgentToolExecution, AgentTraceSpan } from '../generated/prisma/client.js';
import { AgentRunsService } from './agent-runs.service.js';
import { isOpen } from './agent.constants.js';

/** Graph 순서대로. 조회 담당 Node는 skill로 Tool 기록과 이어진다. */
export const GRAPH_NODES: readonly { name: string; skill?: string; optional?: boolean }[] = [
  { name: 'authorize_request' },
  { name: 'classify_intent' },
  { name: 'supervisor_plan' },
  { name: 'validate_plan' },
  { name: 'clarification', optional: true },
  { name: 'patient_record_agent', skill: 'PATIENT_RECORD' },
  { name: 'motion_analysis_agent', skill: 'MOTION_ANALYSIS' },
  { name: 'consultation_agent', skill: 'CONSULTATION' },
  { name: 'knowledge_rag_agent', skill: 'KNOWLEDGE_RAG' },
  { name: 'aggregate_evidence' },
  { name: 'synthesize_response' },
  { name: 'verify_response' },
  { name: 'repair_response', optional: true },
  { name: 'persist_draft' },
  { name: 'human_review' },
  { name: 'revise_plan', optional: true },
  { name: 'finalize' },
  { name: 'safe_failure', optional: true },
];

/** 실제 기록만으로 상태를 정한다. 기록이 없는 Node는 실행된 것처럼 보이지 않는다. */
export function nodeState(run: { status: string; skills: string[] | null }, node: (typeof GRAPH_NODES)[number], spans: Pick<AgentTraceSpan, 'status'>[], laterStarted: boolean): AgentNodeState {
  const last = spans.at(-1);
  if (last) {
    if (last.status === 'RUNNING') return isOpen(run.status) ? 'RUNNING' : 'FAILED';
    if (last.status === 'INTERRUPTED') return run.status === 'WAITING_FOR_REVIEW' ? 'WAITING_FOR_REVIEW' : 'COMPLETED';
    return last.status === 'FAILED' ? 'FAILED' : 'COMPLETED';
  }
  const unplanned = node.skill !== undefined && run.skills !== null && !run.skills.includes(node.skill);
  return !isOpen(run.status) || laterStarted || unplanned || node.optional ? 'SKIPPED' : 'PENDING';
}

/** 실행 타임라인. 실제 실행 기록이며 모델의 내부 추론이 아니다. */
@Injectable()
export class AgentTraceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly runs: AgentRunsService,
  ) {}

  async trace(ctx: AuthContext, runId: string, requestId?: string): Promise<AgentTraceView> {
    const run = await this.runs.getStatus(ctx, runId, requestId);
    const [row, spans, tools] = await Promise.all([
      this.prisma.agentRun.findUniqueOrThrow({ where: { id: runId }, select: { graphVersion: true, plan: true } }),
      this.prisma.agentTraceSpan.findMany({ where: { runId }, orderBy: [{ startedAt: 'asc' }, { id: 'asc' }] }),
      this.prisma.agentToolExecution.findMany({ where: { runId }, orderBy: [{ startedAt: 'asc' }, { id: 'asc' }] }),
    ]);
    return { runId, traceId: runId, graphVersion: row.graphVersion, nodes: this.nodes(run.status, row.plan as { toolCalls?: { skill: string }[] } | null, spans, tools) };
  }

  private nodes(status: AgentRunStatus, plan: { toolCalls?: { skill: string }[] } | null, spans: AgentTraceSpan[], tools: AgentToolExecution[]): AgentTraceView['nodes'] {
    const skills = plan?.toolCalls?.map((t) => t.skill) ?? null;
    const of = (name: string) => spans.filter((s) => s.kind === 'NODE' && s.name === name);
    const iso = (d: Date | null) => d?.toISOString() ?? null;
    return GRAPH_NODES.map((n, i) => {
      const own = of(n.name);
      const llm = spans.filter((s) => s.kind === 'LLM' && s.parentKey === n.name);
      const later = GRAPH_NODES.slice(i + 1).some((x) => (n.skill === undefined || x.skill === undefined) && of(x.name).length > 0);
      return {
        name: n.name,
        kind: n.name === 'human_review' ? 'HUMAN' : n.skill ? 'TOOL_AGENT' : llm.length ? 'LLM_AGENT' : 'RULE',
        state: nodeState({ status, skills }, n, own, later),
        executions: own.map((s) => ({ startedAt: s.startedAt.toISOString(), endedAt: iso(s.endedAt), durationMs: s.durationMs, status: s.status, resultCount: s.resultCount, errorCode: s.errorCode, retryCount: s.retryCount })),
        tools: n.skill ? tools.filter((t) => t.skill === n.skill).map((t) => ({ toolName: t.toolName, status: t.status, durationMs: t.durationMs, resultCount: t.resultCount, errorCode: t.errorCode, startedAt: t.startedAt.toISOString() })) : [],
        llmCalls: llm.map((s) => ({ startedAt: s.startedAt.toISOString(), durationMs: s.durationMs, modelId: s.modelId, promptVersion: s.promptVersion, inputTokens: s.inputTokens, outputTokens: s.outputTokens, status: s.status })),
      };
    });
  }
}
