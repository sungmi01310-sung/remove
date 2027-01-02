import { createHash, randomBytes } from 'node:crypto';
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import {
  LIVE_ENGINE_VERSION,
  LIVE_NAMESPACE,
  type ExerciseDefinitionConfig,
  type LiveAnalysisSnapshot,
  type LiveResultStage,
  type LiveSessionStatus,
  type LiveSessionSummary,
  type LiveSessionView,
  type LiveSocketTicket,
} from '@remove/shared-types';
import { LANDMARK_RESULT_CONSENTS } from '../analysis-results/analysis-result-access.service.js';
import { AiJobsService } from '../ai-jobs/ai-jobs.service.js';
import { CreateAnalysisJobDto } from '../ai-jobs/dto/ai-job.dto.js';
import { AuditService, auditActor } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { PatientAccessPolicy } from '../authorization/patient-access.policy.js';
import { AppException } from '../common/errors/app-exception.js';
import { AuthErrors } from '../common/errors/auth-errors.js';
import { isUniqueViolation } from '../common/errors/domain-errors.js';
import { ClockService } from '../common/time/clock.service.js';
import { AppConfigService } from '../config/app-config.service.js';
import { ConsentPolicy } from '../consents/consent.policy.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { LiveBus } from './live-bus.js';
import { LIVE_STORE } from './live-tokens.js';
import type { LiveStore, TicketClaims } from './live-store.js';

/** 실시간 원격 분석(좌표 전송)에 필요한 동의. 원격 모니터링은 LIVE_THERAPIST_MONITORING을 별도로 확인 */
export const LIVE_REMOTE_CONSENTS = ['CAMERA', 'AI_PROCESSING', 'LIVE_REMOTE_ANALYSIS'] as const;
export const LIVE_MONITOR_CONSENT = 'LIVE_THERAPIST_MONITORING' as const;
const OPEN_STATUSES: LiveSessionStatus[] = ['CREATED', 'ACTIVE'];

export const sha256Hex = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

export interface LiveSessionRow {
  id: string;
  organizationId: string;
  patientId: string;
  motionSessionId: string;
  createdByMembershipId: string;
  status: LiveSessionStatus;
  exerciseType: string;
  analyzedBodySide: string;
  captureView: string;
  analysisDefinitionId: string;
  definitionVersion: string;
  definitionHash: string;
  engineVersion: string;
  sessionGeneration: number;
  therapistMonitoringAllowed: boolean;
  provisionalSummary: Prisma.JsonValue;
  finalAiJobId: string | null;
  startedAt: Date | null;
  endedAt: Date | null;
  expiresAt: Date;
  createdAt: Date;
}

export type LiveRole = 'WRITER' | 'MONITOR';

const liveErr = (code: 'LIVE_ANALYSIS_DISABLED' | 'LIVE_SESSION_NOT_ELIGIBLE' | 'LIVE_SESSION_NOT_ACTIVE' | 'LIVE_STORE_UNAVAILABLE', status: HttpStatus, reason?: string) =>
  new AppException(code, code, status, reason ? [{ field: 'liveSession', reason }] : undefined);

/**
 * 실시간 분석 세션(REST·DB) — 권한은 서버 AuthContext·DB 담당 관계·동의로만 판단한다(Socket Payload 값은 권한 근거가 아님).
 * - 생성: 운동·측면이 지정된 진행 중 POSE_CAPTURE 기록의 생성자(환자 본인 또는 담당 치료사)만. 기존 STEP 08 기록은 그대로 유지(대체하지 않음)
 * - Writer: 기록 생성자만. Monitor: 담당 치료사 + LIVE_THERAPIST_MONITORING 동의(매 구독·재검증 시 확인). ADMIN은 임상 데이터 접근 불가
 * - 종료: 잠정 요약만 저장(프레임 없음). 확정 분석은 담당 치료사가 기존 STEP 10 MOTION_ANALYSIS 작업으로 요청(멱등)
 */
@Injectable()
export class LiveSessionsService {
  private readonly logger = new Logger('LiveSessions');

  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PatientAccessPolicy,
    private readonly consents: ConsentPolicy,
    private readonly audit: AuditService,
    private readonly clock: ClockService,
    private readonly config: AppConfigService,
    private readonly aiJobs: AiJobsService,
    private readonly bus: LiveBus,
    @Inject(LIVE_STORE) private readonly store: LiveStore,
  ) {}

  private assertEnabled() {
    if (!this.config.liveAnalysisEnabled) throw liveErr('LIVE_ANALYSIS_DISABLED', HttpStatus.SERVICE_UNAVAILABLE);
  }

  // ── Socket Ticket ─────────────────────────────────────────────────────────

  /** 일회용 Ticket(32 byte 난수, base64url). 저장소에는 SHA-256 해시만 키로 둔다. 응답 외에는 어디에도 기록하지 않는다 */
  async issueTicket(ctx: AuthContext): Promise<LiveSocketTicket> {
    this.assertEnabled();
    if (ctx.role === 'ADMIN') throw AuthErrors.roleForbidden();
    const ticket = randomBytes(32).toString('base64url');
    const claims: TicketClaims = { userId: ctx.userId, authSessionId: ctx.sessionId, membershipId: ctx.membershipId, organizationId: ctx.organizationId, role: ctx.role, issuedAt: Date.now() };
    try {
      await this.store.putTicket(sha256Hex(ticket), claims, this.config.liveSocketTicketTtlMs);
    } catch {
      throw liveErr('LIVE_STORE_UNAVAILABLE', HttpStatus.SERVICE_UNAVAILABLE);
    }
    return { ticket, expiresInMs: this.config.liveSocketTicketTtlMs, namespace: LIVE_NAMESPACE, transports: ['websocket'] };
  }

  // ── 세션 ─────────────────────────────────────────────────────────────────

  async create(ctx: AuthContext, motionSessionId: string, requestId?: string): Promise<LiveSessionView> {
    this.assertEnabled();
    const ms = await this.prisma.motionSession.findFirst({
      where: { id: motionSessionId, organizationId: ctx.organizationId, sessionKind: 'POSE_CAPTURE' },
      select: { id: true, patientId: true, status: true, requestedByMembershipId: true, exerciseTemplateId: true, analyzedBodySide: true, captureView: true, expiresAt: true },
    });
    // 다른 사람의 기록은 존재 여부를 드러내지 않는다
    if (!ms || ms.requestedByMembershipId !== ctx.membershipId) throw AuthErrors.notFound();
    await this.policy.resolve(ctx, ms.patientId, ctx.role === 'PATIENT' ? 'WRITE_OWN_RECORDS' : 'WRITE_CLINICAL', requestId);

    const existing = await this.prisma.liveAnalysisSession.findUnique({ where: { organizationId_motionSessionId: { organizationId: ctx.organizationId, motionSessionId } } });
    if (existing) {
      if (existing.createdByMembershipId !== ctx.membershipId) throw AuthErrors.notFound();
      return this.view(existing as LiveSessionRow);
    }
    if (ms.status !== 'CREATED' && ms.status !== 'IN_PROGRESS') throw liveErr('LIVE_SESSION_NOT_ELIGIBLE', HttpStatus.UNPROCESSABLE_ENTITY, 'RECORDING_NOT_IN_PROGRESS');
    if (!ms.exerciseTemplateId || (ms.analyzedBodySide !== 'LEFT' && ms.analyzedBodySide !== 'RIGHT')) throw liveErr('LIVE_SESSION_NOT_ELIGIBLE', HttpStatus.UNPROCESSABLE_ENTITY, 'EXERCISE_AND_SIDE_REQUIRED');
    if (!ms.captureView || ms.captureView === 'UNKNOWN') throw liveErr('LIVE_SESSION_NOT_ELIGIBLE', HttpStatus.UNPROCESSABLE_ENTITY, 'CAPTURE_VIEW_UNKNOWN');
    await this.consents.assertActive(ctx.organizationId, ms.patientId, [...LIVE_REMOTE_CONSENTS]);

    const def = await this.prisma.exerciseAnalysisDefinition.findFirst({
      where: { organizationId: ctx.organizationId, exerciseTemplateId: ms.exerciseTemplateId, retiredAt: null },
      select: { id: true, exerciseType: true, definitionVersion: true, configurationHash: true, config: true },
    });
    if (!def) throw liveErr('LIVE_SESSION_NOT_ELIGIBLE', HttpStatus.UNPROCESSABLE_ENTITY, 'NO_ACTIVE_DEFINITION');
    const cfg = def.config as unknown as ExerciseDefinitionConfig;
    if (!cfg.supportedSides?.includes(ms.analyzedBodySide) || !(cfg.supportedCaptureViews?.[ms.analyzedBodySide] as readonly string[] | undefined)?.includes(ms.captureView)) {
      throw liveErr('LIVE_SESSION_NOT_ELIGIBLE', HttpStatus.UNPROCESSABLE_ENTITY, 'SIDE_OR_VIEW_NOT_SUPPORTED');
    }
    const monitoring = await this.consents.hasActive(ctx.organizationId, ms.patientId, LIVE_MONITOR_CONSENT);
    const now = this.clock.now();
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const created = await tx.liveAnalysisSession.create({
          data: {
            organizationId: ctx.organizationId,
            patientId: ms.patientId,
            motionSessionId: ms.id,
            createdByMembershipId: ctx.membershipId,
            exerciseType: def.exerciseType,
            analyzedBodySide: ms.analyzedBodySide!,
            captureView: ms.captureView!,
            analysisDefinitionId: def.id,
            definitionVersion: def.definitionVersion,
            definitionHash: def.configurationHash,
            engineVersion: LIVE_ENGINE_VERSION,
            therapistMonitoringAllowed: monitoring,
            expiresAt: new Date(now.getTime() + this.config.liveSessionMaxMs),
          },
        });
        await tx.liveSessionEvent.create({ data: { organizationId: ctx.organizationId, liveSessionId: created.id, eventType: 'SESSION_CREATED', sessionGeneration: 1, actorMembershipId: ctx.membershipId, metadata: { therapistMonitoringAllowed: monitoring } } });
        await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'LIVE_SESSION_STARTED', resourceType: 'LiveAnalysisSession', resourceId: created.id, metadata: { motionSessionId: ms.id, exerciseType: def.exerciseType, role: ctx.role } });
        return created;
      });
      return this.view(row as LiveSessionRow);
    } catch (e) {
      if (isUniqueViolation(e)) {
        const again = await this.prisma.liveAnalysisSession.findUnique({ where: { organizationId_motionSessionId: { organizationId: ctx.organizationId, motionSessionId } } });
        if (again && again.createdByMembershipId === ctx.membershipId) return this.view(again as LiveSessionRow);
      }
      throw e;
    }
  }

  async findRow(organizationId: string, id: string): Promise<LiveSessionRow | null> {
    return (await this.prisma.liveAnalysisSession.findFirst({ where: { id, organizationId } })) as LiveSessionRow | null;
  }

  /**
   * 접근 역할 결정(매번 DB 기준). WRITER = 기록 생성자(환자 본인 또는 담당 치료사, 현재도 권한 유지).
   * MONITOR = 담당 치료사(기록 생성자 아님) + 모니터링 동의. 그 외(다른 환자·비담당 치료사·ADMIN·다른 기관) = null
   */
  async accessRole(ctx: AuthContext, row: LiveSessionRow): Promise<LiveRole | null> {
    if (row.organizationId !== ctx.organizationId || ctx.role === 'ADMIN') return null;
    if (row.createdByMembershipId === ctx.membershipId) {
      const ok = await this.policy.can(ctx, row.patientId, ctx.role === 'PATIENT' ? 'WRITE_OWN_RECORDS' : 'WRITE_CLINICAL');
      return ok ? 'WRITER' : null;
    }
    if (ctx.role !== 'THERAPIST') return null;
    if (!(await this.policy.can(ctx, row.patientId, 'VIEW_CLINICAL'))) return null;
    return (await this.consents.hasActive(row.organizationId, row.patientId, LIVE_MONITOR_CONSENT)) ? 'MONITOR' : null;
  }

  /** 접근 불가 사유(담당 치료사에게만 동의 부족을 알린다 — 그 외는 존재 여부 비공개) */
  async denyReason(ctx: AuthContext, row: LiveSessionRow): Promise<'LIVE_MONITORING_CONSENT_REQUIRED' | 'ASSIGNMENT_ENDED' | 'NOT_FOUND'> {
    if (row.organizationId !== ctx.organizationId || ctx.role !== 'THERAPIST' || row.createdByMembershipId === ctx.membershipId) return 'NOT_FOUND';
    return (await this.policy.can(ctx, row.patientId, 'VIEW_CLINICAL')) ? 'LIVE_MONITORING_CONSENT_REQUIRED' : 'ASSIGNMENT_ENDED';
  }

  /** Writer가 좌표를 보내도 되는지(원격 분석 동의 유지) */
  async writerConsentsActive(row: LiveSessionRow): Promise<boolean> {
    return this.consents.allActive(row.organizationId, row.patientId, LIVE_REMOTE_CONSENTS);
  }

  async get(ctx: AuthContext, id: string, requestId?: string): Promise<LiveSessionView> {
    const row = await this.loadAccessible(ctx, id, requestId);
    return this.view(row.row);
  }

  private async loadAccessible(ctx: AuthContext, id: string, requestId?: string): Promise<{ row: LiveSessionRow; role: LiveRole }> {
    const row = await this.findRow(ctx.organizationId, id);
    const role = row ? await this.accessRole(ctx, row) : null;
    if (!row || !role) {
      await this.policy.deny(ctx, id, 'LIVE_SESSION_ACCESS', requestId, 'LiveAnalysisSession');
      throw AuthErrors.notFound();
    }
    return { row, role };
  }

  /** 담당 치료사: 환자의 진행 중 실시간 세션(모니터링 진입용). 없거나 모니터링 동의가 없으면 null */
  async activeForPatient(ctx: AuthContext, patientId: string, requestId?: string): Promise<LiveSessionView | null> {
    await this.policy.resolve(ctx, patientId, 'VIEW_CLINICAL', requestId);
    const row = (await this.prisma.liveAnalysisSession.findFirst({
      where: { organizationId: ctx.organizationId, patientId, status: { in: OPEN_STATUSES }, expiresAt: { gt: this.clock.now() } },
      orderBy: { createdAt: 'desc' },
    })) as LiveSessionRow | null;
    if (!row) return null;
    return (await this.accessRole(ctx, row)) ? this.view(row) : null;
  }

  async getSnapshot(liveSessionId: string): Promise<LiveAnalysisSnapshot | null> {
    try {
      const s = await this.store.getSnapshot(liveSessionId);
      return s ? (JSON.parse(s) as LiveAnalysisSnapshot) : null;
    } catch {
      return null;
    }
  }

  /**
   * 기록 종료(멱등). 잠정 요약을 저장하고 모든 인스턴스에 세션 종료를 알린다.
   * requestFinalAnalysis=true면 담당 치료사에 한해 STEP 10 확정 분석을 요청한다(기록이 COMPLETED여야 — 실패해도 종료는 유지)
   */
  async stop(ctx: AuthContext, id: string, requestFinalAnalysis: boolean, requestId: string): Promise<LiveSessionSummary> {
    const { row } = await this.loadAccessible(ctx, id, requestId);
    if (OPEN_STATUSES.includes(row.status)) {
      const snap = await this.getSnapshot(row.id);
      const now = this.clock.now();
      const changed = await this.prisma.$transaction(async (tx) => {
        const r = await tx.liveAnalysisSession.updateMany({
          where: { id: row.id, organizationId: row.organizationId, status: { in: OPEN_STATUSES } },
          data: { status: 'COMPLETED', endedAt: now, provisionalSummary: this.summaryFromSnapshot(snap) as Prisma.InputJsonValue },
        });
        if (r.count === 0) return false;
        await tx.liveSessionEvent.create({ data: { organizationId: row.organizationId, liveSessionId: row.id, eventType: 'SESSION_STOPPED', sessionGeneration: Math.max(1, snap?.sessionGeneration ?? row.sessionGeneration), actorMembershipId: ctx.membershipId, metadata: { by: ctx.role } } });
        await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'LIVE_SESSION_STOPPED', resourceType: 'LiveAnalysisSession', resourceId: row.id, metadata: { role: ctx.role } });
        return true;
      });
      if (changed) this.bus.publish({ kind: 'LIVE_SESSION_ENDED', liveSessionId: row.id, status: 'COMPLETED' });
    }
    if (requestFinalAnalysis) await this.requestFinalAnalysis(ctx, id, requestId).catch(() => undefined);
    return this.summary(ctx, id, requestId);
  }

  /** 확정 분석(STEP 10 MOTION_ANALYSIS) — 담당 치료사만, 같은 세션은 같은 작업(기존 작업 서비스의 멱등 규칙) */
  async requestFinalAnalysis(ctx: AuthContext, id: string, requestId: string): Promise<{ aiJobId: string; replayed: boolean }> {
    if (ctx.role !== 'THERAPIST') throw AuthErrors.roleForbidden();
    // 확정 분석은 STEP 10 경로: 실시간 확인 동의(F)가 아니라 담당 관계(WRITE_CLINICAL)·분석 동의로 판단(기존 작업 서비스가 다시 확인)
    const row = await this.findRow(ctx.organizationId, id);
    if (!row) {
      await this.policy.deny(ctx, id, 'LIVE_FINAL_ANALYSIS', requestId, 'LiveAnalysisSession');
      throw AuthErrors.notFound();
    }
    await this.policy.resolve(ctx, row.patientId, 'WRITE_CLINICAL', requestId);
    if (OPEN_STATUSES.includes(row.status)) throw liveErr('LIVE_SESSION_NOT_ACTIVE', HttpStatus.CONFLICT, 'STOP_BEFORE_FINAL_ANALYSIS');
    const accepted = await this.aiJobs.createPatientJob(ctx, Object.assign(new CreateAnalysisJobDto(), { analysisType: 'MOTION_ANALYSIS' as const, patientId: row.patientId, motionSessionId: row.motionSessionId }), `live-final-${row.id}`, requestId);
    if (row.finalAiJobId !== accepted.job.id) {
      await this.prisma.$transaction(async (tx) => {
        await tx.liveAnalysisSession.update({ where: { id: row.id }, data: { finalAiJobId: accepted.job.id } });
        await tx.liveSessionEvent.create({ data: { organizationId: row.organizationId, liveSessionId: row.id, eventType: 'FINAL_ANALYSIS_REQUESTED', sessionGeneration: row.sessionGeneration, actorMembershipId: ctx.membershipId, metadata: { replayed: accepted.replayed } } });
        await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'LIVE_FINAL_ANALYSIS_REQUESTED', resourceType: 'LiveAnalysisSession', resourceId: row.id, metadata: { aiJobId: accepted.job.id } });
      });
    }
    return { aiJobId: accepted.job.id, replayed: accepted.replayed };
  }

  /** 잠정 결과와 확정 결과를 분리해 보여 준다(서로 덮어쓰지 않음). 환자는 공개된 확정 결과만.
   * 동의도 다시 확인한다: 확정 값은 분석 결과 동의, 잠정 값은 AI 처리 동의(실시간 측정은 좌표를 저장하지 않는다) */
  async summary(ctx: AuthContext, id: string, requestId?: string): Promise<LiveSessionSummary> {
    const { row: fresh } = await this.loadAccessible(ctx, id, requestId);
    const prov = (fresh.provisionalSummary as Record<string, unknown> | null) ?? this.summaryFromSnapshot(await this.getSnapshot(id));
    const final: LiveSessionSummary['final'] = { stage: 'PROVISIONAL', aiJobId: fresh.finalAiJobId, aiJobStatus: null, analysisResultId: null, repetitionCount: null, minAngle: null, maxAngle: null, qualityStatus: null, algorithmVersion: null };
    const provisionalVisible = await this.consents.hasActive(fresh.organizationId, fresh.patientId, 'AI_PROCESSING');
    const notes: string[] = [];
    if (OPEN_STATUSES.includes(fresh.status)) final.stage = 'PROVISIONAL';
    if (fresh.finalAiJobId) {
      const job = await this.prisma.aIJob.findFirst({ where: { id: fresh.finalAiJobId, organizationId: fresh.organizationId }, select: { status: true } });
      final.aiJobStatus = job?.status ?? null;
      final.stage = 'FINAL_ANALYSIS_PENDING';
      const r = await this.prisma.analysisResult.findFirst({
        where: { aiJobId: fresh.finalAiJobId, organizationId: fresh.organizationId },
        select: { id: true, details: true, qualityStatus: true, algorithmVersion: true, reviews: { select: { decision: true }, orderBy: { createdAt: 'asc' } }, publication: { select: { id: true } } },
      });
      if (r) {
        const stage: LiveResultStage = r.publication ? 'PUBLISHED' : r.reviews.length ? 'THERAPIST_REVIEWED' : 'FINAL_ANALYSIS_COMPLETED';
        const visible = ctx.role !== 'PATIENT' || stage === 'PUBLISHED';
        final.stage = stage;
        if (visible && !(await this.consents.allActive(fresh.organizationId, fresh.patientId, LANDMARK_RESULT_CONSENTS))) {
          notes.push('FINAL_CONSENT_REQUIRED');
        } else if (visible) {
          const d = (r.details ?? {}) as { repetitionSummary?: { repetitionCount?: number | null }; movementRangeSummary?: { smoothed?: { observedAngleRange?: { min?: number | null; max?: number | null } } } };
          final.analysisResultId = r.id;
          final.repetitionCount = d.repetitionSummary?.repetitionCount ?? null;
          final.minAngle = d.movementRangeSummary?.smoothed?.observedAngleRange?.min ?? null;
          final.maxAngle = d.movementRangeSummary?.smoothed?.observedAngleRange?.max ?? null;
          final.qualityStatus = r.qualityStatus;
          final.algorithmVersion = r.algorithmVersion;
          if (final.repetitionCount !== null && typeof prov.repetitionCount === 'number' && final.repetitionCount !== prov.repetitionCount) {
            notes.push('PROVISIONAL_AND_FINAL_COUNT_DIFFER');
          }
        } else {
          notes.push('FINAL_RESULT_NOT_PUBLISHED');
        }
      }
    }
    return {
      ...this.view(fresh),
      provisional: {
        repetitionCount: provisionalVisible ? Number(prov.repetitionCount ?? 0) : null,
        minAngle: provisionalVisible ? ((prov.minAngle as number | null) ?? null) : null,
        maxAngle: provisionalVisible ? ((prov.maxAngle as number | null) ?? null) : null,
        observedFrameCount: Number(prov.observedFrameCount ?? 0),
        acceptedFrameCount: Number(prov.acceptedFrameCount ?? 0),
        droppedFrameCount: Number(prov.droppedFrameCount ?? 0),
        duplicateBatchCount: Number(prov.duplicateBatchCount ?? 0),
        missingSequenceCount: Number(prov.missingSequenceCount ?? 0),
      },
      final,
      differenceNotes: notes,
    };
  }

  /** Gateway가 Writer 교체를 DB에 반영(Writer 교체 시에만 — 프레임마다 쓰지 않음) */
  async recordWriterChange(row: LiveSessionRow, actorMembershipId: string, generation: number, takeover: boolean): Promise<void> {
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      await tx.liveAnalysisSession.updateMany({
        where: { id: row.id, organizationId: row.organizationId, status: { in: OPEN_STATUSES }, sessionGeneration: { lt: generation } },
        data: { sessionGeneration: generation, status: 'ACTIVE', startedAt: row.startedAt ?? now, lastActivityAt: now },
      });
      await tx.liveSessionEvent.create({ data: { organizationId: row.organizationId, liveSessionId: row.id, eventType: generation === 1 ? 'WRITER_ACQUIRED' : 'WRITER_CHANGED', sessionGeneration: generation, actorMembershipId, metadata: { takeover } } });
    });
  }

  async recordEvent(row: Pick<LiveSessionRow, 'id' | 'organizationId'>, eventType: string, generation: number, actorMembershipId: string | null, metadata?: Record<string, unknown>): Promise<void> {
    try {
      await this.prisma.liveSessionEvent.create({ data: { organizationId: row.organizationId, liveSessionId: row.id, eventType, sessionGeneration: Math.max(1, generation), actorMembershipId, metadata: (metadata ?? undefined) as Prisma.InputJsonValue | undefined } });
    } catch (error) {
      this.logger.warn({ message: 'live_event_write_failed', eventType, error: error instanceof Error ? error.name : 'unknown' });
    }
  }

  async auditMonitorJoin(ctx: AuthContext, liveSessionId: string): Promise<void> {
    await this.audit.record({ ...auditActor(ctx), action: 'LIVE_MONITORING_JOINED', resourceType: 'LiveAnalysisSession', resourceId: liveSessionId, metadata: { role: ctx.role } });
  }

  async auditRevoked(claims: { userId: string; membershipId: string; organizationId: string }, liveSessionId: string | null, reason: string): Promise<void> {
    await this.audit.record({ action: 'LIVE_ACCESS_REVOKED', actorUserId: claims.userId, actorMembershipId: claims.membershipId, organizationId: claims.organizationId, resourceType: 'LiveAnalysisSession', resourceId: liveSessionId ?? undefined, metadata: { reason } });
  }

  /** 만료 처리(동의 철회로 끊긴 경우 CONSENT_REVOKED) */
  async markEnded(row: LiveSessionRow, status: 'EXPIRED' | 'CONSENT_REVOKED', snap: LiveAnalysisSnapshot | null): Promise<boolean> {
    const r = await this.prisma.liveAnalysisSession.updateMany({
      where: { id: row.id, organizationId: row.organizationId, status: { in: OPEN_STATUSES } },
      data: { status, endedAt: this.clock.now(), failureReason: status, provisionalSummary: this.summaryFromSnapshot(snap) as Prisma.InputJsonValue },
    });
    if (r.count > 0) {
      await this.recordEvent(row, status === 'EXPIRED' ? 'SESSION_EXPIRED' : 'CONSENT_REVOKED', snap?.sessionGeneration ?? row.sessionGeneration, null);
      this.bus.publish({ kind: 'LIVE_SESSION_ENDED', liveSessionId: row.id, status });
      return true;
    }
    return false;
  }

  async touch(row: Pick<LiveSessionRow, 'id' | 'organizationId'>): Promise<void> {
    await this.prisma.liveAnalysisSession.updateMany({ where: { id: row.id, organizationId: row.organizationId }, data: { lastActivityAt: this.clock.now() } }).catch(() => undefined);
  }

  summaryFromSnapshot(s: LiveAnalysisSnapshot | null): Record<string, unknown> {
    return {
      engineVersion: LIVE_ENGINE_VERSION,
      repetitionCount: s?.provisionalRepetitionCount ?? 0,
      minAngle: s?.observedMovementRange.minAngle ?? null,
      maxAngle: s?.observedMovementRange.maxAngle ?? null,
      observedFrameCount: s?.observedFrameCount ?? 0,
      acceptedFrameCount: s?.acceptedFrameCount ?? 0,
      droppedFrameCount: s?.droppedFrameCount ?? 0,
      duplicateBatchCount: s?.duplicateBatchCount ?? 0,
      missingSequenceCount: s?.missingSequenceCount ?? 0,
      lastQualityStatus: s?.latestQuality.status ?? null,
      sessionGeneration: s?.sessionGeneration ?? null,
      provisional: true,
    };
  }

  view(r: LiveSessionRow): LiveSessionView {
    return {
      id: r.id,
      motionSessionId: r.motionSessionId,
      patientId: r.patientId,
      status: r.status,
      exerciseType: r.exerciseType,
      analyzedBodySide: r.analyzedBodySide as 'LEFT' | 'RIGHT',
      captureView: r.captureView,
      definitionVersion: r.definitionVersion,
      engineVersion: r.engineVersion,
      sessionGeneration: r.sessionGeneration,
      therapistMonitoringAllowed: r.therapistMonitoringAllowed,
      startedAt: r.startedAt?.toISOString() ?? null,
      endedAt: r.endedAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
    };
  }

  /** 엔진 설정 원문(불변 정의 버전) */
  async definitionConfig(row: LiveSessionRow): Promise<ExerciseDefinitionConfig> {
    const def = await this.prisma.exerciseAnalysisDefinition.findFirstOrThrow({ where: { id: row.analysisDefinitionId, organizationId: row.organizationId }, select: { config: true } });
    return def.config as unknown as ExerciseDefinitionConfig;
  }
}
