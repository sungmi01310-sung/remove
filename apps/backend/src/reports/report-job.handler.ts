import { createHash, randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { type ConsentType, localDate, REPORT_KIND_DEFINITIONS, type ReportContent, type ReportSnapshot } from '@remove/shared-types';
import { AppConfigService } from '../config/app-config.service.js';
import { ConsentPolicy } from '../consents/consent.policy.js';
import { PrismaService } from '../database/prisma.service.js';
import type { AIJob, Prisma } from '../generated/prisma/client.js';
import { AiServerError } from '../integrations/ai/ai-integration.types.js';
import type { CallOptions } from '../knowledge/knowledge-ai.client.js';
import type { SaveFn } from '../knowledge/knowledge-job.handler.js';
import { MetricsService } from '../metrics/metrics.service.js';
import { finalObjectKey, StorageService } from '../storage/storage.service.js';
import { JobError } from '../worker/job-error.js';
import { hashOf, verifyReport } from './report-content.js';
import { reportHtml, type ReportPrintMeta } from './report-html.js';
import { validatePdf } from './report-pdf.js';
import { REPORT_FONT_VERSION, ReportRenderer } from './report-renderer.service.js';
import { RENDERING } from './reports.constants.js';

type Tx = Prisma.TransactionClient;
const VERSION_INCLUDE = { report: true, artifact: { select: { id: true } }, reviews: { where: { decision: 'APPROVE' }, orderBy: { createdAt: 'desc' }, take: 1, include: { reviewer: { select: { therapist: { select: { displayName: true } } } } } } } satisfies Prisma.ReportVersionInclude;
type Version = Prisma.ReportVersionGetPayload<{ include: typeof VERSION_INCLUDE }>;
/** 이 시간 안에 저장이 확정되지 않은 파일은 정리 작업이 지운다 */
const UNCONFIRMED_FILE_MS = 60 * 60_000;

export const periodLabel = (s: ReportSnapshot): string => `${s.analytics.reportingPeriod.from?.replaceAll('-', '.') ?? '처음'} ~ ${s.analytics.reportingPeriod.to.replaceAll('-', '.')}`;
export function printMeta(s: ReportSnapshot, approval: ReportPrintMeta['approval']): ReportPrintMeta {
  const day = (iso: string) => localDate(new Date(iso), s.analytics.reportingPeriod.timezone).replaceAll('-', '.');
  return {
    reportNumber: s.reportNumber, version: s.reportVersion, kindLabel: REPORT_KIND_DEFINITIONS[s.kind].label, organizationName: s.organizationName, patientCode: s.patient.code, patientName: s.patient.name, period: periodLabel(s), createdAt: day(s.createdAt), authorName: s.authorName,
    approval: approval && { reviewerName: approval.reviewerName, approvedAt: day(approval.approvedAt) }, containsSyntheticRecords: s.containsSyntheticRecords,
  };
}

/**
 * STEP 19 PDF 만들기(점유·임대·재시도는 AnalysisProcessor가 맡는다).
 * 순서: 내용 재확인 → 렌더링 → PDF를 다시 열어 확인 → 저장소에 올림 → 작업 잠금 안에서 확정.
 * 파일 행을 올리기 전에 '확정 대기'로 먼저 만들어, 중간에 멈춰도 정리 작업이 남은 파일을 찾아 지운다.
 */
@Injectable()
export class ReportJobHandler {
  private readonly logger = new Logger('ReportJob');
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly consents: ConsentPolicy,
    private readonly storage: StorageService,
    private readonly renderer: ReportRenderer,
    private readonly metrics: MetricsService,
  ) {}

  async precheck(row: AIJob, role: string): Promise<string | null> {
    if (role !== 'THERAPIST') return 'REQUESTER_NOT_AUTHORIZED';
    const v = await this.prisma.reportVersion.findUnique({ where: { id: row.reportVersionId! }, include: VERSION_INCLUDE });
    if (!v || v.report.deletedAt || !RENDERING.includes(v.status) || !v.reviews.length) return 'REPORT_NOT_AVAILABLE';
    return this.scopeProblem(v, row.requestedByMembershipId!, this.prisma);
  }

  private async scopeProblem(v: Version, membershipId: string, db: Tx | PrismaService): Promise<string | null> {
    const { organizationId, patientId } = v.report;
    const assigned = await db.careAssignment.findFirst({ where: { organizationId, patientId, status: 'ACTIVE', therapist: { membershipId }, patient: { deletedAt: null } }, select: { id: true } });
    if (!assigned) return 'CARE_ASSIGNMENT_ENDED';
    for (const c of v.requiredConsents) if (!(await this.consents.hasActive(organizationId, patientId, c as ConsentType, db as Tx))) return 'CONSENT_REVOKED';
    return null;
  }

  /** 지금 이 시도가 작업을 쥐고 있을 때만 상태를 옮긴다 */
  private async step(row: AIJob, attemptId: string, status: 'GENERATING' | 'VALIDATING'): Promise<void> {
    const ok = await this.prisma.$transaction(async (tx) => {
      const [job] = await tx.$queryRaw<unknown[]>`SELECT 1 FROM ai_jobs WHERE id = ${row.id}::uuid AND current_attempt_id = ${attemptId}::uuid AND status = 'RUNNING' FOR SHARE`;
      if (!job) return false;
      return (await tx.reportVersion.updateMany({ where: { id: row.reportVersionId!, status: { in: status === 'GENERATING' ? RENDERING : ['GENERATING', 'VALIDATING'] } }, data: { status, errorCode: null } })).count > 0;
    });
    if (!ok) throw new AiServerError('CANCELLED');
  }

  async execute(row: AIJob, attemptId: string, o: CallOptions): Promise<SaveFn> {
    const v = await this.prisma.reportVersion.findUniqueOrThrow({ where: { id: row.reportVersionId! }, include: VERSION_INCLUDE });
    await this.step(row, attemptId, 'GENERATING');
    const snapshot = v.snapshot as unknown as ReportSnapshot;
    const content = v.content as unknown as ReportContent;
    const [approval] = v.reviews;
    const problems = verifyReport({ snapshot, snapshotHash: v.snapshotHash, content, contentHash: v.contentHash, comment: v.comment });
    if (!approval || approval.contentHash !== v.contentHash || approval.snapshotHash !== v.snapshotHash || problems.length) {
      this.logger.error({ message: 'report_content_mismatch', versionId: v.id, problems });
      return () => Promise.resolve('REPORT_CONTENT_MISMATCH');
    }

    let at = performance.now();
    const lap = () => {
      const ms = Math.max(1, Math.round(performance.now() - at));
      at = performance.now();
      return ms;
    };
    const meta = printMeta(snapshot, { reviewerName: approval.reviewer.therapist?.displayName ?? '치료사', approvedAt: v.approvedAt!.toISOString() });
    const html = reportHtml(content, meta, await this.renderer.fonts());
    const { pdf, rendererVersion } = await this.renderer.render(html, o.signal);
    const renderMs = lap();
    await this.step(row, attemptId, 'VALIDATING');
    const limits = { maxPages: this.config.reportMaxPages, maxBytes: this.config.reportMaxFileBytes };
    const check = await validatePdf(pdf, { content, reportNumber: snapshot.reportNumber, version: snapshot.reportVersion, period: meta.period, ...limits });
    const validationMs = lap();
    this.metrics.reportRender.observe(renderMs / 1000);
    if (check.errors.length) {
      this.logger.error({ message: 'report_pdf_rejected', versionId: v.id, errors: check.errors, pages: check.pageCount, sizeBytes: pdf.byteLength });
      return () => Promise.resolve(check.errors.includes('PDF_TOO_LARGE') ? 'REPORT_TOO_LARGE' : 'REPORT_PDF_INVALID');
    }

    const fileId = randomUUID();
    const key = finalObjectKey(v.organizationId, fileId);
    const sha256 = createHash('sha256').update(pdf).digest('hex');
    if (!this.storage.configured) throw new JobError('REPORT_STORAGE_UNAVAILABLE', true);
    await this.prisma.mediaAsset.create({
      data: {
        id: fileId, organizationId: v.organizationId, ownerUserId: row.requestedByUserId, patientId: v.report.patientId, mediaType: 'REPORT_PDF', purpose: 'REPORT', status: 'PENDING_UPLOAD', bucket: this.storage.bucket, storageKey: key, stagingKey: key, uploadExpiresAt: new Date(Date.now() + UNCONFIRMED_FILE_MS),
        mimeType: 'application/pdf', sizeBytes: BigInt(pdf.byteLength), checksum: sha256, uploadedByMembershipId: row.requestedByMembershipId,
      },
    });
    try {
      await this.storage.putObject(key, pdf, 'application/pdf');
      const { size } = await this.storage.head(key);
      if (size !== pdf.byteLength) throw new Error('size mismatch');
    } catch {
      await this.abandon(fileId);
      throw new JobError('REPORT_STORAGE_UNAVAILABLE', true);
    }
    const uploadMs = lap();
    const idempotencyKey = hashOf({ versionId: v.id, snapshotHash: v.snapshotHash, contentHash: v.contentHash, templateVersion: v.templateVersion, rendererVersion, font: REPORT_FONT_VERSION, limits });
    return async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM report_versions WHERE id = ${v.id}::uuid FOR UPDATE`;
      const now = await tx.reportVersion.findUniqueOrThrow({ where: { id: v.id }, include: VERSION_INCLUDE });
      // 만드는 동안 삭제·담당 종료·동의 철회가 있었으면 파일을 쓰지 않는다
      const problem = now.status !== 'VALIDATING' || now.artifact ? 'REPORT_NOT_AVAILABLE' : await this.scopeProblem(now, row.requestedByMembershipId!, tx);
      if (problem) {
        await tx.mediaAsset.update({ where: { id: fileId }, data: { status: 'DELETE_PENDING' } });
        return problem;
      }
      await tx.mediaAsset.update({ where: { id: fileId }, data: { status: 'READY', stagingKey: null, uploadExpiresAt: null, verifiedAt: new Date() } });
      await tx.reportArtifact.create({ data: { organizationId: v.organizationId, reportVersionId: v.id, mediaAssetId: fileId, idempotencyKey, sha256, sizeBytes: pdf.byteLength, pageCount: check.pageCount, templateVersion: v.templateVersion, rendererVersion, fontVersion: REPORT_FONT_VERSION, renderMs, validationMs, uploadMs } });
      await tx.reportVersion.update({ where: { id: v.id }, data: { status: 'READY', readyAt: new Date(), errorCode: null } });
      await tx.auditLog.create({ data: { action: 'REPORT_GENERATED', result: 'SUCCESS', actorUserId: row.requestedByUserId, actorMembershipId: row.requestedByMembershipId, organizationId: v.organizationId, resourceType: 'Report', resourceId: v.reportId, metadata: { version: v.version, pageCount: check.pageCount, sizeBytes: pdf.byteLength } } });
      this.metrics.reportPdfBytes.observe(pdf.byteLength);
      this.metrics.reportPdfPages.observe(check.pageCount);
      return null;
    };
  }

  private async abandon(fileId: string): Promise<void> {
    await this.prisma.mediaAsset.updateMany({ where: { id: fileId, status: 'PENDING_UPLOAD' }, data: { uploadExpiresAt: new Date() } }).catch(() => undefined);
  }

  /** 재시도까지 끝나 실패로 확정된 작업 */
  async onFinalFailure(tx: Tx, row: AIJob, code: string): Promise<void> {
    if (row.reportVersionId) await tx.reportVersion.updateMany({ where: { id: row.reportVersionId, status: { in: RENDERING } }, data: { status: 'FAILED', errorCode: code.slice(0, 64) } });
  }

  /** 작업이 끝났는데 '만드는 중'으로 남은 버전을 실패로 돌리고, 파일까지 지워진 삭제를 마무리한다 */
  async reconcile(): Promise<{ interrupted: number; deleted: number }> {
    const interrupted = await this.prisma.$executeRaw`
      UPDATE report_versions v SET status = 'FAILED', error_code = coalesce(j.error_code, 'REPORT_INTERRUPTED'), updated_at = now()
      FROM (SELECT DISTINCT ON (report_version_id) report_version_id, status, error_code, finished_at FROM ai_jobs WHERE report_version_id IS NOT NULL ORDER BY report_version_id, created_at DESC) j
      WHERE j.report_version_id = v.id AND v.status IN ('QUEUED', 'GENERATING', 'VALIDATING') AND j.status IN ('SUCCEEDED', 'FAILED', 'CANCELLED') AND j.finished_at < now() - interval '1 minute'`;
    const deleted = await this.prisma.$executeRaw`
      UPDATE report_versions v SET status = 'DELETED', updated_at = now() WHERE v.status = 'DELETING'
        AND NOT EXISTS (SELECT 1 FROM report_artifacts a JOIN media_assets m ON m.id = a.media_asset_id WHERE a.report_version_id = v.id AND m.status <> 'DELETED')`;
    if (interrupted + deleted > 0) this.logger.log({ message: 'reports_reconciled', interrupted, deleted });
    return { interrupted, deleted };
  }
}
