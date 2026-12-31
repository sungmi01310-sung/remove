import { Injectable, Optional } from '@nestjs/common';
import { CONSENT_TYPES, type ConsentType, type ConsentView } from '@remove/shared-types';
import { AuditService, auditActor } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { PatientAccessPolicy } from '../authorization/patient-access.policy.js';
import { AuthErrors } from '../common/errors/auth-errors.js';
import { isUniqueViolation } from '../common/errors/domain-errors.js';
import { ClockService } from '../common/time/clock.service.js';
import { PrismaService } from '../database/prisma.service.js';
import { POSE_RECORDING_CONSENTS, PoseSessionsService } from '../pose-sessions/pose-sessions.service.js';
import { cancelAgentRuns } from '../agent/agent-cancel.js';
import { AGENT_CONSENT_TYPES } from '../agent/agent.constants.js';
import { cancelTranscriptionJobs } from '../consultations/transcription-jobs.js';

const AUDIO_CONSENTS = ['AUDIO_RECORDING', 'AUDIO_TRANSCRIPTION_PROCESSING', 'AUDIO_STORAGE', 'CONSULTATION_TRANSCRIPT_STORAGE'] as const;
import { LiveBus } from '../live-analysis/live-bus.js';

/** 동의 이력: 철회는 같은 행 REVOKED(grantedAt 보존, 트리거로 되돌림 금지), 재동의는 새 행. */
@Injectable()
export class ConsentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PatientAccessPolicy,
    private readonly audit: AuditService,
    private readonly clock: ClockService,
    private readonly poseSessions: PoseSessionsService,
    @Optional() private readonly liveBus?: LiveBus,
  ) {}

  async status(ctx: AuthContext, patientId: string): Promise<ConsentView[]> {
    const rows = await this.prisma.consent.findMany({
      where: { organizationId: ctx.organizationId, patientId },
      orderBy: [{ grantedAt: 'desc' }, { id: 'desc' }],
      select: { consentType: true, status: true, policyVersion: true, grantedAt: true, revokedAt: true },
    });
    return CONSENT_TYPES.map((t) => {
      // 유효한(GRANTED) 행이 있으면 그 행 — ConsentPolicy.hasActive와 같은 판단. 같은 시각 이력(고정 시각 테스트 등)에서도 철회 행을 고르지 않는다
      const latest = rows.find((r) => r.consentType === t && r.status === 'GRANTED') ?? rows.find((r) => r.consentType === t);
      return latest
        ? { consentType: t, status: latest.status, policyVersion: latest.policyVersion, grantedAt: latest.grantedAt.toISOString(), revokedAt: latest.revokedAt?.toISOString() ?? null }
        : { consentType: t, status: 'NONE', policyVersion: null, grantedAt: null, revokedAt: null };
    });
  }

  async mine(ctx: AuthContext) {
    if (!ctx.patientId) throw AuthErrors.notFound();
    return this.status(ctx, ctx.patientId);
  }

  async forPatient(ctx: AuthContext, patientId: string, requestId?: string) {
    await this.policy.assert(ctx, patientId, 'VIEW_CLINICAL', requestId);
    return this.status(ctx, patientId);
  }

  async grant(ctx: AuthContext, type: ConsentType, policyVersion: string, requestId?: string) {
    if (!ctx.patientId) throw AuthErrors.roleForbidden();
    const patientId = ctx.patientId;
    try {
      await this.prisma.$transaction(async (tx) => {
        await this.policy.lockForWrite(tx, ctx, patientId, 'WRITE_OWN_RECORDS');
        const active = await tx.consent.findFirst({ where: { patientId, consentType: type, status: 'GRANTED' }, select: { id: true } });
        if (active) return;
        const c = await tx.consent.create({ data: { organizationId: ctx.organizationId, patientId, consentType: type, policyVersion, grantedAt: this.clock.now() }, select: { id: true } });
        await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'CONSENT_CHANGED', resourceType: 'Consent', resourceId: c.id, metadata: { consentType: type, change: 'GRANTED', policyVersion } });
      });
    } catch (e) {
      if (!isUniqueViolation(e)) throw e; // 동시 동의: 이미 GRANTED
    }
    return this.status(ctx, patientId);
  }

  async revoke(ctx: AuthContext, type: ConsentType, requestId?: string) {
    if (!ctx.patientId) throw AuthErrors.roleForbidden();
    const patientId = ctx.patientId;
    await this.prisma.$transaction(async (tx) => {
      await this.policy.lockForWrite(tx, ctx, patientId, 'WRITE_OWN_RECORDS');
      const active = await tx.consent.findFirst({ where: { patientId, consentType: type, status: 'GRANTED' }, select: { id: true } });
      if (!active) return;
      await tx.consent.update({ where: { id: active.id }, data: { status: 'REVOKED', revokedAt: this.clock.now() } });
      await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'CONSENT_CHANGED', resourceType: 'Consent', resourceId: active.id, metadata: { consentType: type, change: 'REVOKED' } });
      // STEP 08: 좌표 기록에 필요한 동의가 철회되면 진행 중 기록을 즉시 중단(이후 배치는 거부)
      if ((POSE_RECORDING_CONSENTS as readonly string[]).includes(type)) await this.poseSessions.cancelActiveForConsentRevocation(tx, ctx.organizationId, patientId);
      // STEP 17: Copilot이 쓰는 동의가 철회되면 진행 중·검토 대기 실행을 끝낸다(이미 읽은 근거로 이어서 하지 않는다)
      if (AGENT_CONSENT_TYPES.includes(type)) await cancelAgentRuns(tx, { thread: { organizationId: ctx.organizationId, patientId } }, 'AGENT_CONSENT_REVOKED');
      // STEP 14: 음성 동의 철회 → 진행 중 전사 취소(늦게 온 결과는 저장 직전 재검증·Fencing으로 버림). AUDIO_STORAGE 철회는 원본 음성 삭제 예약
      if ((AUDIO_CONSENTS as readonly string[]).includes(type)) {
        await cancelTranscriptionJobs(tx as unknown as PrismaService, { organizationId: ctx.organizationId, patientId });
        if (type === 'AUDIO_STORAGE') {
          await tx.consultationRecording.updateMany({ where: { organizationId: ctx.organizationId, patientId, audioDeletedAt: null, deletionRequestedAt: null }, data: { deletionRequestedAt: this.clock.now() } });
        }
      }
    });
    // STEP 13: 실시간 분석·모니터링 Socket은 커밋 후 다시 검증(철회된 동의로 계속 전송·구독하지 못하게)
    this.liveBus?.publish({ kind: 'PATIENT_ACCESS_CHANGED', organizationId: ctx.organizationId, patientId, reason: 'CONSENT_REVOKED' });
    return this.status(ctx, patientId);
  }
}
