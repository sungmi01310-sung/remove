import { Injectable } from '@nestjs/common';
import type { AgentEvidence, AgentEvidenceView, ConsentType } from '@remove/shared-types';
import { PrismaService } from '../database/prisma.service.js';
import type { AgentEvidenceReference, Prisma } from '../generated/prisma/client.js';
import { AGENT_CONSENT_TYPES, hashOf, sha256, TOOL_POLICIES } from './agent.constants.js';

type Db = Prisma.TransactionClient | PrismaService;

/** 근거가 실제로 읽은 원본의 종류. 다시 볼 때 이 기준으로 권한·동의·변경 여부를 확인한다. */
export type SourceKind = 'ANALYSIS' | 'TRANSCRIPT' | 'SOAP' | 'EXERCISE_SESSION' | 'PLAN' | 'CONSULTATION' | 'KNOWLEDGE' | 'AGGREGATE';
export interface EvidenceSource {
  kind: SourceKind;
  /** 비교 근거는 두 측정 모두 */
  ids: string[];
}
type EvidenceBody = Omit<AgentEvidence, 'evidenceId' | 'scopeRef' | 'contentHash'>;
export type EvidenceSeed = Pick<EvidenceBody, 'type' | 'sourceId' | 'label'> & Partial<EvidenceBody> & { source: EvidenceSource };
interface StoredPayload {
  evidence: AgentEvidence;
  source: EvidenceSource;
}

const EMPTY: Omit<EvidenceBody, 'type' | 'sourceId' | 'label'> = {
  sourceVersion: '1',
  recordedAt: null,
  qualityStatus: null,
  reviewStatus: null,
  attribution: 'UNKNOWN_SOURCE',
  metricId: null,
  value: null,
  unit: null,
  calculation: null,
  quote: null,
  speaker: null,
  segmentIndex: null,
  startMs: null,
  endMs: null,
  documentId: null,
  documentVersionId: null,
  chunkId: null,
  page: null,
  sectionPath: [],
  experimental: false,
  limitations: [],
};

/** 원본 종류별로 볼 때 필요한 동의 */
const CONSENTS: Record<SourceKind, readonly ConsentType[]> = {
  ANALYSIS: TOOL_POLICIES.get_posture_results.consents,
  TRANSCRIPT: TOOL_POLICIES.get_reviewed_transcript.consents,
  SOAP: TOOL_POLICIES.get_confirmed_soap_notes.consents,
  EXERCISE_SESSION: TOOL_POLICIES.get_exercise_session_history.consents,
  PLAN: TOOL_POLICIES.get_exercise_plan_history.consents,
  CONSULTATION: TOOL_POLICIES.get_consultation_history.consents,
  AGGREGATE: TOOL_POLICIES.get_patient_record_summary.consents,
  KNOWLEDGE: [],
};

/** 모든 근거·계산이 같은 환자 범위에서 나왔는지 AI 서버가 대조하는 불투명 값(환자 ID를 주지 않는다) */
export const scopeRefOf = (t: { organizationId: string; patientId: string | null; id: string }): string => sha256(`${t.organizationId}:${t.patientId ?? 'none'}:${t.id}`).slice(0, 32);
/** 실행 시작 때 유효했던 동의. 실행 중에 달라지면 이어서 처리하지 않는다 */
export const consentRevision = (active: ReadonlySet<ConsentType>): string => hashOf(AGENT_CONSENT_TYPES.filter((c) => active.has(c)).toSorted());

export interface EvidenceScope {
  runId: string;
  organizationId: string;
  patientId: string | null;
  scopeRef: string;
}
export interface EvidenceState {
  row: AgentEvidenceReference;
  state: AgentEvidenceView['state'];
  evidence: AgentEvidence | null;
}

/**
 * 실행이 읽은 근거의 등록부. 근거 ID(E001…)는 실행 안에서만 뜻이 있고, 같은 내용은 같은 ID를 받는다.
 * 원본의 상태 지문(sourceState)을 함께 저장해 두고, 다시 읽을 때마다 지금 원본과 비교한다.
 */
@Injectable()
export class AgentEvidenceService {
  constructor(private readonly prisma: PrismaService) {}

  async activeConsents(organizationId: string, patientId: string, db: Db = this.prisma): Promise<Set<ConsentType>> {
    const rows = await db.consent.findMany({ where: { organizationId, patientId, status: 'GRANTED' }, select: { consentType: true } });
    return new Set(rows.map((r) => r.consentType as ConsentType));
  }

  /**
   * 원본마다 지금 상태를 나타내는 문자열. 볼 수 없게 됐으면 결과에 없다.
   * 원본이 확정 상태가 아니게 된 것(검토 취소·재검토)은 문자열이 달라져 '변경됨'으로 처리된다.
   */
  private async fingerprints(kind: SourceKind, ids: string[], scope: EvidenceScope, db: Db): Promise<Map<string, string>> {
    const { organizationId, patientId } = scope;
    const out = new Map<string, string>();
    if (!ids.length) return out;
    if (kind === 'KNOWLEDGE') {
      const rows = await db.knowledgeDocumentVersion.findMany({
        where: { id: { in: ids }, status: { in: ['PUBLISHED', 'SUPERSEDED'] }, document: { deletedAt: null, OR: [{ organizationId }, { visibility: 'GLOBAL' }] } },
        select: { id: true, status: true, fileSha256: true },
      });
      for (const r of rows) out.set(r.id, `${r.status}:${r.fileSha256}`);
      return out;
    }
    if (!patientId) return out;
    if (kind === 'AGGREGATE') {
      // 건수·날짜 집계는 조회한 시점의 값이라 원본 변경으로 무효가 되지 않는다
      for (const id of ids) out.set(id, 'AS_OF_QUERY');
      return out;
    }
    const where = { id: { in: ids }, organizationId, patientId };
    if (kind === 'ANALYSIS') {
      const rows = await db.analysisResult.findMany({ where, select: { id: true, reviews: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1, select: { id: true, decision: true } } } });
      for (const r of rows) out.set(r.id, r.reviews[0] ? `${r.reviews[0].decision}:${r.reviews[0].id}` : 'NOT_REVIEWED');
    } else if (kind === 'TRANSCRIPT') {
      const rows = await db.transcript.findMany({ where: { id: { in: ids }, organizationId, consultation: { patientId } }, select: { id: true, reviewStatus: true, currentRevision: true } });
      for (const r of rows) out.set(r.id, `${r.reviewStatus}:${r.currentRevision}`);
    } else if (kind === 'SOAP') {
      const rows = await db.therapyNote.findMany({ where, select: { id: true, status: true, currentRevision: true } });
      for (const r of rows) out.set(r.id, `${r.status}:${r.currentRevision}`);
    } else if (kind === 'EXERCISE_SESSION') {
      const rows = await db.exerciseSession.findMany({ where, select: { id: true, status: true, performances: { orderBy: { id: 'asc' }, select: { id: true, updatedAt: true } } } });
      for (const r of rows) out.set(r.id, `${r.status}:${r.performances.map((p) => `${p.id}@${p.updatedAt.getTime()}`).join(',')}`);
    } else if (kind === 'PLAN') {
      const rows = await db.rehabPlan.findMany({ where, select: { id: true, status: true, version: true, revision: true } });
      for (const r of rows) out.set(r.id, `${r.status}:${r.version}:${r.revision}`);
    } else {
      const rows = await db.consultation.findMany({ where, select: { id: true, status: true, startedAt: true } });
      for (const r of rows) out.set(r.id, `${r.status}:${r.startedAt?.getTime() ?? ''}`);
    }
    return out;
  }

  /** 여러 원본의 지금 상태를 한 번에. 하나라도 볼 수 없으면 null */
  private async states(sources: EvidenceSource[], scope: EvidenceScope, db: Db): Promise<(string | null)[]> {
    const byKind = new Map<SourceKind, Set<string>>();
    for (const s of sources) byKind.set(s.kind, new Set([...(byKind.get(s.kind) ?? []), ...s.ids]));
    const prints = new Map<string, string>();
    for (const [kind, ids] of byKind) for (const [id, print] of await this.fingerprints(kind, [...ids], scope, db)) prints.set(`${kind}:${id}`, print);
    return sources.map((s) => {
      const parts = s.ids.map((id) => prints.get(`${s.kind}:${id}`));
      return parts.every((p) => p !== undefined) ? sha256([s.kind, ...s.ids.map((id, i) => `${id}=${parts[i]}`)].join('|')) : null;
    });
  }

  /** 조회와 같은 스냅샷에서 원본 상태를 읽는다(읽은 내용과 지문이 어긋나지 않게) */
  statesOf(seeds: EvidenceSeed[], scope: EvidenceScope, db: Db): Promise<(string | null)[]> {
    return this.states(seeds.map((s) => s.source), scope, db);
  }

  /** 조회 결과를 등록하고 근거 ID를 붙인다. 실행 행을 잠가 병렬 조회가 같은 번호를 쓰지 않게 한다. */
  async register(tx: Prisma.TransactionClient, scope: EvidenceScope, seeds: EvidenceSeed[], states: (string | null)[]): Promise<AgentEvidence[]> {
    if (!seeds.length) return [];
    const items = seeds.flatMap((seed, i) => {
      const sourceState = states[i];
      // 읽는 사이 볼 수 없게 된 원본은 등록하지 않는다
      if (!sourceState) return [];
      const { source, ...body } = seed;
      const full = { ...EMPTY, ...body, scopeRef: scope.scopeRef };
      const contentHash = hashOf(full);
      return [{ full, source, sourceState, contentHash, dedupeKey: sha256(`${contentHash}:${sourceState}`) }];
    });
    const [run] = await tx.$queryRaw<{ evidence_counter: number }[]>`SELECT evidence_counter FROM agent_runs WHERE id = ${scope.runId}::uuid FOR UPDATE`;
    let counter = run!.evidence_counter;
    const known = await tx.agentEvidenceReference.findMany({ where: { runId: scope.runId, dedupeKey: { in: items.map((i) => i.dedupeKey) } }, select: { dedupeKey: true, evidenceId: true } });
    const ids = new Map(known.map((k) => [k.dedupeKey, k.evidenceId]));
    const fresh: Prisma.AgentEvidenceReferenceCreateManyInput[] = [];
    const out = items.map((i) => {
      let evidenceId = ids.get(i.dedupeKey);
      const evidence = (id: string): AgentEvidence => ({ evidenceId: id, ...i.full, contentHash: i.contentHash });
      if (!evidenceId) {
        counter += 1;
        evidenceId = `E${String(counter).padStart(3, '0')}`;
        ids.set(i.dedupeKey, evidenceId);
        fresh.push({
          runId: scope.runId,
          evidenceId,
          evidenceType: i.full.type,
          sourceId: i.full.sourceId,
          sourceVersion: i.full.sourceVersion,
          dedupeKey: i.dedupeKey,
          contentHash: i.contentHash,
          sourceState: i.sourceState,
          payload: { evidence: evidence(evidenceId), source: i.source } satisfies StoredPayload as unknown as Prisma.InputJsonValue,
          recordedAt: i.full.recordedAt,
        });
      }
      return evidence(evidenceId);
    });
    if (fresh.length) {
      await tx.agentEvidenceReference.createMany({ data: fresh });
      await tx.agentRun.update({ where: { id: scope.runId }, data: { evidenceCounter: counter } });
    }
    return [...new Map(out.map((e) => [e.evidenceId, e])).values()];
  }

  /** 저장된 근거의 지금 상태. 권한·동의는 호출자가 이미 확인한 실행 범위 안에서 원본별로 다시 본다. */
  async resolve(scope: EvidenceScope, evidenceIds: string[], db: Db = this.prisma): Promise<EvidenceState[]> {
    if (!evidenceIds.length) return [];
    const rows = await db.agentEvidenceReference.findMany({ where: { runId: scope.runId, evidenceId: { in: evidenceIds } }, orderBy: { evidenceId: 'asc' } });
    const consents = scope.patientId ? await this.activeConsents(scope.organizationId, scope.patientId, db) : new Set<ConsentType>();
    const stored = rows.map((r) => r.payload as unknown as StoredPayload | null);
    const present = stored.filter((p) => p !== null);
    const states = new Map((await this.states(present.map((p) => p.source), scope, db)).map((s, i) => [present[i]!.evidence.evidenceId, s]));
    return rows.map((row, i) => {
      const p = stored[i];
      const now = states.get(row.evidenceId) ?? null;
      const allowed = p !== null && p !== undefined && CONSENTS[p.source.kind].every((c) => consents.has(c));
      if (!allowed || now === null) return { row, state: 'REVOKED', evidence: null };
      return now === row.sourceState ? { row, state: 'CURRENT', evidence: p.evidence } : { row, state: 'STALE', evidence: null };
    });
  }

  snapshotHash(rows: Pick<AgentEvidenceReference, 'evidenceId' | 'contentHash' | 'sourceState'>[]): string {
    return sha256(rows.map((r) => `${r.evidenceId}:${r.contentHash}:${r.sourceState}`).toSorted().join('\n'));
  }
}
