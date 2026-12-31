import { createHash, randomInt } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import {
  type AnalyticsPeriod, AnalyticsPeriodError, type AnalyticsPeriodKey, type ConsentType, localDate, type MyReport, type Paged, REPORT_KIND_DEFINITIONS, type ReportContent, type ReportDetail, type ReportSectionKey, type ReportSnapshot, type ReportSummary, type ReportVersionDetail,
  type ReportVersionStatus, type ReportVersionSummary, resolvePeriod,
} from '@remove/shared-types';
import { AiJobsService } from '../ai-jobs/ai-jobs.service.js';
import { AuditService, auditActor } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { PatientAccessPolicy } from '../authorization/patient-access.policy.js';
import { AppException } from '../common/errors/app-exception.js';
import { AuthErrors } from '../common/errors/auth-errors.js';
import { DomainErrors, isUniqueViolation } from '../common/errors/domain-errors.js';
import { ClockService } from '../common/time/clock.service.js';
import { ConsentPolicy } from '../consents/consent.policy.js';
import { PrismaService } from '../database/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { MetricsService } from '../metrics/metrics.service.js';
import { StorageService } from '../storage/storage.service.js';
import type { CreateReportDto, ListReportsDto, ReviewReportDto } from './dto/report.dto.js';
import { buildReportContent, hashOf, plain, verifyReport } from './report-content.js';
import { ReportSourcesService } from './report-sources.service.js';
import { OPEN_STATUSES, reportErrorMessage } from './reports.constants.js';
import { ReportErrors } from './reports.errors.js';

type Tx = Prisma.TransactionClient;
const ACTOR = { select: { therapist: { select: { displayName: true } } } } as const;
const VERSION_SUMMARY = { id: true, version: true, status: true, periodFrom: true, periodTo: true, createdAt: true, approvedAt: true, errorCode: true, artifact: { select: { sizeBytes: true, pageCount: true, sha256: true, createdAt: true } } } satisfies Prisma.ReportVersionSelect;
type VersionRow = Prisma.ReportVersionGetPayload<{ select: typeof VERSION_SUMMARY }>;
const REPORT_INCLUDE = { patient: { select: { id: true, patientCode: true, displayName: true } }, therapist: { select: { displayName: true } }, publishedVersion: { select: { version: true } }, versions: { orderBy: { version: 'desc' }, select: VERSION_SUMMARY } } satisfies Prisma.ReportInclude;
type ReportRow = Prisma.ReportGetPayload<{ include: typeof REPORT_INCLUDE }>;
interface StoredRequest {
  period: AnalyticsPeriodKey;
  from: string | null;
  to: string | null;
  sections: ReportSectionKey[];
  includeAiOverview: boolean;
}
const isoDay = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;
const dbDay = (d: string) => new Date(`${d}T00:00:00Z`);
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const newNumber = (year: string) => `RM-${year}-${Array.from({ length: 8 }, () => ALPHABET[randomInt(32)]).join('')}`;

/** 리포트 만들기·검토·공개·내려받기. 임상 내용은 담당 치료사와 공개된 환자 본인만 볼 수 있다. */
@Injectable()
export class ReportsService {
  private readonly logger = new Logger('Reports');
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PatientAccessPolicy,
    private readonly consents: ConsentPolicy,
    private readonly sources: ReportSourcesService,
    private readonly jobs: AiJobsService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
    private readonly metrics: MetricsService,
    private readonly clock: ClockService,
  ) {}

  // ── 만들기 ───────────────────────────────────────────

  async create(ctx: AuthContext, dto: CreateReportDto, requestId?: string): Promise<ReportDetail> {
    await this.policy.assert(ctx, dto.patientId, 'WRITE_CLINICAL', requestId);
    if (!ctx.therapistId) throw AuthErrors.forbidden();
    const def = REPORT_KIND_DEFINITIONS[dto.kind];
    if (dto.sections && (!def.selectable || dto.sections.some((s) => !def.sections.includes(s)))) throw DomainErrors.validation('sections', 'not_allowed_for_kind');
    const replay = () => this.prisma.report.findUnique({ where: { createdByMembershipId_clientRequestId: { createdByMembershipId: ctx.membershipId, clientRequestId: dto.clientRequestId } }, select: { id: true } });
    const existing = await replay();
    if (existing) return this.get(ctx, existing.id, requestId);
    const request: StoredRequest = { period: dto.period, from: dto.from ?? null, to: dto.to ?? null, sections: def.sections.filter((s) => !dto.sections || dto.sections.includes(s)), includeAiOverview: dto.includeAiOverview ?? false };
    const comment = dto.comment ? plain(dto.comment) || null : null;
    try {
      const id = await this.prisma.$transaction(
        async (tx) => {
          const { timezone } = await tx.organization.findUniqueOrThrow({ where: { id: ctx.organizationId }, select: { timezone: true } });
          const report = await tx.report.create({
            data: { organizationId: ctx.organizationId, patientId: dto.patientId, therapistId: ctx.therapistId!, reportNumber: newNumber(localDate(this.clock.now(), timezone).slice(0, 4)), kind: dto.kind, title: def.label, createdByMembershipId: ctx.membershipId, clientRequestId: dto.clientRequestId },
          });
          await this.addVersion(tx, ctx, report, 1, request, comment, timezone);
          await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'REPORT_CREATED', resourceType: 'Report', resourceId: report.id, metadata: { kind: dto.kind, version: 1 } });
          return report.id;
        },
        { isolationLevel: 'RepeatableRead', timeout: 20_000 },
      );
      this.metrics.reportVersionsCreated.inc({ kind: dto.kind });
      return this.get(ctx, id, requestId);
    } catch (error) {
      const first = isUniqueViolation(error, 'client_request_id') || isUniqueViolation(error) ? await replay() : null;
      if (first) return this.get(ctx, first.id, requestId);
      throw error;
    }
  }

  /** 같은 조건으로 지금 기록을 다시 읽어 새 버전을 만든다. 앞 버전과 그 PDF는 그대로 둔다. */
  async createVersion(ctx: AuthContext, id: string, requestId?: string): Promise<ReportDetail> {
    const report = await this.load(ctx, id, 'WRITE_CLINICAL', requestId);
    if (!ctx.therapistId) throw AuthErrors.forbidden();
    try {
      await this.prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT 1 FROM reports WHERE id = ${id}::uuid FOR UPDATE`;
          const latest = await tx.reportVersion.findFirstOrThrow({ where: { reportId: id }, orderBy: { version: 'desc' } });
          if (OPEN_STATUSES.includes(latest.status)) throw ReportErrors.invalidState(latest.status);
          const { timezone } = await tx.organization.findUniqueOrThrow({ where: { id: ctx.organizationId }, select: { timezone: true } });
          await this.addVersion(tx, ctx, report, latest.version + 1, latest.request as unknown as StoredRequest, latest.comment, timezone);
          await tx.report.update({ where: { id }, data: { latestVersion: latest.version + 1 } });
          await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'REPORT_CREATED', resourceType: 'Report', resourceId: id, metadata: { kind: report.kind, version: latest.version + 1 } });
        },
        { isolationLevel: 'RepeatableRead', timeout: 20_000 },
      );
    } catch (error) {
      if (isUniqueViolation(error) || isSerialization(error)) throw ReportErrors.invalidState('CONCURRENT');
      throw error;
    }
    this.metrics.reportVersionsCreated.inc({ kind: report.kind });
    return this.get(ctx, id, requestId);
  }

  private async addVersion(tx: Tx, ctx: AuthContext, report: { id: string; patientId: string; reportNumber: string; kind: ReportSnapshot['kind'] }, version: number, request: StoredRequest, comment: string | null, timezone: string): Promise<void> {
    let period: AnalyticsPeriod;
    try {
      period = resolvePeriod({ period: request.period, from: request.from, to: request.to }, this.clock.now(), timezone);
    } catch (e) {
      if (e instanceof AnalyticsPeriodError) throw DomainErrors.validation(e.field, e.reason);
      throw e;
    }
    const who = { organizationId: ctx.organizationId, patientId: report.patientId, therapistId: ctx.therapistId!, membershipId: ctx.membershipId };
    const { snapshot, requiredConsents } = await this.sources.snapshot(tx, who, { reportNumber: report.reportNumber, version, kind: report.kind, period, sections: request.sections, includeAiOverview: request.includeAiOverview });
    const e = snapshot.analytics.exercise;
    if (!snapshot.references.length && !e?.sessions && !e?.counts.eligible) throw ReportErrors.noData();
    await this.consents.assertActive(ctx.organizationId, report.patientId, requiredConsents, tx);
    if (this.sources.unknownMetrics(snapshot).length) throw new Error('REPORT_UNKNOWN_METRIC');
    const content = buildReportContent(snapshot, comment);
    const row = await tx.reportVersion.create({
      data: {
        organizationId: ctx.organizationId, reportId: report.id, version, periodFrom: period.from ? dbDay(period.from) : null, periodTo: dbDay(period.to), request: request as unknown as Prisma.InputJsonValue,
        snapshot: snapshot as unknown as Prisma.InputJsonValue, snapshotHash: hashOf(snapshot), content: content as unknown as Prisma.InputJsonValue, contentHash: hashOf(content), comment, templateVersion: snapshot.templateVersion, metricVersion: snapshot.metricVersion, requiredConsents,
      },
      select: { id: true },
    });
    if (snapshot.references.length) await tx.reportEvidenceReference.createMany({ data: snapshot.references.map((r) => ({ reportVersionId: row.id, refNo: r.no, kind: r.kind, sourceId: r.sourceId, sourceVersion: r.version, occurredAt: r.occurredAt })) });
  }

  // ── 조회 ─────────────────────────────────────────────

  private async load(ctx: AuthContext, id: string, action: 'VIEW_CLINICAL' | 'WRITE_CLINICAL', requestId?: string): Promise<ReportRow> {
    const report = await this.prisma.report.findFirst({ where: { id, organizationId: ctx.organizationId, deletedAt: null }, include: REPORT_INCLUDE });
    if (!report) {
      await this.policy.deny(ctx, id, 'VIEW_REPORT', requestId, 'Report');
      throw AuthErrors.notFound();
    }
    await this.policy.assert(ctx, report.patientId, action, requestId);
    return report;
  }

  async list(ctx: AuthContext, q: ListReportsDto): Promise<Paged<ReportSummary>> {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 20;
    const where: Prisma.ReportWhereInput = {
      organizationId: ctx.organizationId, deletedAt: null,
      ...(q.patientId ? { patientId: q.patientId } : {}),
      ...(q.kind ? { kind: q.kind } : {}),
      patient: { deletedAt: null, careAssignments: { some: { status: 'ACTIVE', therapist: { membershipId: ctx.membershipId } } } },
    };
    const [total, rows] = await Promise.all([
      this.prisma.report.count({ where }),
      this.prisma.report.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * pageSize, take: pageSize, include: { ...REPORT_INCLUDE, versions: { ...REPORT_INCLUDE.versions, take: 1 } } }),
    ]);
    return { items: rows.map((r) => this.summary(r)), page, pageSize, total };
  }

  async get(ctx: AuthContext, id: string, requestId?: string): Promise<ReportDetail> {
    const r = await this.load(ctx, id, 'VIEW_CLINICAL', requestId);
    const history = await this.prisma.reportPublicationHistory.findMany({ where: { reportId: id }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 50, include: { reportVersion: { select: { version: true } }, actor: ACTOR } });
    return { ...this.summary(r), versions: r.versions.map((v) => this.versionSummary(v)), publications: history.map((h) => ({ status: h.status, version: h.reportVersion.version, actorName: h.actor.therapist?.displayName ?? '치료사', createdAt: h.createdAt.toISOString() })) };
  }

  async getVersion(ctx: AuthContext, id: string, version: number, requestId?: string): Promise<ReportVersionDetail> {
    const r = await this.load(ctx, id, 'VIEW_CLINICAL', requestId);
    const v = await this.prisma.reportVersion.findUnique({ where: { reportId_version: { reportId: id, version } }, include: { artifact: true, evidence: true, reviews: { orderBy: { createdAt: 'asc' }, include: { reviewer: ACTOR } } } });
    if (!v?.content || !v.snapshot) throw AuthErrors.notFound();
    const { changed } = await this.assertUsable(v, r.patientId);
    const q = v.request as unknown as StoredRequest;
    return {
      ...this.versionSummary(v), reportId: id, reportNumber: r.reportNumber, request: { period: q.period, sections: q.sections, includeAiOverview: q.includeAiOverview }, comment: v.comment, content: v.content as unknown as ReportContent, snapshotHash: v.snapshotHash, contentHash: v.contentHash,
      templateVersion: v.templateVersion, containsSyntheticRecords: (v.snapshot as unknown as ReportSnapshot).containsSyntheticRecords, changedReferences: changed,
      reviews: v.reviews.map((x) => ({ decision: x.decision, comment: x.comment, reviewerName: x.reviewer.therapist?.displayName ?? '치료사', createdAt: x.createdAt.toISOString() })),
    };
  }

  /** 동의와 근거를 볼 때마다 다시 확인한다. 이미 내려받은 파일은 되돌릴 수 없다. */
  private async assertUsable(v: { organizationId: string; requiredConsents: string[]; evidence: { refNo: number; kind: string; sourceId: string; sourceVersion: string }[] }, patientId: string, db: Tx = this.prisma): Promise<{ changed: number[] }> {
    for (const c of v.requiredConsents) if (!(await this.consents.hasActive(v.organizationId, patientId, c as ConsentType, db))) throw ReportErrors.sourceWithdrawn();
    const { changed, withdrawn } = await this.sources.state(db, v.organizationId, v.evidence);
    if (withdrawn.length) throw ReportErrors.sourceWithdrawn();
    return { changed };
  }

  // ── 초안 고치기·검토 ─────────────────────────────────

  /** 치료사 의견만 고칠 수 있다. 숫자와 기록은 스냅샷에서만 온다. */
  async updateComment(ctx: AuthContext, id: string, version: number, dto: { comment: string; contentHash: string }, requestId?: string): Promise<ReportVersionDetail> {
    await this.load(ctx, id, 'WRITE_CLINICAL', requestId);
    await this.prisma.$transaction(async (tx) => {
      const v = await this.lock(tx, id, version);
      if (v.status !== 'DRAFT') throw ReportErrors.invalidState(v.status);
      if (v.contentHash !== dto.contentHash) throw ReportErrors.reviewConflict();
      const comment = plain(dto.comment) || null;
      const content = buildReportContent(v.snapshot as unknown as ReportSnapshot, comment);
      await tx.reportVersion.update({ where: { id: v.id }, data: { comment, content: content as unknown as Prisma.InputJsonValue, contentHash: hashOf(content) } });
      await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'REPORT_UPDATED', resourceType: 'Report', resourceId: id, metadata: { version } });
    });
    return this.getVersion(ctx, id, version, requestId);
  }

  async submit(ctx: AuthContext, id: string, version: number, contentHash: string, requestId?: string): Promise<ReportVersionDetail> {
    const r = await this.load(ctx, id, 'WRITE_CLINICAL', requestId);
    await this.prisma.$transaction(async (tx) => {
      const v = await this.lock(tx, id, version);
      if (v.status !== 'DRAFT') throw ReportErrors.invalidState(v.status);
      if (v.contentHash !== contentHash) throw ReportErrors.reviewConflict();
      await this.assertCurrent(tx, v, r.patientId);
      await tx.reportVersion.update({ where: { id: v.id }, data: { status: 'WAITING_FOR_REVIEW', submittedAt: this.clock.now() } });
      await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'REPORT_SUBMITTED', resourceType: 'Report', resourceId: id, metadata: { version } });
    });
    return this.getVersion(ctx, id, version, requestId);
  }

  /** 결정은 화면에서 본 바로 그 내용(해시)에만 적용된다. 승인하면 PDF 작업을 같은 트랜잭션에서 예약한다. */
  async review(ctx: AuthContext, id: string, version: number, dto: ReviewReportDto, requestId = 'report-review'): Promise<ReportVersionDetail> {
    const r = await this.load(ctx, id, 'WRITE_CLINICAL', requestId);
    if (dto.decision !== 'APPROVE' && !dto.comment) throw DomainErrors.validation('comment', 'required');
    const decide = async (tx: Tx) => {
      const v = await this.lock(tx, id, version);
      if (v.status !== 'WAITING_FOR_REVIEW') throw ReportErrors.invalidState(v.status);
      if (v.contentHash !== dto.contentHash || v.snapshotHash !== dto.snapshotHash) throw ReportErrors.reviewConflict();
      if (dto.decision === 'APPROVE') {
        await this.assertCurrent(tx, v, r.patientId);
        const problems = verifyReport({ snapshot: v.snapshot as unknown as ReportSnapshot, snapshotHash: v.snapshotHash, content: v.content as unknown as ReportContent, contentHash: v.contentHash, comment: v.comment });
        if (problems.length) {
          this.logger.error({ message: 'report_verification_failed', versionId: v.id, problems });
          throw ReportErrors.reviewConflict();
        }
      }
      await tx.reportReview.create({ data: { reportVersionId: v.id, reviewerMembershipId: ctx.membershipId, decision: dto.decision, comment: dto.comment ?? null, snapshotHash: v.snapshotHash, contentHash: v.contentHash } });
      if (dto.decision === 'APPROVE') {
        await tx.reportVersion.update({ where: { id: v.id }, data: { status: 'APPROVED', approvedAt: this.clock.now() } });
        await tx.reportVersion.update({ where: { id: v.id }, data: { status: 'QUEUED' } });
      } else await tx.reportVersion.update({ where: { id: v.id }, data: { status: dto.decision === 'REQUEST_CHANGES' ? 'DRAFT' : 'REVOKED' } });
      await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'REPORT_REVIEWED', resourceType: 'Report', resourceId: id, metadata: { version, decision: dto.decision } });
      return v.id;
    };
    if (dto.decision === 'APPROVE') await this.enqueue(ctx, r, version, requestId, decide);
    else await this.prisma.$transaction(decide);
    this.metrics.reportReviews.inc({ decision: dto.decision });
    return this.getVersion(ctx, id, version, requestId);
  }

  /** 실패한 PDF 만들기를 다시 예약한다. 승인한 내용은 그대로다. */
  async retry(ctx: AuthContext, id: string, version: number, requestId = 'report-retry'): Promise<ReportVersionDetail> {
    const r = await this.load(ctx, id, 'WRITE_CLINICAL', requestId);
    await this.enqueue(ctx, r, version, requestId, async (tx) => {
      const v = await this.lock(tx, id, version);
      if (v.status !== 'FAILED') throw ReportErrors.invalidState(v.status);
      await this.assertUsable(v, r.patientId, tx);
      await tx.reportVersion.update({ where: { id: v.id }, data: { status: 'QUEUED', errorCode: null } });
      return v.id;
    });
    return this.getVersion(ctx, id, version, requestId);
  }

  private async enqueue(ctx: AuthContext, r: ReportRow, version: number, requestId: string, prepare: (tx: Tx) => Promise<string>): Promise<void> {
    const target = r.versions.find((v) => v.version === version);
    if (!target) throw AuthErrors.notFound();
    await this.jobs.createReportJob(ctx, { reportVersionId: target.id, patientId: r.patientId, requestId, prepare: async (tx) => {
        await prepare(tx);
      } });
  }

  private async lock(tx: Tx, reportId: string, version: number) {
    const [row] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM report_versions WHERE report_id = ${reportId}::uuid AND version = ${version} FOR UPDATE`;
    if (!row) throw AuthErrors.notFound();
    return tx.reportVersion.findUniqueOrThrow({ where: { id: row.id }, include: { evidence: true } });
  }
  private async assertCurrent(tx: Tx, v: Parameters<ReportsService['assertUsable']>[0], patientId: string): Promise<void> {
    const { changed } = await this.assertUsable(v, patientId, tx);
    if (changed.length) throw ReportErrors.sourceChanged(changed.length);
  }

  // ── 공개·삭제 ────────────────────────────────────────

  /** 자동으로 공개하지 않는다. 환자는 공개한 버전 하나만 본다. */
  async publish(ctx: AuthContext, id: string, version: number, requestId?: string): Promise<ReportDetail> {
    const r = await this.load(ctx, id, 'WRITE_CLINICAL', requestId);
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM reports WHERE id = ${id}::uuid FOR UPDATE`;
      const v = await this.lock(tx, id, version);
      if (v.status !== 'READY') throw ReportErrors.notReady();
      const cur = await tx.report.findUniqueOrThrow({ where: { id } });
      if (cur.deletedAt) throw AuthErrors.notFound();
      if (cur.publishedVersionId === v.id) return;
      await this.assertUsable(v, r.patientId, tx);
      await tx.report.update({ where: { id }, data: { publicationStatus: 'PUBLISHED', publishedVersionId: v.id } });
      await tx.reportPublicationHistory.create({ data: { reportId: id, reportVersionId: v.id, status: 'PUBLISHED', actorMembershipId: ctx.membershipId } });
      await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'REPORT_PUBLISHED', resourceType: 'Report', resourceId: id, metadata: { version } });
    });
    return this.get(ctx, id, requestId);
  }

  async unpublish(ctx: AuthContext, id: string, requestId?: string): Promise<ReportDetail> {
    await this.load(ctx, id, 'WRITE_CLINICAL', requestId);
    await this.prisma.$transaction(async (tx) => this.withdraw(tx, ctx, id, requestId));
    return this.get(ctx, id, requestId);
  }
  private async withdraw(tx: Tx, ctx: AuthContext, id: string, requestId?: string): Promise<void> {
    await tx.$queryRaw`SELECT 1 FROM reports WHERE id = ${id}::uuid FOR UPDATE`;
    const cur = await tx.report.findUniqueOrThrow({ where: { id } });
    if (!cur.publishedVersionId) return;
    await tx.report.update({ where: { id }, data: { publicationStatus: 'REVOKED', publishedVersionId: null } });
    await tx.reportPublicationHistory.create({ data: { reportId: id, reportVersionId: cur.publishedVersionId, status: 'REVOKED', actorMembershipId: ctx.membershipId } });
    await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'REPORT_UNPUBLISHED', resourceType: 'Report', resourceId: id });
  }

  /** 공개를 거두고 본문·스냅샷을 지운다. PDF 파일은 Worker 정리 작업이 저장소에서 지운다. 검토·공개 이력은 남는다. */
  async remove(ctx: AuthContext, id: string, requestId?: string): Promise<{ id: string }> {
    await this.load(ctx, id, 'WRITE_CLINICAL', requestId);
    await this.prisma.$transaction(async (tx) => {
      await this.withdraw(tx, ctx, id, requestId);
      const { count } = await tx.report.updateMany({ where: { id, deletedAt: null }, data: { deletedAt: this.clock.now() } });
      if (!count) throw AuthErrors.notFound();
      await tx.$queryRaw`SELECT 1 FROM report_versions WHERE report_id = ${id}::uuid ORDER BY id FOR UPDATE`;
      await tx.reportVersion.updateMany({ where: { reportId: id, status: { notIn: ['DELETING', 'DELETED'] } }, data: { status: 'DELETING', snapshot: Prisma.DbNull, content: Prisma.DbNull, comment: null } });
      await tx.reportEvidenceReference.deleteMany({ where: { reportVersion: { reportId: id } } });
      await tx.mediaAsset.updateMany({ where: { reportArtifact: { reportVersion: { reportId: id } }, status: 'READY' }, data: { status: 'DELETE_PENDING' } });
      await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'REPORT_DELETED', resourceType: 'Report', resourceId: id });
    });
    return { id };
  }

  // ── 내려받기 ─────────────────────────────────────────

  async download(ctx: AuthContext, id: string, version: number, requestId?: string): Promise<{ pdf: Buffer; fileName: string }> {
    const r = await this.load(ctx, id, 'VIEW_CLINICAL', requestId);
    const target = r.versions.find((v) => v.version === version);
    if (!target) throw AuthErrors.notFound();
    return this.file(ctx, r, target.id, requestId);
  }

  async mine(ctx: AuthContext): Promise<MyReport[]> {
    if (!ctx.patientId) throw AuthErrors.notFound();
    const rows = await this.prisma.report.findMany({
      where: { organizationId: ctx.organizationId, patientId: ctx.patientId, deletedAt: null, publicationStatus: 'PUBLISHED' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 100,
      include: { publishedVersion: { include: { artifact: true, evidence: true } }, publications: { where: { status: 'PUBLISHED' }, orderBy: { createdAt: 'desc' }, take: 1 } },
    });
    const out: MyReport[] = [];
    for (const r of rows) {
      const v = r.publishedVersion;
      if (!v?.artifact) continue;
      // 동의를 철회했거나 근거가 제외된 리포트는 목록에서도 뺀다
      const usable = await this.assertUsable(v, r.patientId).then(() => true, (e: unknown) => { if (e instanceof AppException) return false; throw e; });
      if (usable) out.push({ id: r.id, reportNumber: r.reportNumber, title: r.title, kind: r.kind, periodFrom: isoDay(v.periodFrom), periodTo: isoDay(v.periodTo)!, publishedAt: r.publications[0]!.createdAt.toISOString(), sizeBytes: v.artifact.sizeBytes, pageCount: v.artifact.pageCount });
    }
    return out;
  }

  async downloadMine(ctx: AuthContext, id: string, requestId?: string): Promise<{ pdf: Buffer; fileName: string }> {
    const r = ctx.patientId ? await this.prisma.report.findFirst({ where: { id, organizationId: ctx.organizationId, patientId: ctx.patientId, deletedAt: null, publicationStatus: 'PUBLISHED' } }) : null;
    if (!r?.publishedVersionId) {
      await this.policy.deny(ctx, id, 'DOWNLOAD_REPORT', requestId, 'Report');
      throw AuthErrors.notFound();
    }
    return this.file(ctx, r, r.publishedVersionId, requestId);
  }

  /** 권한·동의·근거를 확인하고, 저장소의 파일이 만들 때와 같은지 SHA-256으로 확인한 뒤에만 보낸다. */
  private async file(ctx: AuthContext, r: { id: string; patientId: string; reportNumber: string }, versionId: string, requestId?: string): Promise<{ pdf: Buffer; fileName: string }> {
    const v = await this.prisma.reportVersion.findUniqueOrThrow({ where: { id: versionId }, include: { evidence: true, artifact: { include: { mediaAsset: true } } } });
    if (v.status !== 'READY' || !v.artifact) throw ReportErrors.notReady();
    const role = ctx.role;
    try {
      await this.assertUsable(v, r.patientId);
    } catch (error) {
      this.metrics.reportDownloads.inc({ role, outcome: 'denied' });
      throw error;
    }
    let pdf: Buffer;
    try {
      const { body } = await this.storage.getStream(v.artifact.mediaAsset.storageKey);
      const parts: Buffer[] = [];
      for await (const c of body) parts.push(Buffer.from(c as Uint8Array));
      pdf = Buffer.concat(parts);
    } catch {
      this.metrics.reportDownloads.inc({ role, outcome: 'unavailable' });
      throw ReportErrors.fileUnavailable();
    }
    if (pdf.byteLength !== v.artifact.sizeBytes || createHash('sha256').update(pdf).digest('hex') !== v.artifact.sha256) {
      this.logger.error({ message: 'report_file_integrity_failed', artifactId: v.artifact.id });
      this.metrics.reportDownloads.inc({ role, outcome: 'corrupt' });
      throw ReportErrors.fileUnavailable();
    }
    // 기록하지 못하면 보내지 않는다
    await this.prisma.$transaction((tx) => this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'REPORT_DOWNLOADED', resourceType: 'Report', resourceId: r.id, metadata: { version: v.version } }));
    this.metrics.reportDownloads.inc({ role, outcome: 'ok' });
    return { pdf, fileName: `remove-report-${r.reportNumber}-v${v.version}.pdf` };
  }

  // ── 응답 형식 ────────────────────────────────────────

  private versionSummary(v: VersionRow): ReportVersionSummary {
    return {
      version: v.version, status: v.status as ReportVersionStatus, periodFrom: isoDay(v.periodFrom), periodTo: isoDay(v.periodTo)!, createdAt: v.createdAt.toISOString(), approvedAt: v.approvedAt?.toISOString() ?? null,
      errorCode: v.errorCode, errorMessage: v.errorCode ? reportErrorMessage(v.errorCode) : null,
      artifact: v.artifact ? { sizeBytes: v.artifact.sizeBytes, pageCount: v.artifact.pageCount, sha256: v.artifact.sha256, createdAt: v.artifact.createdAt.toISOString() } : null,
    };
  }
  private summary(r: ReportRow): ReportSummary {
    return { id: r.id, reportNumber: r.reportNumber, kind: r.kind, title: r.title, patient: { id: r.patient.id, code: r.patient.patientCode, name: r.patient.displayName }, authorName: r.therapist.displayName, publication: r.publicationStatus, publishedVersion: r.publishedVersion?.version ?? null, createdAt: r.createdAt.toISOString(), latest: this.versionSummary(r.versions[0]!) };
  }
}
const isSerialization = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && (e.code === 'P2034' || (e.code === 'P2010' && JSON.stringify(e.meta ?? {}).includes('40001')));
