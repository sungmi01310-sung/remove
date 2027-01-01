import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import type { AuditAction, ConsentType } from '@remove/shared-types';
import { AuditService, auditActor } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { PatientAccessPolicy } from '../authorization/patient-access.policy.js';
import type { AppException } from '../common/errors/app-exception.js';
import { AuthErrors } from '../common/errors/auth-errors.js';
import { isUniqueViolation } from '../common/errors/domain-errors.js';
import { ConsentPolicy } from '../consents/consent.policy.js';
import { PrismaService } from '../database/prisma.service.js';
import { readStream } from '../storage/read-stream.js';
import { StorageService } from '../storage/storage.service.js';

const MAX_TIME_SERIES_BYTES = 64 * 1024 * 1024;

/** 좌표 기반 분석 결과의 조회·검토·공개 시점에 다시 확인하는 동의 */
export const LANDMARK_RESULT_CONSENTS: ConsentType[] = ['AI_PROCESSING', 'LANDMARK_DATA_STORAGE'];

/** 분석 종류마다 다른 부분(감사 이름·동의·오류) */
export interface ResultKind {
  /** 거부 감사 로그의 대상 이름: VIEW_·REVIEW_·PUBLISH_ 뒤에 붙는다 */
  name: string;
  consents: ConsentType[];
  reviewedAction: AuditAction;
  publishedAction: AuditAction;
  reviewRequired: () => AppException;
}

interface ResultRow {
  id: string;
  patientId: string;
  publication: object | null;
}

interface TimeSeriesRow {
  id: string;
  aiJobId: string;
  motionSessionId: string | null;
  timeSeriesObjectKey: string | null;
  timeSeriesSha256: string | null;
  timeSeriesSizeBytes: number | null;
}

/**
 * 자세·운동·운동 종류·보행 결과가 함께 쓰는 접근 확인·검토·공개·시계열 읽기.
 * - 치료사: 활성 담당 환자만. 환자: 본인 결과 중 공개된 것만.
 * - 거부·없음·미공개·동의 철회는 구분하지 않고 404이며 감사 로그에 남긴다.
 * - 결과 행은 바꾸지 않는다. 검토·공개는 이력만 추가한다.
 */
@Injectable()
export class AnalysisResultAccess {
  private readonly logger = new Logger('AnalysisResultAccess');

  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PatientAccessPolicy,
    private readonly consents: ConsentPolicy,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
  ) {}

  async consentsActive(ctx: AuthContext, patientId: string, kind: ResultKind): Promise<boolean> {
    try {
      await this.consents.assertActive(ctx.organizationId, patientId, kind.consents);
      return true;
    } catch {
      return false;
    }
  }

  async assertViewable<R extends ResultRow>(ctx: AuthContext, id: string, r: R | null, kind: ResultKind, requestId?: string): Promise<R> {
    let ok = false;
    if (r && ctx.role === 'THERAPIST') ok = await this.policy.can(ctx, r.patientId, 'VIEW_CLINICAL');
    else if (r && ctx.role === 'PATIENT') ok = r.patientId === ctx.patientId && Boolean(r.publication);
    if (!r || !ok || !(await this.consentsActive(ctx, r.patientId, kind))) return this.deny(ctx, id, `VIEW_${kind.name}`, requestId);
    return r;
  }

  /** 치료사의 검토·확인 전 확인. 담당 여부는 쓰기 트랜잭션의 lockForWrite가 확인한다 */
  async assertReviewable<R extends ResultRow>(ctx: AuthContext, id: string, r: R | null, kind: ResultKind, requestId?: string, action = `REVIEW_${kind.name}`): Promise<R> {
    if (!r || ctx.role !== 'THERAPIST' || !(await this.consentsActive(ctx, r.patientId, kind))) return this.deny(ctx, id, action, requestId);
    return r;
  }

  async review(ctx: AuthContext, id: string, row: ResultRow | null, kind: ResultKind, decision: 'REVIEWED' | 'REJECTED', note: string | null, requestId?: string): Promise<void> {
    const r = await this.assertReviewable(ctx, id, row, kind, requestId);
    await this.prisma.$transaction(async (tx) => {
      await this.policy.lockForWrite(tx, ctx, r.patientId, 'WRITE_CLINICAL');
      await tx.analysisResultReview.create({ data: { organizationId: ctx.organizationId, analysisResultId: r.id, reviewerMembershipId: ctx.membershipId, decision, note } });
      await this.audit.write(tx, { ...auditActor(ctx, requestId), action: kind.reviewedAction, resourceType: 'AnalysisResult', resourceId: r.id, metadata: { decision, hasNote: Boolean(note) } });
    });
  }

  /** 마지막 검토가 REVIEWED인 결과만 공개한다. 이미 공개된 결과는 그대로 둔다(멱등) */
  async publish(ctx: AuthContext, id: string, r: ResultRow | null, kind: ResultKind, requestId?: string): Promise<void> {
    if (!r || ctx.role !== 'THERAPIST') return this.deny(ctx, id, `PUBLISH_${kind.name}`, requestId);
    if (r.publication) {
      // 재요청에도 결과를 돌려주므로 담당 여부·동의를 조회와 똑같이 확인한다
      await this.assertViewable(ctx, id, r, kind, requestId);
      return;
    }
    try {
      await this.prisma.$transaction(async (tx) => {
        await this.policy.lockForWrite(tx, ctx, r.patientId, 'WRITE_CLINICAL');
        // 공개 시점 동의 재확인(같은 트랜잭션)
        await this.consents.assertActive(ctx.organizationId, r.patientId, kind.consents, tx);
        const latest = await tx.analysisResultReview.findFirst({ where: { analysisResultId: r.id }, orderBy: { createdAt: 'desc' }, select: { decision: true } });
        if (latest?.decision !== 'REVIEWED') throw kind.reviewRequired();
        await tx.analysisResultPublication.create({ data: { organizationId: ctx.organizationId, analysisResultId: r.id, publishedByMembershipId: ctx.membershipId } });
        await this.audit.write(tx, { ...auditActor(ctx, requestId), action: kind.publishedAction, resourceType: 'AnalysisResult', resourceId: r.id });
      });
    } catch (e) {
      if (!isUniqueViolation(e)) throw e; // 동시 공개: 먼저 커밋된 공개 유지
    }
  }

  /** 저장소의 시계열을 저장 시 기록한 크기·SHA-256·작업·세션과 대조한 뒤 반환한다(다르면 반환하지 않음) */
  async readTimeSeries<T>(r: TimeSeriesRow, unavailable: () => AppException): Promise<T> {
    if (!r.timeSeriesObjectKey || !r.timeSeriesSha256 || !this.storage.configured) throw unavailable();
    let data: Buffer;
    try {
      data = await readStream((await this.storage.getStream(r.timeSeriesObjectKey)).body, MAX_TIME_SERIES_BYTES);
    } catch {
      throw unavailable();
    }
    if (data.length !== r.timeSeriesSizeBytes || createHash('sha256').update(data).digest('hex') !== r.timeSeriesSha256) {
      this.logger.error({ message: 'time_series_integrity_failed', event: 'ARTIFACT_CHECKSUM_MISMATCH', resultId: r.id });
      throw unavailable();
    }
    let parsed: { aiJobId?: string; motionSessionId?: string; timeSeries?: T };
    try {
      parsed = JSON.parse(gunzipSync(data, { maxOutputLength: MAX_TIME_SERIES_BYTES }).toString('utf8')) as typeof parsed;
    } catch {
      throw unavailable();
    }
    if (parsed.aiJobId !== r.aiJobId || parsed.motionSessionId !== r.motionSessionId || !parsed.timeSeries) throw unavailable();
    return parsed.timeSeries;
  }

  private async deny(ctx: AuthContext, id: string, action: string, requestId?: string): Promise<never> {
    await this.policy.deny(ctx, id, action, requestId, 'AnalysisResult');
    throw AuthErrors.notFound();
  }
}
